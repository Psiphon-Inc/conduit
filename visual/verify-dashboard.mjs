/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { PNG } from "pngjs";

import {
    BASE_URL,
    PROJECT_ROOT,
    READY_SELECTOR,
    apcaRequirementFields,
    describeApcaExceptions,
    ensureDir,
    labUrl,
    lightSurfaceException,
    summarizeApcaExceptions,
} from "./lib.mjs";

/** APCA-W3 0.0.98G contrast (Lc), opaque sRGB `[r, g, b]` text on background. */
function apcaContrast(text, background) {
    const luminance = ([r, g, b]) =>
        0.2126729 * (r / 255) ** 2.4 +
        0.7151522 * (g / 255) ** 2.4 +
        0.072175 * (b / 255) ** 2.4;
    const clamp = (y) => (y > 0.022 ? y : y + (0.022 - y) ** 1.414);
    const yt = clamp(luminance(text));
    const yb = clamp(luminance(background));
    if (Math.abs(yb - yt) < 0.0005) return 0;
    if (yb > yt) {
        const s = (yb ** 0.56 - yt ** 0.57) * 1.14;
        return s < 0.1 ? 0 : (s - 0.027) * 100;
    }
    const s = (yb ** 0.65 - yt ** 0.62) * 1.14;
    return s > -0.1 ? 0 : (s + 0.027) * 100;
}

function parseCssColor(value) {
    const match = /rgba?\(([^)]+)\)/.exec(value);
    assert(match, `Unparseable colour ${value}`);
    const [r, g, b, a = "1"] = match[1].split(",").map((part) => part.trim());
    return { rgb: [Number(r), Number(g), Number(b)], alpha: Number(a) };
}

// Dashboard v1. The real web route is verified directly (truthful
// browser states: no Cloud, This Device unsupported, 600 clamp, no map,
// hidden countries page / impact sharing). Station × window × metric, empty/loading/error/stale states,
// gaps/dots/partial history and 320px label collisions render the real
// Dashboard content and data pipeline in `/orb-lab?scenario=dashboard-states`
// against deterministic fixture reports (render fixtures, not live data).
const output = ensureDir(
    join(
        process.env.CONDUIT_EVIDENCE_ROOT ??
            join(PROJECT_ROOT, "artifacts", "conduit-2.6", "dashboard", "web"),
        "dashboard",
    ),
);
const SKINS = ["current", "classic-dark"];
// Selector order; `5m` is Live.
const WINDOWS = ["5m", "48h", "7d", "30d"];
const METRICS = ["connected", "data"];
const PERIODS = {
    "5m": "last 5 minutes",
    "48h": "last 48 hours",
    "7d": "last 7 days",
    "30d": "last 30 days",
};
const report = {
    matrix: [],
    labels: [],
    apca: [],
    states: [],
    route: [],
    crossfade: null,
    skeleton: [],
};
// Loading skeleton evidence (its own folder; inside the dashboard evidence
// when a sweep sets CONDUIT_EVIDENCE_ROOT).
const skeletonOutput = ensureDir(
    process.env.CONDUIT_EVIDENCE_ROOT
        ? join(process.env.CONDUIT_EVIDENCE_ROOT, "dashboard", "skeleton")
        : join(PROJECT_ROOT, "artifacts", "conduit-2.6", "skeleton", "web"),
);
/** Skeleton piece → the real element that replaces it (same geometry). */
const SKELETON_PAIRS = [
    ["dash-skeleton-total", "dash-total"],
    ["dash-skeleton-status", "dash-status"],
    ["dash-window", "dash-window"],
    ["dash-metric", "dash-metric"],
    ["dash-skeleton-legend", "dash-legend"],
    ["dash-skeleton", "dash-chart"],
    ["dash-data-card", "dash-data-card"],
];
/**
 * YOUR CONDUITS lists every conduit whatever the selector: LOCAL first, then each Cloud ID — placeholders in that order.
 */
const SKELETON_ROWS = [
    ["dash-skeleton-conduit-1", "dash-conduit-local"],
    ["dash-skeleton-conduit-2", "dash-conduit-hosted-1"],
    ["dash-skeleton-conduit-3", "dash-conduit-hosted-2"],
];
/** Geometry tolerance (px) between a placeholder and its content. */
const SKELETON_TOLERANCE = 1;
const GATED_TEXT = [/see all countries/i, /share your impact/i];

function medianColor(png) {
    const channels = [[], [], []];
    for (let i = 0; i < png.data.length; i += 4) {
        for (let c = 0; c < 3; c++) channels[c].push(png.data[i + c]);
    }
    return channels.map((values) => {
        values.sort((a, b) => a - b);
        return values[Math.floor(values.length / 2)];
    });
}

/** Lc for every visible text element under `root` (text hidden to sample). */
async function measureApca(page, root, label) {
    const handles = await page.$$(
        `${root} [dir="auto"], ${root} .conduit-segment span`,
    );
    let measured = 0;
    for (const handle of handles) {
        const info = await handle.evaluate((element) => {
            const own = Array.from(element.childNodes)
                .filter((node) => node.nodeType === Node.TEXT_NODE)
                .map((node) => node.textContent)
                .join("")
                .trim();
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            let opacity = 1;
            for (let node = element; node; node = node.parentElement) {
                opacity *= Number(getComputedStyle(node).opacity);
            }
            const hidden = Boolean(element.closest('[aria-hidden="true"]'));
            // Disabled controls (window/metric while loading) are
            // exempt from contrast minimums (WCAG 1.4.3 “inactive”).
            const inactive = Boolean(
                element.closest('.conduit-segment[data-blocked="true"]'),
            );
            return {
                text: own,
                color: style.color,
                fontSize: Number.parseFloat(style.fontSize),
                visible:
                    !hidden &&
                    !inactive &&
                    rect.width > 0 &&
                    rect.height > 0 &&
                    rect.bottom > 0 &&
                    rect.top < window.innerHeight,
                rect: {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                },
                opacity,
            };
        });
        if (!info.text || !info.visible || info.opacity < 0.01) continue;
        const surfaceException = await lightSurfaceException(handle);
        const foreground = parseCssColor(info.color);
        await handle.evaluate((element) => {
            element.dataset.apcaColor = element.style.color;
            element.style.color = "transparent";
        });
        const background = medianColor(
            PNG.sync.read(
                await page.screenshot({
                    clip: {
                        x: Math.max(0, Math.floor(info.rect.x)),
                        y: Math.max(0, Math.floor(info.rect.y)),
                        width: Math.max(1, Math.floor(info.rect.width)),
                        height: Math.max(1, Math.floor(info.rect.height)),
                    },
                }),
            ),
        );
        await handle.evaluate((element) => {
            element.style.color = element.dataset.apcaColor ?? "";
        });
        const lc = Math.abs(apcaContrast(foreground.rgb, background));
        // 75 below 24px, 45 at 24px+; at most 55 on the Classic Light
        // sub-page backdrop or glass cards (accepted exceptions, lib.mjs).
        const requirement = apcaRequirementFields({
            fontSize: info.fontSize,
            surfaceException,
        });
        const { required } = requirement;
        const entry = {
            state: label,
            text: info.text.slice(0, 48),
            fontSize: info.fontSize,
            color: info.color,
            background: `rgb(${background.join(", ")})`,
            lc: Math.round(lc * 10) / 10,
            ...requirement,
        };
        report.apca.push(entry);
        measured++;
        assert.equal(
            foreground.alpha,
            1,
            `${label}: opaque text (${info.text})`,
        );
        assert(
            info.opacity > 0.999,
            `${label}: no text opacity (${info.text})`,
        );
        assert(
            lc >= required,
            `${label}: APCA Lc ${lc.toFixed(1)} < ${required} for “${info.text}” ${info.color} on ${entry.background}`,
        );
    }
    assert(measured > 0, `${label}: no text measured`);
}

async function open(
    browser,
    {
        width = 390,
        height = 1000,
        skin = "current",
        reduced = true,
        fakeClock = false,
        params = {},
    },
) {
    const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: reduced ? "reduce" : "no-preference",
        serviceWorkers: "block",
    });
    const page = await context.newPage();
    // Installed before load so the app's timers and frames use it; it runs in
    // real time until a check pauses it.
    if (fakeClock) await page.clock.install();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(
        labUrl({
            scenario: "dashboard-states",
            viewport: "fit",
            chrome: "0",
            skin,
            ...params,
        }),
    );
    await page.waitForSelector(READY_SELECTOR, { timeout: 180_000 });
    await page.getByTestId("dashboard-content").waitFor();
    return { page, context, errors };
}

async function text(page, testID) {
    return (await page.getByTestId(testID).innerText())
        .replace(/\s+/g, " ")
        .trim();
}

async function assertGatedSectionsHidden(page, label) {
    const body = await page.locator("body").innerText();
    for (const pattern of GATED_TEXT) {
        assert(
            !pattern.test(body),
            `${label}: countries page / impact sharing must stay hidden (${pattern})`,
        );
    }
}

/**
 * The “Who are you helping?” map fixture (`dashRegions=on`): the regions
 * the map can draw, largest first (the lab's undrawable `XZ` is left out).
 * Live shows the 48h breakdown.
 */
const REGIONAL_EXPECTED = {
    "this-device": ["CA", "AU", "IS"],
    cloud: ["GL", "AU", "NZ"],
};

