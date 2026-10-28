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
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BASELINE_ROOT = join(PROJECT_ROOT, "visual", "baselines");
export const ARTIFACT_ROOT = join(PROJECT_ROOT, "artifacts", "visual-diff");
export const CURRENT_ROOT = join(ARTIFACT_ROOT, "current");
export const DIFF_ROOT = join(ARTIFACT_ROOT, "diff");
export const REPORT_ROOT = join(ARTIFACT_ROOT, "reports");
// Package evidence for the 2.6 verifiers. Accepted packages' folders are never
// overwritten: the current package is the default, later ones set the variable.
export const PACKAGE_EVIDENCE_ROOT =
    process.env.CONDUIT_EVIDENCE_ROOT ??
    join(PROJECT_ROOT, "artifacts", "conduit-2.6", "p3b", "web");

// Default matches `npm run visual:serve`. The capture browser is always the
// Playwright-managed headless Chromium with an ephemeral profile — it never
// launches or reads the developer's own Chrome installation or profiles.
export const BASE_URL = process.env.CONDUIT_WEB_URL ?? "http://localhost:8090";

export const VIEWPORTS = [
    { id: "mobile", width: 390, height: 844 },
    { id: "desktop", width: 1280, height: 800 },
];

export const READY_SELECTOR = '[data-visualready="true"]';

export function stageSelector(renderer) {
    return `[data-visualstage="${renderer}"]`;
}

export function labUrl(params) {
    const url = new URL("/orb-lab", BASE_URL);
    for (const [key, value] of Object.entries(params)) {
        if (value != null) {
            url.searchParams.set(key, String(value));
        }
    }
    return url.toString();
}

export function parseArgs(argv) {
    const args = {};
    for (const raw of argv.slice(2)) {
        const match = /^--([a-z-]+)(?:=(.*))?$/.exec(raw);
        if (!match) {
            throw new Error(`Unrecognized argument: ${raw}`);
        }
        args[match[1]] = match[2] ?? true;
    }
    return args;
}

export function ensureDir(path) {
    mkdirSync(path, { recursive: true });
    return path;
}

export async function assertServerReachable() {
    try {
        const response = await fetch(BASE_URL, { redirect: "manual" });
        if (response.status >= 500) {
            throw new Error(`Server responded with ${response.status}`);
        }
    } catch (error) {
        throw new Error(
            `Cannot reach the Conduit web app at ${BASE_URL} (${error.message}).\n` +
                `Start it first with: npm run web\n` +
                `Or point CONDUIT_WEB_URL at a running instance.`,
        );
    }
}

/** Reads the scenario registry from the lab page (single source of truth). */
export async function fetchScenarios(page) {
    await page.goto(labUrl({ chrome: "0" }), { waitUntil: "load" });
    await page.waitForFunction(
        () => Array.isArray(window.__ORB_VISUAL_SCENARIOS__),
        undefined,
        { timeout: 120_000 },
    );
    const scenarios = await page.evaluate(
        () => window.__ORB_VISUAL_SCENARIOS__,
    );
    if (!scenarios?.length) {
        throw new Error("Lab page returned an empty scenario registry");
    }
    return scenarios;
}