/** Region codes and texts listed in the open breakdown modal. */
async function regionalModalRows(page) {
    await page.getByTestId("dash-regional-list").waitFor();
    return page
        .getByTestId("dash-regional-list")
        .locator('[data-testid^="dash-regional-row-"]')
        .evaluateAll((rows) =>
            rows.map((row) => ({
                region: row.dataset.testid.replace("dash-regional-row-", ""),
                text: row.innerText.replace(/\s+/g, " ").trim(),
            })),
        );
}

/** The map card is drawn between Data shared and YOUR CONDUITS. */
async function assertRegionalCard(page, label) {
    const card = page.getByTestId("dash-regional");
    await card.waitFor({ timeout: 10_000 });
    const [data, map, conduits] = await Promise.all(
        ["dash-data-card", "dash-regional", "dash-your-conduits"].map((id) =>
            page.getByTestId(id).boundingBox(),
        ),
    );
    assert(
        data.y + data.height <= map.y + 0.5,
        `${label}: map below Data shared`,
    );
    assert(
        map.y + map.height <= conduits.y + 0.5,
        `${label}: map above YOUR CONDUITS`,
    );
    assert.equal(
        await card.getAttribute("data-glass-card"),
        await page
            .getByTestId("dash-data-card")
            .getAttribute("data-glass-card"),
        `${label}: map in the same glass card as Data shared`,
    );
    const textContent = (await card.innerText()).replace(/\s+/g, " ");
    assert.match(textContent, /Who are you helping\?/, `${label}: title`);
    assert.match(
        textContent,
        /Tap the map for country details/,
        `${label}: hint`,
    );
    const map0 = page.getByTestId("dash-regional-map");
    assert.equal(
        await map0.getAttribute("aria-label"),
        "Open regional breakdown",
        `${label}: map button label`,
    );
    const paths = await map0.locator("path").count();
    assert(paths > 100, `${label}: world map drawn (${paths} paths)`);
}

/**
 * X labels: ≤4 (2 for 48h), 12px, unrotated, inside the plot, ≥8 apart;
 * day windows show days only, Live shows clock times.
 */
async function assertChartLabels(
    page,
    { window, metric, label, englishNumbers = true },
) {
    const chart = page.getByTestId("dash-chart").last();
    await chart.waitFor();
    await page.getByTestId("dash-measuring").waitFor({ state: "detached" });
    await chart.locator("svg").first().waitFor();
    const geometry = await chart.evaluate((root) => {
        const svg = root.querySelector("svg").getBoundingClientRect();
        const box = (el) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return {
                text: el.textContent,
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                fontSize: s.fontSize,
                transform: s.transform,
                scrollWidth: el.scrollWidth,
                clientWidth: el.clientWidth,
                textWidth: (() => {
                    const range = document.createRange();
                    range.selectNodeContents(el);
                    return range.getBoundingClientRect().width;
                })(),
                boxWidth: r.width,
            };
        };
        return {
            plot: { left: svg.left, right: svg.right },
            x: [
                ...root.querySelectorAll('[data-testid="dash-chart-xlabel"]'),
            ].map(box),
            y: [
                ...root.querySelectorAll('[data-testid="dash-chart-ylabel"]'),
            ].map(box),
            paths: root.querySelectorAll("path").length,
            dots: root.querySelectorAll("circle").length,
            gridlines: root.querySelectorAll("line").length,
            role: root.getAttribute("role"),
            name: root.getAttribute("aria-label"),
        };
    });
    assert.equal(geometry.gridlines, 3, `${label}: three gridlines`);
    assert.equal(geometry.y.length, 3, `${label}: three y labels`);
    assert.equal(
        geometry.role,
        "img",
        `${label}: chart is one accessible image`,
    );
    assert.match(
        geometry.name ?? "",
        metric === "data" ? /^Data shared/ : /^Most people connected/,
    );
    assert(
        geometry.x.length >= 1 &&
            geometry.x.length <= (window === "48h" ? 2 : 4),
        `${label}: label count ${geometry.x.length}`,
    );
    const live = window === "5m";
    for (const y of englishNumbers ? geometry.y : []) {
        if (metric === "connected")
            assert.match(
                y.text,
                /^\d+$/,
                `${label}: whole-number gridline ${y.text}`,
            );
        else
            assert.match(
                y.text,
                live
                    ? /^(0|\d+(\.\d)? (KB|MB|GB))$/
                    : /^(0|\d+(\.\d)? (MB|GB))$/,
                `${label}: ${live ? "KB/" : ""}MB/GB ≤1 decimal ${y.text}`,
            );
    }
    geometry.x.forEach((x, index) => {
        assert.equal(x.fontSize, "12px", `${label}: 12pt day labels`);
        assert.equal(x.transform, "none", `${label}: never rotated`);
        if (live) {
            if (englishNumbers)
                assert.match(
                    x.text,
                    /^\d{1,2}:\d{2}(\s?[AP]M)?$/,
                    `${label}: Live labels are clock times (${x.text})`,
                );
        } else {
            assert(
                !/\d{1,2}:\d{2}/.test(x.text),
                `${label}: days only, never times (${x.text})`,
            );
        }
        assert(
            x.scrollWidth <= x.clientWidth && x.textWidth <= x.boxWidth + 0.01,
            `${label}: not cut off (${x.text})`,
        );
        assert(
            x.left >= geometry.plot.left - 0.5 &&
                x.right <= geometry.plot.right + 0.5,
            `${label}: inside the plot (${x.text})`,
        );
        if (index > 0) {
            const gap = x.left - geometry.x[index - 1].right;
            assert(
                gap >= 7.5,
                `${label}: labels ≥8pt apart (${gap.toFixed(1)})`,
            );
        }
    });
    report.labels.push({
        label,
        x: geometry.x.map((x) => x.text),
        y: geometry.y.map((y) => y.text),
        paths: geometry.paths,
        dots: geometry.dots,
    });
    return geometry;
}

/**
 * YOUR CONDUITS: every conduit, whatever the
 * This Device / Cloud selector — LOCAL first, then each Cloud ID; one row per
 * Conduit ID with its
 * Personal and Public scopes merged — This Device one row
 * (`dash-conduit-local`), each Cloud conduit one row
 * (`dash-conduit-hosted-{n}`; the lab's purchase has two). Each row shows the
 * generated Identicon badge (40pt, round) in the orb slot, a LOCAL / CLOUD
 * label (no station name), the short ID and the merged count; only the LOCAL
 * row adds the Personal · Public split. The row's accessible name carries it
 * all. Lab fixtures: This Device 4 + 18; Cloud: one Personal and one Public
 * conduit, account live response Personal 35 / Public 52 — HCB sums the
 * account per scope, so each row is its scope's sum (35, 52).
 */
const EXPECTED_CONDUIT_ROWS = [
    {
        testId: "dash-conduit-local",
        kind: "LOCAL",
        connected: "22",
        scopes: "Personal 4 · Public 18",
        scope: null,
        label: /^Local, ID LABD, 22 connected: Personal 4, Public 18$/,
    },
    {
        testId: "dash-conduit-hosted-1",
        kind: "CLOUD",
        connected: "35",
        scopes: null,
        scope: "Personal",
        label: /^Cloud, Personal, ID OBGE, 35 connected$/,
    },
    {
        testId: "dash-conduit-hosted-2",
        kind: "CLOUD",
        connected: "52",
        scopes: null,
        scope: "Public",
        label: /^Cloud, Public, ID TTAZ, 52 connected$/,
    },
];

/** Test IDs of the YOUR CONDUITS rows, in order. */
function conduitRowIds(page) {
    return page
        .getByTestId("dash-your-conduits")
        .locator('[data-testid^="dash-conduit-"][aria-label]')
        .evaluateAll((elements) =>
            elements.map((element) => element.dataset.testid),
        );
}

/** Accessible names of the Cloud rows, in order. */
function cloudRowLabels(page) {
    return page
        .getByTestId("dash-your-conduits")
        .locator('[data-testid^="dash-conduit-hosted-"][aria-label]')
        .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute("aria-label")),
        );
}

async function assertConduitRows(page, label) {
    const expected = EXPECTED_CONDUIT_ROWS;
    const rows = await page
        .getByTestId("dash-your-conduits")
        .locator('[data-testid^="dash-conduit-"][aria-label]')
        .evaluateAll((elements) =>
            elements.map((element) => element.dataset.testid),
        );
    assert.deepEqual(
        rows,
        expected.map((row) => row.testId),
        `${label}: one row per Conduit ID (${rows.join(", ")})`,
    );
    for (const legacy of ["dash-conduit-personal", "dash-conduit-public"]) {
        assert.equal(
            await page.getByTestId(legacy).count(),
            0,
            `${label}: no per-scope ${legacy} row`,
        );
    }
    for (const row of expected) {
        const badge = page.getByTestId(`${row.testId}-identicon`);
        await badge.waitFor();
        const info = await badge.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return {
                width: rect.width,
                height: rect.height,
                radius: getComputedStyle(element).borderTopLeftRadius,
                svgs: element.querySelectorAll("svg").length,
                hiddenArt: Boolean(
                    element.querySelector('[aria-hidden="true"] svg'),
                ),
                shapes: element.querySelectorAll("path, circle, polygon")
                    .length,
            };
        });
        assert.equal(Math.round(info.width), 40, `${label}: badge 40 wide`);
        assert.equal(Math.round(info.height), 40, `${label}: badge 40 tall`);
        assert.equal(info.radius, "20px", `${label}: round badge`);
        assert(info.svgs >= 1, `${label}: ${row.testId} identicon is drawn`);
        assert(
            info.hiddenArt,
            `${label}: ${row.testId} identicon hidden from assistive technology`,
        );
        assert(
            info.shapes >= 2,
            `${label}: ${row.testId} identicon has generated shapes (${info.shapes})`,
        );
        assert.equal(
            await page.getByTestId(`${row.testId}-orb`).count(),
            0,
            `${label}: identicon replaces the plain orb`,
        );
        // LOCAL / CLOUD (rendered in capitals), no station name.
        assert.equal(
            await page
                .getByTestId(`${row.testId}-kind`)
                .evaluate((element) => element.innerText.trim()),
            row.kind,
            `${label}: ${row.testId} label`,
        );
        assert.equal(
            await page.getByTestId(`${row.testId}-name`).count(),
            0,
            `${label}: ${row.testId} shows no name`,
        );
        assert.equal(
            await text(page, `${row.testId}-connected`),
            row.connected,
            `${label}: ${row.testId} merged count`,
        );
        const scopes = page.getByTestId(`${row.testId}-scopes`);
        if (row.scopes === null) {
            assert.equal(
                await scopes.count(),
                0,
                `${label}: ${row.testId} has no scope line`,
            );
        } else {
            assert.equal(await text(page, `${row.testId}-scopes`), row.scopes);
            assert(
                await scopes.evaluate(
                    (element) =>
                        element.scrollWidth <= element.clientWidth + 0.5,
                ),
                `${label}: ${row.testId} scope split not cut off`,
            );
        }
        // Cloud rows: the Personal / Public pill on the line where LOCAL
        // shows its split (below the ID), as tall as that line.
        const pill = page.getByTestId(`${row.testId}-scope`);
        if (row.scope === null) {
            assert.equal(
                await pill.count(),
                0,
                `${label}: ${row.testId} has no scope pill`,
            );
        } else {
            assert.equal(
                await text(page, `${row.testId}-scope`),
                row.scope,
                `${label}: ${row.testId} scope pill`,
            );
            // (Row height against its placeholder: the skeleton checks.)
            const [pillBox, kindBox] = await Promise.all([
                pill.boundingBox(),
                page.getByTestId(`${row.testId}-kind`).boundingBox(),
            ]);
            assert(
                pillBox.height <= 16.5 &&
                    pillBox.y > kindBox.y + kindBox.height,
                `${label}: ${row.testId} pill below the label, one line tall`,
            );
            assert(
                await pill.evaluate((element) =>
                    [element, ...element.querySelectorAll("*")].every(
                        (node) => node.scrollWidth <= node.clientWidth + 0.5,
                    ),
                ),
                `${label}: ${row.testId} pill not cut off`,
            );
        }
        const name = await page
            .getByTestId(row.testId)
            .getAttribute("aria-label");
        assert.match(name ?? "", row.label, `${label}: row label (${name})`);
    }
}