/** APCA-W3 0.0.98G contrast (Lc) for opaque sRGB text on a background. */
export function apcaLc(text, background) {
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

/**
 * Interactive elements whose disabled state puts their own text in the Lc 30
 * class. Only the NEAREST such ancestor of a text element counts: text in an
 * enabled control inside a disabled container, or in a disabled-looking
 * container that is not a control, still needs 75/45.
 */
export const APCA_CONTROL_SELECTOR = [
    "button",
    "input",
    "select",
    "textarea",
    "a[href]",
    '[role="button"]',
    '[role="switch"]',
    '[role="slider"]',
    '[role="link"]',
].join(", ");

/**
 * PRD APCA thresholds (open item 4): Lc 75 for body/small text, 45 for
 * titles 24px and larger, 30 for disabled text — text whose nearest
 * interactive ancestor (`APCA_CONTROL_SELECTOR`) is disabled (`disabled` or
 * `aria-disabled="true"`).
 */
export function apcaRequirement({ fontSize, disabled = false }) {
    if (disabled) return 30;
    return fontSize >= 24 ? 45 : 75;
}

/**
 * APCA for every visible text element under `rootSelector`: the computed
 * text colour against the median of its composited background pixels with
 * the text hidden. Returns entries `{text, fontSize, color, background, lc,
 * required, opacity, alpha, disabled}`; callers assert `lc ≥ required`
 * (`apcaRequirement`: 75 below 24px, 45 at 24px+, 30 when disabled).
 *
 * `options.occluders` lists selectors of pinned overlays (the floating nav,
 * Home cards): text outside them that currently sits beneath one is skipped,
 * because its sampled background would be the overlay, not its own.
 * `options.exclude` skips text inside matching elements (measured
 * separately). `options.unclippedOnly` skips text partly scrolled out of a
 * clipping ancestor or the viewport, whose clip would sample neighbours;
 * callers that sweep the scroll range measure it at another position.
 */
export async function measureTextApca(page, rootSelector, options = {}) {
    const { PNG } = await import("pngjs");
    const filters = {
        occluders: options.occluders ?? [],
        exclude: options.exclude ?? [],
        unclippedOnly: options.unclippedOnly ?? false,
        controlSelector: APCA_CONTROL_SELECTOR,
    };
    const handles = await page.$$(`${rootSelector} [dir="auto"]`);
    const results = [];
    for (const handle of handles) {
        const info = await handle.evaluate((element, filters) => {
            const occluderSelectors = filters.occluders;
            const own = Array.from(element.childNodes)
                .filter((node) => node.nodeType === Node.TEXT_NODE)
                .map((node) => node.textContent)
                .join("")
                .trim();
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            let opacity = 1;
            for (let node = element; node; node = node.parentElement)
                opacity *= Number(getComputedStyle(node).opacity);
            const control = element.closest(filters.controlSelector);
            const disabled = Boolean(
                control &&
                    (control.disabled === true ||
                        control.getAttribute("aria-disabled") === "true"),
            );
            let occluded = false;
            for (const selector of occluderSelectors) {
                for (const overlay of document.querySelectorAll(selector)) {
                    if (overlay.contains(element) || !overlay.checkVisibility())
                        continue;
                    const box = overlay.getBoundingClientRect();
                    if (
                        rect.bottom > box.top + 0.5 &&
                        rect.top < box.bottom - 0.5 &&
                        rect.right > box.left + 0.5 &&
                        rect.left < box.right - 0.5
                    )
                        occluded = true;
                }
            }
            const excluded = filters.exclude.some((selector) =>
                element.closest(selector),
            );
            let clipped =
                rect.top < -0.5 ||
                rect.bottom > window.innerHeight + 0.5 ||
                rect.left < -0.5 ||
                rect.right > window.innerWidth + 0.5;
            for (
                let node = element.parentElement;
                filters.unclippedOnly && node && !clipped;
                node = node.parentElement
            ) {
                const overflow = getComputedStyle(node);
                if (
                    overflow.overflowY === "visible" &&
                    overflow.overflowX === "visible"
                )
                    continue;
                const box = node.getBoundingClientRect();
                clipped =
                    rect.top < box.top - 0.5 ||
                    rect.bottom > box.bottom + 0.5 ||
                    rect.left < box.left - 0.5 ||
                    rect.right > box.right + 0.5;
            }
            return {
                text: own,
                color: style.color,
                fontSize: Number.parseFloat(style.fontSize),
                visible:
                    rect.width > 0 &&
                    rect.height > 0 &&
                    style.visibility !== "hidden" &&
                    rect.bottom > 0 &&
                    rect.top < window.innerHeight,
                rect: {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                },
                opacity,
                disabled,
                occluded,
                skip: excluded || (filters.unclippedOnly && clipped),
            };
        }, filters);
        if (!info.text || !info.visible || info.occluded || info.skip) continue;
        const match = /rgba?\(([^)]+)\)/.exec(info.color);
        if (!match) throw new Error(`Unparseable colour ${info.color}`);
        const [r, g, b, a = "1"] = match[1].split(",").map((p) => p.trim());
        await handle.evaluate((element) => {
            element.dataset.apcaColor = element.style.color;
            element.style.color = "transparent";
        });
        const clip = {
            x: Math.max(0, Math.floor(info.rect.x)),
            y: Math.max(0, Math.floor(info.rect.y)),
            width: Math.max(1, Math.floor(info.rect.width)),
            height: Math.max(1, Math.floor(info.rect.height)),
        };
        const png = PNG.sync.read(await page.screenshot({ clip }));
        await handle.evaluate((element) => {
            element.style.color = element.dataset.apcaColor ?? "";
        });
        const channels = [[], [], []];
        for (let i = 0; i < png.data.length; i += 4)
            for (let c = 0; c < 3; c++) channels[c].push(png.data[i + c]);
        const background = channels.map((values) => {
            values.sort((x, y) => x - y);
            return values[Math.floor(values.length / 2)];
        });
        const lc = Math.abs(
            apcaLc([Number(r), Number(g), Number(b)], background),
        );
        results.push({
            text: info.text.slice(0, 60),
            fontSize: info.fontSize,
            color: info.color,
            background: `rgb(${background.join(", ")})`,
            lc: Math.round(lc * 10) / 10,
            required: apcaRequirement(info),
            opacity: info.opacity,
            alpha: Number(a),
            disabled: info.disabled,
        });
    }
    return results;
}

/**
 * Lowest APCA Lc per requirement class for a set of `measureTextApca`
 * entries: `{samples, body (≥75 class), title (≥45), disabled (≥30),
 * margin}` where each class is `{lc, text} | null` and `margin` is the
 * smallest `lc − required` over all entries (negative means a failure).
 */
export function summarizeApca(entries) {
    const lowest = (required) =>
        entries
            .filter((entry) => entry.required === required)
            .reduce(
                (min, entry) =>
                    !min || entry.lc < min.lc
                        ? { lc: entry.lc, text: entry.text }
                        : min,
                null,
            );
    const margins = entries.map((entry) => entry.lc - entry.required);
    return {
        samples: entries.length,
        body: lowest(75),
        title: lowest(45),
        disabled: lowest(30),
        margin: margins.length
            ? Math.round(Math.min(...margins) * 10) / 10
            : null,
    };
}

/**
 * Evidence folder for one package's verifiers: `CONDUIT_EVIDENCE_ROOT` when
 * set, otherwise `artifacts/conduit-2.6/<packageId>/web`. Lets a verifier
 * default to its own package without touching accepted packages' folders.
 */
export function packageEvidenceRoot(packageId) {
    return (
        process.env.CONDUIT_EVIDENCE_ROOT ??
        join(PROJECT_ROOT, "artifacts", "conduit-2.6", packageId, "web")
    );
}