const browser = await chromium.launch();
try {
    // --- Station × window × metric, both skins ----------------------------
    for (const skin of SKINS) {
        const { page, context, errors } = await open(browser, {
            skin,
            height: 1100,
        });
        await assertGatedSectionsHidden(page, `lab-${skin}`);
        assert.equal(
            await page.evaluate(
                () =>
                    document.querySelectorAll(
                        "#conduit-segmented-control-style",
                    ).length,
            ),
            1,
            "One shared segmented-control stylesheet",
        );
        assert.equal(
            await page.evaluate(
                () =>
                    document.querySelectorAll('[role="radiogroup"] style')
                        .length,
            ),
            0,
            "No per-instance <style> elements",
        );
        // Connected glass track geometry + 44px targets.
        for (const [id, height] of [
            ["dash-station", 40],
            ["dash-window", 40],
            ["dash-metric", 32],
        ]) {
            const box = await page.getByTestId(id).boundingBox();
            assert.equal(
                Math.round(box.height),
                height,
                `${id} visual height ${height}`,
            );
            const radios = page.getByTestId(id).locator('input[type="radio"]');
            for (let i = 0; i < (await radios.count()); i++) {
                const hit = await radios.nth(i).boundingBox();
                assert(
                    hit.height >= 44 - 0.5,
                    `${id} hit target ≥44 (${hit.height})`,
                );
            }
        }
        assert.deepEqual(
            await page
                .getByTestId("dash-window")
                .locator('input[type="radio"]')
                .evaluateAll((inputs) =>
                    inputs.map((input) => [
                        input.dataset.testid,
                        input.getAttribute("aria-label"),
                    ]),
                ),
            [
                ["dash-window-5m", "Live"],
                ["dash-window-48h", "48h"],
                ["dash-window-7d", "7d"],
                ["dash-window-30d", "30d"],
            ],
            "Windows in order Live, 48h, 7d, 30d",
        );
        const header = await page.getByTestId("dash-header").boundingBox();
        assert.equal(Math.round(header.height), 56, "Header 56 tall");
        const title = await page
            .getByRole("heading", { name: "Dashboard" })
            .evaluate((el) => {
                const s = getComputedStyle(el);
                return {
                    size: s.fontSize,
                    line: s.lineHeight,
                    font: s.fontFamily,
                };
            });
        assert.deepEqual(title, {
            size: "28px",
            line: "36px",
            font: "JuraRegular",
        });
        assert.equal(
            await page.getByRole("button", { name: /back/i }).count(),
            0,
            "No back on the tab header",
        );

        for (const station of ["this-device", "cloud"]) {
            await page
                .getByTestId(
                    station === "cloud"
                        ? "dash-station-hosted"
                        : "dash-station-local",
                )
                .click();
            for (const window of WINDOWS) {
                await page.getByTestId(`dash-window-${window}`).click();
                for (const metric of METRICS) {
                    await page.getByTestId(`dash-metric-${metric}`).click();
                    const tag = `${skin}-${station}-${window}-${metric}`;
                    const total = await text(page, "dash-total");
                    assert.match(
                        total,
                        new RegExp(
                            `^\\d+(\\.\\d)? (B|KB|MB|GB) · ${PERIODS[window]}$`,
                        ),
                        `${tag}: total+unit+period (${total})`,
                    );
                    const status = await text(page, "dash-status");
                    assert.match(
                        status,
                        /^Running · updated \d{1,2}:\d{2}/,
                        `${tag}: status (${status})`,
                    );
                    await assertChartLabels(page, {
                        window,
                        metric,
                        label: tag,
                    });
                    const thumb = await page
                        .getByTestId("dash-window-thumb")
                        .evaluate((el) => el.style.transform);
                    assert.equal(
                        thumb,
                        `translateX(${WINDOWS.indexOf(window) * 100}%)`,
                    );
                    // UTC-aligned server buckets at the lab's 09:28 in
                    // America/Toronto (west of UTC; 09:28 is outside the
                    // 6h gap hours): the newest bucket is measured, at the
                    // right edge. Gap hours are covered by unit tests.
                    const newestX = await page
                        .getByTestId("dash-chart")
                        .evaluate((root) => {
                            const width = root
                                .querySelector("svg")
                                .getBoundingClientRect().width;
                            const xs = [
                                ...root.querySelectorAll("path"),
                            ].flatMap((path) =>
                                [
                                    ...path
                                        .getAttribute("d")
                                        .matchAll(/[ML]([\d.]+),/g),
                                ].map((match) => Number(match[1])),
                            );
                            return Math.max(...xs) / width;
                        });
                    assert(
                        newestX > 0.99,
                        `${tag}: newest bucket (today) measured (${newestX.toFixed(3)})`,
                    );
                    await page.getByTestId("dash-your-conduits").waitFor();
                    // Same rows whatever the selected station.
                    await assertConduitRows(page, tag);
                    report.matrix.push({ tag, total, status });
                    await page.screenshot({
                        path: join(output, `matrix-${tag}.png`),
                    });
                }
            }
        }
        await measureApca(
            page,
            '[data-testid="dashboard-content"]',
            `matrix-${skin}`,
        );
        assert.deepEqual(errors, [], `lab-${skin}: no page errors`);
        await context.close();
    }

    // --- Motion: thumb slide + chart crossfade 200ms; Reduce Motion instant --
    // The crossfade runs on the Playwright fake clock (Animated reads
    // `Date.now` and steps on `requestAnimationFrame`, both faked), paused
    // before the tap: frames advance only when the verifier says so, so the
    // 200ms window cannot be missed under load (was a wall-clock sample).
    {
        const { page, context } = await open(browser, {
            reduced: false,
            fakeClock: true,
        });
        const transition = await page
            .getByTestId("dash-window-thumb")
            .evaluate((el) => el.style.transition);
        assert.match(transition, /200ms/, "Thumb slides 200ms");
        const charts = page.locator('[data-testid="dash-chart"]');
        // React commits on a real-time MessageChannel task, so poll the DOM
        // in real time; the paused clock keeps the animation where it is.
        const chartCount = async (expected) => {
            const deadline = Date.now() + 5000;
            let count = await charts.count();
            while (count !== expected && Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, 25));
                count = await charts.count();
            }
            return count;
        };
        // Opacity of the outgoing layer (the chart under `aria-hidden`).
        const outgoingOpacity = () =>
            page.evaluate(() => {
                const chart = document.querySelector(
                    '[aria-hidden="true"] [data-testid="dash-chart"]',
                );
                if (!chart) return null;
                let opacity = 1;
                for (let node = chart; node; node = node.parentElement)
                    opacity *= Number(getComputedStyle(node).opacity);
                return opacity;
            });
        await page.clock.pauseAt(
            (await page.evaluate(() => Date.now())) + 1000,
        );
        await page.getByTestId("dash-window-7d").click();
        assert.equal(
            await chartCount(2),
            2,
            "Outgoing chart crossfades over the new one",
        );
        const start = await outgoingOpacity();
        assert(start > 0.95, `Outgoing chart starts opaque (${start})`);
        await page.clock.runFor(100);
        assert.equal(await chartCount(2), 2, "Both charts mid-crossfade");
        const middle = await outgoingOpacity();
        assert(
            middle > 0.2 && middle < 0.8,
            `Outgoing chart half faded at 100ms (${middle})`,
        );
        await page.clock.runFor(150);
        assert.equal(await chartCount(1), 1, "Crossfade finishes by 250ms");
        report.crossfade = { outgoingOpacityAt0ms: start, at100ms: middle };
        await context.close();
        const reduced = await open(browser, { reduced: true });
        assert.equal(
            await reduced.page
                .getByTestId("dash-window-thumb")
                .evaluate((el) => el.style.transition),
            "none",
        );
        await reduced.page.getByTestId("dash-window-7d").click();
        assert.equal(
            await reduced.page.locator('[data-testid="dash-chart"]').count(),
            1,
            "Reduce Motion swaps instantly",
        );
        await reduced.context.close();
    }

    // --- Empty, loading, error, stale and unsupported states -----------------
    const states = [
        {
            id: "device-off",
            params: { dashStation: "this-device", dashDevice: "off" },
            check: async (page) => {
                assert.equal(
                    await text(page, "dash-total"),
                    "0 B · last 30 days",
                );
                assert.equal(await text(page, "dash-status"), "Off");
                await page
                    .getByText(
                        "This Device is off. Turn it on from Home to start collecting history.",
                        { exact: true },
                    )
                    .waitFor();
                await page.getByTestId("dash-go-home").click();
                assert.equal(
                    await page
                        .getByTestId("dashboard-lab-action")
                        .getAttribute("aria-label"),
                    "go-home",
                );
                assert.equal(
                    await page.getByTestId("dash-chart").count(),
                    0,
                    "Empty state replaces the chart",
                );
                // YOUR CONDUITS still lists every conduit (2026-10-29); the
                // stopped LOCAL station has 0 connected.
                assert.deepEqual(await conduitRowIds(page), [
                    "dash-conduit-local",
                    "dash-conduit-hosted-1",
                    "dash-conduit-hosted-2",
                ]);
                assert.equal(
                    await page
                        .getByTestId("dash-conduit-local")
                        .getAttribute("aria-label"),
                    "Local, ID LABD, 0 connected: Personal 0, Public 0",
                );
            },
        },
        {
            id: "device-live",
            params: { dashStation: "this-device", dashWindow: "5m" },
            check: async (page) => {
                assert.match(
                    await text(page, "dash-total"),
                    /^\d+(\.\d)? (B|KB|MB|GB) · last 5 minutes$/,
                );
                assert.match(
                    await text(page, "dash-status"),
                    /^Running · updated \d{1,2}:\d{2}/,
                );
                const liveOption = page.getByTestId("dash-window-5m");
                assert.equal(
                    await liveOption.isChecked(),
                    true,
                    "Live selected",
                );
                assert.equal(
                    await liveOption.getAttribute("aria-label"),
                    "Live",
                    "Live label",
                );
                assert.match(
                    (await page
                        .getByTestId("dash-chart")
                        .getAttribute("aria-label")) ?? "",
                    /^Data shared, last 5 minutes: Personal .+, Public .+\.$/,
                    "Live screen-reader summary (no gap note for buckets beyond the native 288 s history)",
                );
                await page.getByTestId("dash-your-conduits").waitFor();
            },
        },
        {
            id: "device-off-live",
            params: {
                dashStation: "this-device",
                dashDevice: "off",
                dashWindow: "5m",
            },
            check: async (page) => {
                assert.equal(
                    await text(page, "dash-total"),
                    "0 B · last 5 minutes",
                );
                assert.equal(await text(page, "dash-status"), "Off");
                await page.getByTestId("dash-empty-device-off").waitFor();
                assert.equal(await page.getByTestId("dash-chart").count(), 0);
            },
        },
        {
            id: "cloud-no-data-live",
            params: {
                dashStation: "cloud",
                dashCloud: "no-data",
                dashWindow: "5m",
            },
            check: async (page) => {
                assert.equal(
                    await text(page, "dash-total"),
                    "0 B · last 5 minutes",
                );
                assert.match(
                    await text(page, "dash-status"),
                    /^Running · updated /,
                );
                await page.getByTestId("dash-empty-cloud-no-data").waitFor();
            },
        },
        {
            id: "cloud-no-data",
            params: { dashStation: "cloud", dashCloud: "no-data" },
            check: async (page) => {
                assert.equal(
                    await text(page, "dash-total"),
                    "0 B · last 30 days",
                );
                assert.match(
                    await text(page, "dash-status"),
                    /^Running · updated /,
                );
                await page
                    .getByText(
                        "No data yet for this period. Check back once your Cloud station has been on for a while.",
                        { exact: true },
                    )
                    .waitFor();
                assert.equal(await page.getByTestId("dash-chart").count(), 0);
                await assertConduitRows(page, "cloud-no-data");
            },
        },
        {
            id: "no-cloud",
            params: { dashStation: "cloud", dashCloud: "none" },
            check: async (page) => {
                await page
                    .getByText("No Cloud station yet", { exact: true })
                    .waitFor();
                await page
                    .getByText(
                        "Conduit Cloud runs a station for you 24/7, even when your phone is off. Its activity will show here.",
                        { exact: true },
                    )
                    .waitFor();
                assert.equal(
                    await page.getByTestId("dash-data-card").count(),
                    0,
                    "No fake chart",
                );
                // No Cloud: YOUR CONDUITS lists only the LOCAL row.
                assert.deepEqual(await conduitRowIds(page), [
                    "dash-conduit-local",
                ]);
                await page
                    .getByRole("button", { name: "Set up Conduit Cloud" })
                    .click();
                assert.equal(
                    await page
                        .getByTestId("dashboard-lab-action")
                        .getAttribute("aria-label"),
                    "set-up-cloud",
                );
            },
        },
        {
            id: "device-unsupported",
            params: { dashStation: "this-device", dashDevice: "unsupported" },
            check: async (page) => {
                await page
                    .getByText("This Device runs on Android", { exact: true })
                    .waitFor();
                assert.equal(
                    await page.getByTestId("dash-data-card").count(),
                    0,
                    "No invented local history",
                );
                // No local station: YOUR CONDUITS lists only Cloud rows.
                assert.deepEqual(await conduitRowIds(page), [
                    "dash-conduit-hosted-1",
                    "dash-conduit-hosted-2",
                ]);
            },
        },
        {
            id: "device-no-data",
            params: { dashStation: "this-device", dashDevice: "no-data" },
            check: async (page) => {
                assert.equal(
                    await text(page, "dash-total"),
                    "0 B · last 30 days",
                );
                await page.getByTestId("dash-empty-device-no-data").waitFor();
            },
        },
        {
            // Non-product fixture: the app zeroes segments when not RUNNING.
            id: "device-off-history",
            params: { dashStation: "this-device", dashDevice: "off-history" },
            check: async (page) => {
                assert.equal(await text(page, "dash-status"), "Off");
                await page.getByTestId("dash-chart").waitFor();
            },
        },
        {
            id: "cloud-signed-out",
            params: { dashStation: "cloud", dashCloud: "signed-out" },
            check: async (page) => {
                await page
                    .getByText("Sign in to Conduit Cloud", {
                        exact: true,
                    })
                    .waitFor();
                await page.getByTestId("dash-sign-in").click();
                assert.equal(
                    await page
                        .getByTestId("dashboard-lab-action")
                        .getAttribute("aria-label"),
                    "sign-in",
                );
            },
        },
        {
            // Loading skeleton: no data yet → layout-matched skeleton, not a spinner.
            id: "cloud-loading",
            params: { dashStation: "cloud", dashCloud: "loading" },
            check: async (page) => {
                await page.getByTestId("dash-skeleton").waitFor();
                for (const id of [
                    "dash-total",
                    "dash-status",
                    "dash-chart",
                    "dash-loading",
                ]) {
                    assert.equal(
                        await page.getByTestId(id).count(),
                        0,
                        `cloud-loading: ${id} replaced by the skeleton`,
                    );
                }
                // The LOCAL row has data, so the rows are real; the Cloud
                // rows read “–” until the Cloud live response arrives.
                await page.getByTestId("dash-your-conduits").waitFor();
                assert.deepEqual(await cloudRowLabels(page), [
                    "Cloud, Personal, ID OBGE, – connected",
                    "Cloud, Public, ID TTAZ, – connected",
                ]);
            },
        },
        {
            id: "device-loading",
            params: { dashStation: "this-device", dashDevice: "loading" },
            check: async (page) => {
                await page.getByTestId("dash-skeleton").waitFor();
                // Cloud rows have data: the rows are real, not a skeleton.
                assert.equal(
                    await page
                        .getByTestId("dash-your-conduits-skeleton")
                        .count(),
                    0,
                );
                await assertConduitRows(page, "device-loading");
            },
        },
        {
            id: "cloud-error",
            params: { dashStation: "cloud", dashCloud: "error" },
            check: async (page) => {
                assert.equal(
                    await text(page, "dash-status"),
                    "Couldn’t update",
                );
                await page.getByTestId("dash-retry").click();
                assert.equal(
                    await page
                        .getByTestId("dashboard-lab-action")
                        .getAttribute("aria-label"),
                    "retry",
                );
            },
        },
        {
            id: "cloud-stale",
            params: { dashStation: "cloud", dashCloud: "stale" },
            check: async (page) => {
                assert.match(
                    await text(page, "dash-status"),
                    /^Out of date · updated /,
                );
                await page.getByTestId("dash-chart").waitFor();
            },
        },
        {
            // YOUR CONDUITS before the local Conduit ID is known: still one
            // row, the station orb holds the badge slot.
            id: "device-rows-unknown",
            params: { dashStation: "this-device", dashRows: "unknown" },
            check: async (page) => {
                await page.getByTestId("dash-conduit-local-orb").waitFor();
                assert.equal(
                    await page
                        .getByTestId("dash-conduit-local-identicon")
                        .count(),
                    0,
                    "No fixture identity while the ID is unknown",
                );
                assert.equal(
                    await page
                        .getByTestId("dash-conduit-local")
                        .getAttribute("aria-label"),
                    "Local, ID –, 22 connected: Personal 4, Public 18",
                );
            },
        },
        {
            // No account live response yet: every Cloud row “–” (unknown),
            // no split, never invented numbers.
            id: "cloud-rows-unknown",
            params: { dashStation: "cloud", dashRows: "unknown" },
            check: async (page) => {
                assert.deepEqual(await cloudRowLabels(page), [
                    "Cloud, Personal, ID OBGE, – connected",
                    "Cloud, Public, ID TTAZ, – connected",
                ]);
                assert.equal(
                    await page
                        .getByTestId("dash-conduit-hosted-2-kind")
                        .evaluate((element) => element.innerText.trim()),
                    "CLOUD",
                );
                assert.equal(
                    await text(page, "dash-conduit-hosted-2-connected"),
                    "–",
                );
                assert.equal(
                    await page
                        .getByTestId("dash-conduit-hosted-2-scopes")
                        .count(),
                    0,
                );
            },
        },
        {
            // HCB sums every active Cloud conduit per scope: two Public IDs
            // share the Public sum (both “–”, explained); the only Personal
            // ID is exactly the Personal sum.
            id: "cloud-rows-shared-scope",
            params: { dashStation: "cloud", dashRows: "shared-scope" },
            check: async (page) => {
                assert.deepEqual(await cloudRowLabels(page), [
                    "Cloud, Personal, ID OBGE, 35 connected",
                    "Cloud, Public, ID TTAZ, connected count not available for each Cloud station separately",
                    "Cloud, Public, ID Q7NX, connected count not available for each Cloud station separately",
                ]);
                for (const [row, count] of [
                    [1, "35"],
                    [2, "–"],
                    [3, "–"],
                ])
                    assert.equal(
                        await text(
                            page,
                            `dash-conduit-hosted-${row}-connected`,
                        ),
                        count,
                    );
            },
        },
        {
            // One ID active under both scopes: HCB answers per proxy, so each
            // row has its own response (the other one has none: “–”). That
            // ID serves both scopes: both pills.
            id: "cloud-rows-per-proxy",
            params: { dashStation: "cloud", dashRows: "per-proxy" },
            check: async (page) => {
                assert.deepEqual(await cloudRowLabels(page), [
                    "Cloud, Personal, Public, ID OBGE, 35 connected",
                    "Cloud, Public, ID TTAZ, – connected",
                ]);
                assert.equal(
                    await text(page, "dash-conduit-hosted-1-scope"),
                    "Personal Public",
                );
                // Both pills and the label are whole (they wrap, never
                // truncate).
                assert(
                    await page
                        .getByTestId("dash-conduit-hosted-1")
                        .evaluate((row) =>
                            [
                                ...row.querySelectorAll(
                                    '[data-testid$="-kind"], [data-testid$="-scope"] *',
                                ),
                            ].every(
                                (node) =>
                                    node.scrollWidth <= node.clientWidth + 0.5,
                            ),
                        ),
                    "cloud-rows-per-proxy: label and pills not cut off",
                );
            },
        },
    ];
    for (const skin of SKINS) {
        for (const state of states) {
            const { page, context, errors } = await open(browser, {
                skin,
                params: state.params,
            });
            await state.check(page);
            await assertGatedSectionsHidden(page, `${state.id}-${skin}`);
            await measureApca(
                page,
                '[data-testid="dashboard-content"]',
                `${state.id}-${skin}`,
            );
            await page.screenshot({
                path: join(output, `state-${state.id}-${skin}.png`),
            });
            assert.deepEqual(errors, [], `${state.id}: no page errors`);
            report.states.push({ id: state.id, skin });
            await context.close();
        }
    }

    // --- “Who are you helping?” map: placement, modal, Live → 48h ----------
    report.regional = [];
    for (const skin of SKINS) {
        for (const station of ["cloud", "this-device"]) {
            const tag = `regional-${skin}-${station}`;
            const { page, context, errors } = await open(browser, {
                skin,
                height: 1300,
                params: {
                    dashStation: station,
                    dashWindow: "48h",
                    dashRegions: "on",
                },
            });
            await assertRegionalCard(page, tag);
            await measureApca(page, '[data-testid="dashboard-content"]', tag);
            await page.screenshot({ path: join(output, `${tag}-48h.png`) });

            // Open from the map; the list follows the spinner.
            await page.getByTestId("dash-regional-map").click();
            await page.getByTestId("dash-regional-modal").waitFor();
            const rows48h = await regionalModalRows(page);
            assert.deepEqual(
                rows48h.map((row) => row.region),
                REGIONAL_EXPECTED[station],
                `${tag}: drawable regions by data shared`,
            );
            for (const row of rows48h) {
                assert.match(
                    row.text,
                    /^\S.* \d+(\.\d+)? (B|KB|MB|GB)$/,
                    `${tag}: name and amount (${row.text})`,
                );
            }
            const close = await page
                .getByTestId("dash-regional-close")
                .boundingBox();
            assert(
                close.width >= 44 && close.height >= 44,
                `${tag}: close target ≥44`,
            );
            // After the fade-in (opaque text only).
            await page.waitForFunction(() => {
                let opacity = 1;
                for (
                    let node = document.querySelector(
                        '[data-testid="dash-regional-modal"]',
                    );
                    node;
                    node = node.parentElement
                )
                    opacity *= Number(getComputedStyle(node).opacity);
                return opacity === 1;
            });
            await measureApca(
                page,
                '[data-testid="dash-regional-modal"]',
                `${tag}-modal`,
            );
            await page.screenshot({ path: join(output, `${tag}-modal.png`) });
            // × closes it.
            await page.getByTestId("dash-regional-close").click();
            await page
                .getByTestId("dash-regional-modal")
                .waitFor({ state: "detached" });
            // Escape (web Back) closes it.
            await page.getByTestId("dash-regional-map").click();
            await page.getByTestId("dash-regional-list").waitFor();
            await page.keyboard.press("Escape");
            await page
                .getByTestId("dash-regional-modal")
                .waitFor({ state: "detached" });
            // A tap on the backdrop closes it; a tap on the card does not.
            await page.getByTestId("dash-regional-map").click();
            await page.getByTestId("dash-regional-list").waitFor();
            await page.getByTestId("dash-regional-list").click();
            assert.equal(
                await page.getByTestId("dash-regional-modal").count(),
                1,
                `${tag}: a tap inside keeps it open`,
            );
            await page.mouse.click(4, 4);
            await page
                .getByTestId("dash-regional-modal")
                .waitFor({ state: "detached" });

            // Day windows have their own breakdown; Live shows the 48h one.
            await page.getByTestId("dash-window-7d").click();
            await page.getByTestId("dash-regional-map").click();
            const rows7d = await regionalModalRows(page);
            assert.notDeepEqual(
                rows7d.map((row) => row.text),
                rows48h.map((row) => row.text),
                `${tag}: 7d shows its own amounts`,
            );
            await page.keyboard.press("Escape");
            await page
                .getByTestId("dash-regional-modal")
                .waitFor({ state: "detached" });
            await page.getByTestId("dash-window-5m").click();
            await assertRegionalCard(page, `${tag}-live`);
            await page.screenshot({ path: join(output, `${tag}-live.png`) });
            await page.getByTestId("dash-regional-map").click();
            assert.deepEqual(
                (await regionalModalRows(page)).map((row) => row.text),
                rows48h.map((row) => row.text),
                `${tag}: Live shows the 48h breakdown`,
            );
            await page.keyboard.press("Escape");
            await page
                .getByTestId("dash-regional-modal")
                .waitFor({ state: "detached" });
            assert.deepEqual(errors, [], `${tag}: no page errors`);
            report.regional.push({ tag, rows48h, rows7d });
            await context.close();
        }
    }
    // Delayed Cloud window switch: the previous window's map stays in place,
    // dimmed and not openable (never shown as the new window's), until the
    // new window's breakdown arrives.
    for (const skin of SKINS) {
        const tag = `regional-${skin}-delayed-switch`;
        const { page, context, errors } = await open(browser, {
            skin,
            height: 1300,
            params: {
                dashStation: "cloud",
                dashWindow: "48h",
                dashRegions: "on",
                dashWindowLoad: "manual",
            },
        });
        await assertRegionalCard(page, tag);
        await page.getByTestId("dash-regional-map").click();
        const rows48h = await regionalModalRows(page);
        await page.keyboard.press("Escape");
        await page
            .getByTestId("dash-regional-modal")
            .waitFor({ state: "detached" });
        const before = await page
            .getByTestId("dash-your-conduits")
            .boundingBox();
        await page.getByTestId("dash-window-7d").click();
        await page.getByTestId("dash-regional-pending").waitFor();
        assert.equal(
            await page
                .getByTestId("dash-regional-pending")
                .getAttribute("aria-label"),
            "Loading activity…",
            `${tag}: pending map reads as loading`,
        );
        const after = await page
            .getByTestId("dash-your-conduits")
            .boundingBox();
        assert(
            Math.abs(after.y - before.y) <= 0.5,
            `${tag}: the map stays in place while 7d loads`,
        );
        await page.getByTestId("dash-regional-map").click({ force: true });
        assert.equal(
            await page.getByTestId("dash-regional-modal").count(),
            0,
            `${tag}: the pending map does not open`,
        );
        await page.screenshot({ path: join(output, `${tag}-pending.png`) });
        await page.evaluate(() => window.__dashboardLabResolve());
        await page
            .getByTestId("dash-regional-pending")
            .waitFor({ state: "detached" });
        await page.getByTestId("dash-regional-map").click();
        const rows7d = await regionalModalRows(page);
        assert.notDeepEqual(
            rows7d.map((row) => row.text),
            rows48h.map((row) => row.text),
            `${tag}: 7d's own breakdown once it arrives`,
        );
        await page.keyboard.press("Escape");
        assert.deepEqual(errors, [], `${tag}: no page errors`);
        report.regional.push({ tag, rows48h, rows7d });
        await context.close();
    }

    // No rows (the default fixture), This Device unsupported, the empty
    // Cloud states and the loading skeleton: no map and no placeholder.
    for (const [id, params] of [
        ["no-rows", { dashStation: "cloud" }],
        [
            "device-unsupported",
            {
                dashStation: "this-device",
                dashDevice: "unsupported",
                dashRegions: "on",
            },
        ],
        [
            "no-cloud",
            { dashStation: "cloud", dashCloud: "none", dashRegions: "on" },
        ],
        [
            "loading",
            { dashStation: "cloud", dashCloud: "loading", dashRegions: "on" },
        ],
    ]) {
        const { page, context } = await open(browser, { params });
        // Past the heavy-content fallback, so a map would have appeared.
        await page.waitForTimeout(1500);
        assert.equal(
            await page.getByTestId("dash-regional").count(),
            0,
            `regional-${id}: no map`,
        );
        report.regional.push({ tag: `regional-${id}`, map: false });
        await context.close();
    }

    // --- YOUR CONDUITS at 320px: rows fit, split readable ------------------
    for (const station of ["this-device", "cloud"]) {
        const narrow = await open(browser, {
            width: 320,
            height: 1200,
            params: { dashStation: station },
        });
        await assertConduitRows(narrow.page, `rows-320-${station}`);
        const overflow = await narrow.page
            .getByTestId("dash-your-conduits")
            .evaluate((root) => root.scrollWidth - root.clientWidth);
        assert(overflow <= 0.5, `rows-320-${station}: no overflow`);
        await narrow.page.getByTestId("dash-your-conduits").screenshot({
            path: join(output, `rows-320-${station}.png`),
        });
        await narrow.context.close();
    }

    // --- Gaps break lines, lone 4pt dot, partial history mid-axis ------------
    for (const window of WINDOWS) {
        const gaps = await open(browser, {
            params: {
                dashStation: "this-device",
                dashDevice: "gaps",
                dashWindow: window,
                dashMetric: "connected",
            },
        });
        const g = await assertChartLabels(gaps.page, {
            window,
            metric: "connected",
            label: `gaps-${window}`,
        });
        // 48h: a recent run plus a lone hour; 7d also has an older run after
        // the gap. 30d daily buckets bridge a 31-hour gap, so only labels.
        if (window !== "30d") {
            assert(
                g.paths >= (window === "7d" ? 4 : 2),
                `gaps-${window}: lines break at gaps (${g.paths} runs)`,
            );
            assert(g.dots >= 2, `gaps-${window}: lone points are dots`);
            const r = await gaps.page
                .locator('[data-testid="dash-chart"] circle')
                .first()
                .getAttribute("r");
            assert.equal(r, "2", "Lone point is a 4pt dot");
            assert.match(
                (await gaps.page
                    .getByTestId("dash-chart")
                    .getAttribute("aria-label")) ?? "",
                /No data for part of this period\.$/,
                `gaps-${window}: real gaps are announced`,
            );
        }
        await gaps.page.screenshot({
            path: join(output, `gaps-${window}.png`),
        });
        await gaps.context.close();

        const partial = await open(browser, {
            params: {
                dashStation: "cloud",
                dashCloud: "partial",
                dashWindow: window,
            },
        });
        const start = await partial.page
            .getByTestId("dash-chart")
            .evaluate((root) => {
                const svg = root.querySelector("svg").getBoundingClientRect();
                const d = root.querySelector("path").getAttribute("d");
                return Number(/^M([\d.]+)/.exec(d)[1]) / svg.width;
            });
        assert(
            start > 0.5,
            `partial-${window}: history starts mid-axis (${start.toFixed(2)})`,
        );
        await partial.page.screenshot({
            path: join(output, `partial-${window}.png`),
        });
        await partial.context.close();
    }

    // --- Idle running station: zeros, one unbroken line per series ---------
    // Running coverage marks idle periods as measured (zeros), so the line
    // never breaks into separate points around them.
    for (const window of ["5m", "48h"]) {
        for (const metric of METRICS) {
            const tag = `idle-${window}-${metric}`;
            const idle = await open(browser, {
                params: {
                    dashStation: "this-device",
                    dashDevice: "idle",
                    dashWindow: window,
                    dashMetric: metric,
                },
            });
            const g = await assertChartLabels(idle.page, {
                window,
                metric,
                label: tag,
            });
            assert.equal(g.dots, 0, `${tag}: no lone points`);
            assert.equal(g.paths, 2, `${tag}: one line per series`);
            assert.doesNotMatch(
                (await idle.page
                    .getByTestId("dash-chart")
                    .getAttribute("aria-label")) ?? "",
                /No data for part of this period/,
                `${tag}: idle time is not missing data`,
            );
            await idle.page.screenshot({ path: join(output, `${tag}.png`) });
            await idle.context.close();
        }
    }

    // --- 320px label collisions: locales, year crossing, both skins ----------
    for (const skin of SKINS) {
        for (const window of WINDOWS) {
            for (const [locale, now] of [
                ["en-US", "2026-10-26T09"],
                ["de-DE", "2026-10-26T09"],
                ["mr", "2026-10-26T09"],
                ["en-US", "2027-01-04T09"],
            ]) {
                const { page, context } = await open(browser, {
                    width: 320,
                    skin,
                    params: {
                        dashStation: "cloud",
                        dashWindow: window,
                        dashLocale: locale,
                        dashNow: now,
                    },
                });
                const tag = `320-${skin}-${window}-${locale}-${now.slice(0, 10)}`;
                const g = await assertChartLabels(page, {
                    window,
                    metric: "data",
                    label: tag,
                    englishNumbers: locale === "en-US",
                });
                if (
                    now.startsWith("2027") &&
                    window !== "48h" &&
                    window !== "5m"
                ) {
                    const withYear = g.x.filter((x) => /2027/.test(x.text));
                    assert.equal(
                        withYear.length,
                        1,
                        `${tag}: year only on the first label after Jan 1`,
                    );
                }
                const content = await page
                    .getByTestId("dashboard-content")
                    .boundingBox();
                assert(
                    content.width <= 320.5,
                    `${tag}: no horizontal overflow`,
                );
                await page.screenshot({
                    path: join(output, `labels-${tag}.png`),
                });
                await context.close();
            }
        }
    }

    // --- Loading skeleton -------------------------------------------------------------
    // Lab loading fixtures (`dashDevice=loading` / `dashCloud=loading`) hold
    // the skeleton until `window.__dashboardLabResolve()` delivers the live
    // fixture, so placeholder and content geometry are compared in place.
    const box = (page, testID) =>
        page
            .getByTestId(testID)
            .first()
            .evaluate((element) => {
                const rect = element.getBoundingClientRect();
                return { top: rect.top, height: rect.height };
            });
    const skeletonA11y = (page) =>
        page.getByTestId("dashboard-content").evaluate((root) => {
            const visibleToAt = (element) =>
                !element.closest('[aria-hidden="true"]');
            const labelled = [...root.querySelectorAll("[aria-label]")]
                .filter(visibleToAt)
                .map((element) => element.getAttribute("aria-label"))
                .filter((label) => /loading/i.test(label));
            const blocks = [
                ...root.querySelectorAll(
                    '[data-testid^="dash-skeleton-"], [data-testid="dash-your-conduits-skeleton"] [data-testid^="dash-skeleton-conduit-"]',
                ),
            ];
            const focusable = [
                ...root.querySelectorAll(
                    'a, button, input, [tabindex]:not([tabindex="-1"])',
                ),
            ].filter((element) =>
                element.closest(
                    '[data-testid^="dash-skeleton"], [data-testid="dash-your-conduits-skeleton"]',
                ),
            );
            const announcer = root.querySelector(
                '[data-testid="dash-skeleton"]',
            );
            return {
                labelled,
                role: announcer?.getAttribute("role"),
                busy: announcer?.getAttribute("aria-busy"),
                blocks: blocks.length,
                exposedBlocks: blocks.filter(visibleToAt).length,
                focusable: focusable.length,
            };
        });
    const controlStates = (page) =>
        page.evaluate(() =>
            Object.fromEntries(
                [
                    ...document.querySelectorAll(
                        '[data-testid^="dash-window-"], [data-testid^="dash-metric-"], [data-testid^="dash-station-"]',
                    ),
                ]
                    .filter((element) => element.tagName === "INPUT")
                    .map((element) => [
                        element.dataset.testid,
                        element.disabled,
                    ]),
            ),
        );
    const resolveLab = (page) =>
        page.evaluate(() => window.__dashboardLabResolve());
    // Both stations loading: the selected card and every YOUR CONDUITS row
    // (LOCAL + Cloud, listed whatever the selection) have no data yet.
    const loadingParams = (station, extra = {}) => ({
        dashStation: station,
        dashCloud: "loading",
        dashDevice: "loading",
        ...extra,
    });

    for (const skin of SKINS) {
        for (const width of [320, 390]) {
            for (const station of ["this-device", "cloud"]) {
                const tag = `skeleton-${station}-${skin}-${width}`;
                const { page, context, errors } = await open(browser, {
                    skin,
                    width,
                    height: 1000,
                    params: loadingParams(station),
                });
                await page.getByTestId("dash-skeleton").waitFor();
                await assertGatedSectionsHidden(page, tag);
                // A11y: one “Loading dashboard”, blocks hidden, unfocusable.
                const a11y = await skeletonA11y(page);
                assert.deepEqual(
                    a11y.labelled,
                    ["Loading dashboard"],
                    `${tag}: announced once as “Loading dashboard”`,
                );
                assert.equal(a11y.role, "progressbar", `${tag}: role`);
                assert(a11y.blocks >= 5, `${tag}: skeleton blocks present`);
                assert.equal(a11y.exposedBlocks, 0, `${tag}: blocks hidden`);
                assert.equal(a11y.focusable, 0, `${tag}: nothing focusable`);
                // No placeholders for gated country / impact sections.
                assert.equal(
                    await page
                        .locator(
                            '[data-testid*="countr"], [data-testid*="impact"]',
                        )
                        .count(),
                    0,
                    `${tag}: no country/impact placeholders`,
                );
                // Chrome real; window/metric disabled (not hidden).
                const controls = await controlStates(page);
                for (const window of WINDOWS)
                    assert.equal(
                        controls[`dash-window-${window}`],
                        true,
                        `${tag}: window ${window} disabled`,
                    );
                for (const metric of METRICS)
                    assert.equal(
                        controls[`dash-metric-${metric}`],
                        true,
                        `${tag}: metric ${metric} disabled`,
                    );
                assert.equal(controls["dash-station-local"], false);
                assert.equal(controls["dash-station-hosted"], false);
                await page.getByTestId("dash-header").waitFor();
                // Token paint (opaque colour; opacity is the token alpha).
                const paint = await page
                    .getByTestId("dash-skeleton-chart")
                    .evaluate((element) => ({
                        color: getComputedStyle(element).backgroundColor,
                        opacity: Number(getComputedStyle(element).opacity),
                    }));
                assert.equal(
                    paint.color,
                    skin === "current"
                        ? "rgb(25, 18, 36)"
                        : "rgb(196, 215, 223)",
                    `${tag}: surface/skeleton colour`,
                );
                assert(
                    Math.abs(
                        paint.opacity - (skin === "current" ? 0.08 : 0.24),
                    ) < 0.001,
                    `${tag}: surface/skeleton opacity ${paint.opacity}`,
                );
                await page.screenshot({
                    path: join(skeletonOutput, `${tag}.png`),
                });
                // Geometry: placeholder tops/heights vs the loaded content.
                const pairs = [...SKELETON_PAIRS, ...SKELETON_ROWS];
                const before = {};
                for (const [placeholder] of pairs)
                    before[placeholder] = await box(page, placeholder);
                await resolveLab(page);
                await page.getByTestId("dash-chart").waitFor();
                await page.getByTestId("dash-your-conduits").waitFor();
                assert.equal(
                    await page
                        .locator('[data-testid^="dash-skeleton"]')
                        .count(),
                    0,
                    `${tag}: Reduce Motion swaps instantly`,
                );
                const deltas = [];
                for (const [placeholder, real] of pairs) {
                    const after = await box(page, real);
                    const dTop = after.top - before[placeholder].top;
                    const dHeight = after.height - before[placeholder].height;
                    deltas.push({ placeholder, real, dTop, dHeight });
                    assert(
                        Math.abs(dTop) <= SKELETON_TOLERANCE &&
                            Math.abs(dHeight) <= SKELETON_TOLERANCE,
                        `${tag}: ${placeholder} → ${real} shifts (top ${dTop.toFixed(1)}, height ${dHeight.toFixed(1)})`,
                    );
                }
                const controlsAfter = await controlStates(page);
                assert(
                    Object.values(controlsAfter).every((disabled) => !disabled),
                    `${tag}: controls enabled after the first load`,
                );
                await page.screenshot({
                    path: join(skeletonOutput, `${tag}-loaded.png`),
                });
                assert.deepEqual(errors, [], `${tag}: no page errors`);
                report.skeleton.push({ tag, a11y, paint, deltas });
                await context.close();
            }
        }
    }

    // Pulse 1.4 s between the token opacity and 1.6× it; none under
    // Reduce Motion. Sampled in real time over most of a cycle.
    for (const skin of SKINS) {
        const base = skin === "current" ? 0.08 : 0.24;
        for (const reduced of [false, true]) {
            const { page, context } = await open(browser, {
                skin,
                reduced,
                params: loadingParams("cloud"),
            });
            await page.getByTestId("dash-skeleton").waitFor();
            const samples = await page.evaluate(async () => {
                const element = document.querySelector(
                    '[data-testid="dash-skeleton-chart"]',
                );
                const values = [];
                for (let i = 0; i < 24; i++) {
                    values.push(Number(getComputedStyle(element).opacity));
                    await new Promise((resolve) => setTimeout(resolve, 60));
                }
                return values;
            });
            const min = Math.min(...samples);
            const max = Math.max(...samples);
            const tag = `pulse-${skin}-${reduced ? "reduced" : "motion"}`;
            assert(
                min >= base - 0.001,
                `${tag}: never below the token (${min})`,
            );
            assert(
                max <= base * 1.6 + 0.001,
                `${tag}: never above 1.6× the token (${max})`,
            );
            if (reduced)
                assert(max - min < 0.001, `${tag}: no pulse (${min}…${max})`);
            else
                assert(
                    max - min > base * 0.3,
                    `${tag}: pulses (${min.toFixed(3)}…${max.toFixed(3)})`,
                );
            report.skeleton.push({ tag, min, max });
            await context.close();
        }
    }

    // Skeleton → content crossfades 200 ms (fake clock, as the chart rule).
    {
        const { page, context } = await open(browser, {
            reduced: false,
            fakeClock: true,
            params: loadingParams("cloud"),
        });
        await page.getByTestId("dash-skeleton").waitFor();
        await page.clock.pauseAt(
            (await page.evaluate(() => Date.now())) + 1000,
        );
        await resolveLab(page);
        await page.getByTestId("dash-chart").waitFor();
        const outgoing = await page.evaluate(() => {
            const element = document.querySelector(
                '[aria-hidden="true"] [data-testid="dash-skeleton"]',
            );
            if (!element) return null;
            let opacity = 1;
            for (let node = element; node; node = node.parentElement)
                opacity *= Number(getComputedStyle(node).opacity);
            return opacity;
        });
        assert(
            outgoing !== null,
            "Skeleton fades out over the content (crossfade)",
        );
        await page.clock.runFor(250);
        const deadline = Date.now() + 5000;
        while (
            (await page.getByTestId("dash-skeleton").count()) > 0 &&
            Date.now() < deadline
        )
            await new Promise((resolve) => setTimeout(resolve, 25));
        assert.equal(
            await page.getByTestId("dash-skeleton").count(),
            0,
            "Skeleton gone after the 200 ms crossfade",
        );
        report.skeleton.push({ tag: "crossfade", outgoingAtStart: outgoing });
        await context.close();
    }

    // Error replaces the skeleton (timeout shortened for the lab); Retry
    // brings the skeleton back with a fresh timeout. Real request errors
    // (`cloud-error` above) never show a skeleton.
    for (const station of ["this-device", "cloud"]) {
        for (const skin of SKINS) {
            const tag = `skeleton-timeout-${station}-${skin}`;
            const { page, context } = await open(browser, {
                skin,
                params: loadingParams(station, { dashSkeletonTimeout: 1500 }),
            });
            await page.getByTestId("dash-skeleton").waitFor();
            await page.getByTestId("dash-error").waitFor({ timeout: 10_000 });
            assert.equal(
                await page.locator('[data-testid^="dash-skeleton"]').count(),
                0,
                `${tag}: no skeleton left on screen`,
            );
            assert.equal(await text(page, "dash-status"), "Couldn’t update");
            await page
                .getByText(
                    station === "cloud"
                        ? "Couldn’t load your Cloud activity. Check your connection and try again."
                        : "Couldn’t read This Device’s activity. Try again.",
                    { exact: true },
                )
                .waitFor();
            const controls = await controlStates(page);
            assert.equal(
                controls["dash-window-48h"],
                false,
                `${tag}: controls enabled with the error`,
            );
            await measureApca(page, '[data-testid="dashboard-content"]', tag);
            await page.screenshot({ path: join(skeletonOutput, `${tag}.png`) });
            await page.getByTestId("dash-retry").click();
            await page.getByTestId("dash-skeleton").waitFor();
            assert.equal(
                await page
                    .getByTestId("dashboard-lab-action")
                    .getAttribute("aria-label"),
                "retry",
            );
            await page.getByTestId("dash-error").waitFor({ timeout: 10_000 });
            report.skeleton.push({ tag });
            await context.close();
        }
    }

    // Window/metric switching never re-skeletons: the previous chart stays,
    // dimmed to 60%, until the new window's data crossfades in. Station
    // switches: uncached → skeleton, back to a cached station → data at once.
    {
        const { page, context, errors } = await open(browser, {
            params: {
                dashStation: "cloud",
                dashWindowLoad: "manual",
                dashDevice: "loading",
            },
        });
        await page.getByTestId("dash-chart").waitFor();
        await page.getByTestId("dash-window-7d").click();
        const pending = page.getByTestId("dash-chart-pending");
        await pending.waitFor();
        const dim = await pending.evaluate((element) => {
            let opacity = 1;
            for (let node = element; node; node = node.parentElement)
                opacity *= Number(getComputedStyle(node).opacity);
            return opacity;
        });
        assert(Math.abs(dim - 0.6) < 0.01, `Previous chart dimmed (${dim})`);
        assert.equal(
            await pending.getAttribute("aria-label"),
            "Loading activity…",
        );
        assert.equal(
            await page.getByTestId("dash-skeleton").count(),
            0,
            "Window switch never shows the skeleton",
        );
        await page.getByTestId("dash-your-conduits").waitFor();
        assert.equal(
            (await controlStates(page))["dash-window-48h"],
            false,
            "Controls stay enabled while a window loads",
        );
        await page.getByTestId("dash-metric-connected").click();
        assert.equal(await page.getByTestId("dash-skeleton").count(), 0);
        await page.screenshot({
            path: join(skeletonOutput, "window-switch-dimmed.png"),
        });
        // This Device has nothing cached (loading fixture) → skeleton.
        await page.getByTestId("dash-station-local").click();
        await page.getByTestId("dash-skeleton").waitFor();
        // Back to Cloud: its own chart (dimmed, the window still loads).
        await page.getByTestId("dash-station-hosted").click();
        await pending.waitFor();
        assert.equal(await page.getByTestId("dash-skeleton").count(), 0);
        await resolveLab(page);
        await page.getByTestId("dash-chart").waitFor();
        assert.equal(
            await pending.count(),
            0,
            "New chart replaces the dim one",
        );
        // Both stations cached now: switching shows data at once.
        for (const option of ["dash-station-local", "dash-station-hosted"]) {
            await page.getByTestId(option).click();
            await page.getByTestId("dash-chart").waitFor();
            assert.equal(
                await page.getByTestId("dash-skeleton").count(),
                0,
                `${option}: cached station shows data at once`,
            );
        }
        assert.deepEqual(errors, [], "window-switch: no page errors");
        report.skeleton.push({ tag: "window-switch", dim });
        await context.close();
    }

    // YOUR CONDUITS ignores the selector: the
    // same rows, values and order on both stations; after the first data
    // the selector never re-skeletons them.
    {
        const { page, context, errors } = await open(browser, {
            params: loadingParams("this-device"),
        });
        await page.getByTestId("dash-your-conduits-skeleton").waitFor();
        await resolveLab(page);
        await page.getByTestId("dash-your-conduits").waitFor();
        const labels = async () =>
            page
                .getByTestId("dash-your-conduits")
                .locator('[data-testid^="dash-conduit-"][aria-label]')
                .evaluateAll((elements) =>
                    elements.map((element) => [
                        element.dataset.testid,
                        element.getAttribute("aria-label"),
                    ]),
                );
        const onDevice = await labels();
        await assertConduitRows(page, "selector-this-device");
        await page.getByTestId("dash-station-hosted").click();
        await page.getByTestId("dash-chart").waitFor();
        assert.equal(
            await page.getByTestId("dash-your-conduits-skeleton").count(),
            0,
            "Selector switch never re-skeletons YOUR CONDUITS",
        );
        assert.deepEqual(await labels(), onDevice, "Same rows on Cloud");
        await assertConduitRows(page, "selector-cloud");
        await page.getByTestId("dash-station-local").click();
        assert.deepEqual(await labels(), onDevice, "Same rows back");
        await page.screenshot({
            path: join(skeletonOutput, "rows-all-conduits-cloud.png"),
        });
        assert.deepEqual(errors, [], "selector rows: no page errors");
        report.skeleton.push({ tag: "rows-ignore-selector", rows: onDevice });
        await context.close();
    }

    // --- Real web route: truthful browser states, 600 clamp, gated sections --
    for (const width of [320, 390, 1280]) {
        for (const skin of SKINS) {
            const context = await browser.newContext({
                viewport: { width, height: 900 },
                reducedMotion: "reduce",
                serviceWorkers: "block",
            });
            await context.addInitScript((id) => {
                localStorage.setItem("appSkin", id);
            }, skin);
            const page = await context.newPage();
            const errors = [];
            page.on("pageerror", (error) => errors.push(error.message));
            await page.goto(new URL("/hosted-dashboard", BASE_URL).toString());
            await page
                .getByTestId("dashboard-content")
                .waitFor({ timeout: 180_000 });
            const tag = `route-${width}-${skin}`;
            // Browser without a Cloud station: the No Cloud card, not a redirect.
            await page.getByTestId("dash-empty-no-cloud").waitFor();
            const content = await page
                .getByTestId("dashboard-content")
                .boundingBox();
            assert(content.width <= 600.5, `${tag}: 600 clamp`);
            assert(
                Math.abs(content.x + content.width / 2 - width / 2) <= 1,
                `${tag}: centred`,
            );
            await assertGatedSectionsHidden(page, tag);
            assert.equal(
                await page.getByTestId("dash-regional").count(),
                0,
                `${tag}: no map without a station`,
            );
            await measureApca(page, '[data-testid="dashboard-content"]', tag);
            await page.screenshot({
                path: join(output, `${tag}-no-cloud.png`),
            });
            // This Device in a browser is truthfully unsupported.
            await page.getByTestId("dash-station-local").click();
            await page.getByTestId("dash-empty-device-unsupported").waitFor();
            assert.equal(await page.getByTestId("dash-chart").count(), 0);
            assert.equal(
                await page.getByTestId("dash-regional").count(),
                0,
                `${tag}: no This Device map in a browser`,
            );
            await page.screenshot({
                path: join(output, `${tag}-unsupported.png`),
            });
            await page.getByTestId("dash-station-hosted").click();
            if (width === 390 && skin === "current") {
                await page.getByTestId("dash-set-up-cloud").click();
                await page.waitForURL(/hosted-setup/, { timeout: 60_000 });
            }
            report.route.push({ tag, content });
            assert.deepEqual(errors, [], `${tag}: no page errors`);
            await context.close();
        }
    }
    report.apcaExceptions = summarizeApcaExceptions(report.apca);
    console.log(describeApcaExceptions(report.apcaExceptions));
} finally {
    await browser.close();
    writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
    writeFileSync(
        join(skeletonOutput, "report.json"),
        JSON.stringify(report.skeleton, null, 2),
    );
}
console.log(
    `verify-dashboard: ${report.matrix.length} matrix cells, ${report.states.length} states, ${report.labels.length} label layouts, ${report.apca.length} APCA samples, ${report.route.length} route checks, ${report.regional.length} map checks, ${report.skeleton.length} skeleton checks, crossfade outgoing opacity ${report.crossfade.outgoingOpacityAt0ms.toFixed(2)} → ${report.crossfade.at100ms.toFixed(2)} at 100ms (fake clock) → ${output}`,
);
