import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright";

import {
    BASE_URL,
    READY_SELECTOR,
    ensureDir,
    labUrl,
    measureTextApca,
    packageEvidenceRoot,
} from "./lib.mjs";

// OAT/Ryve handoff (option C, fewest taps; Figma `1470:42` Open
// Ryve, `1470:62` Get Ryve, OAT `1116:1979`). Real web routes `/` and
// `/settings` signed out (no hosted claim on web → Get Ryve on every tap, the
// explainer not consumed; nothing is claimed), plus
// `/orb-lab?scenario=ryve-handoff` for the hosted-claim panel (first tap
// carries the explainer copy), the Android branch and claim bundles (gate ON
// by default, `ryveBundles=0` OFF) with fixture linking — the lab records
// only the destination kind and station count; Ryve and stores are never
// opened. A bundle's QR is read back from its SVG and compared with an
// independently built link (Node crypto + JSON) encoded by the independent
// `qrcode` encoder; links and keys are never printed or saved. The
// one real “Get Ryve ↗” click is answered by a local stub route, so no
// external site is contacted.
// Evidence: CONDUIT_EVIDENCE_ROOT (default artifacts/conduit-2.6/p6/web)/ryve.
const output = ensureDir(join(packageEvidenceRoot("p6"), "ryve"));
const WIDTHS = [320, 390, 1280];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], geometry: [], states: [], qr: [] };

const COPY = {
    explainerTitle: "Earn OAT rewards in Ryve",
    explainerBody:
        "Your station earns OAT rewards. Ryve is the Psiphon wallet where you claim and keep them. This opens the Ryve app.",
    getTitle: "Get Ryve to claim your rewards",
    getBody:
        "Your station earns OAT rewards. You claim and keep them in Ryve, the Psiphon wallet. It’s free on Google Play and the App Store.",
    openRyve: "Open Ryve",
    notNow: "Not now",
    getRyve: "Get Ryve ↗",
};
const QR_TOO_LONG =
    "This claim is too long for a QR code. Use Open in Ryve instead.";
const APP_FLAG = "ryveExplainerSeen";
const LAB_FLAG = "ryveExplainerSeen.lab";
const SCRIM = "rgba(26, 15, 48, 0.24)";

async function apca(page, rootSelector, label) {
    const entries = await measureTextApca(page, rootSelector);
    assert(entries.length > 0, `${label}: no text measured`);
    for (const entry of entries) {
        report.apca.push({ state: label, ...entry });
        assert.equal(entry.alpha, 1, `${label}: opaque text (${entry.text})`);
        assert(
            entry.opacity > 0.999,
            `${label}: no text opacity (${entry.text}: ${entry.opacity})`,
        );
        assert(
            entry.lc >= entry.required,
            `${label}: APCA Lc ${entry.lc} < ${entry.required} for “${entry.text}” ${entry.color} on ${entry.background}`,
        );
    }
}

async function newPage(browser, { width, skin, reducedMotion = "reduce" }) {
    const context = await browser.newContext({
        viewport: { width, height: 844 },
        serviceWorkers: "block",
        reducedMotion,
    });
    await context.addInitScript((value) => {
        if (!sessionStorage.getItem("p6-seeded")) {
            localStorage.setItem("appSkin", value);
            sessionStorage.setItem("p6-seeded", "1");
        }
    }, skin);
    // Never contact external sites: stub the stores and the Ryve site.
    await context.route(/^https:\/\/(ryve\.app|play\.google\.com)\//, (route) =>
        route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<title>store stub</title>",
        }),
    );
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    return { context, page, errors };
}

const vis = (page, testID) =>
    page.locator(`[data-testid="${testID}"]:visible`).first();

async function waitSettled(page, testID) {
    await page.getByTestId(testID).waitFor();
    // Reduce Motion crossfade is 150 ms; the morph is 350 ms.
    await page.waitForTimeout(420);
}

async function closedPanel(page, testID) {
    await page
        .getByTestId(testID)
        .waitFor({ state: "detached", timeout: 5000 });
}

/** Centred glass panel geometry, scrim, copy and 48px actions. */
async function assertPanel(
    page,
    testID,
    {
        title,
        body,
        width,
        label,
        buttons = [`${testID}-primary`, `${testID}-secondary`],
    },
) {
    const panel = page.getByTestId(testID);
    await panel.getByText(title, { exact: true }).waitFor();
    if (body) await panel.getByText(body, { exact: true }).waitFor();
    const box = await panel.boundingBox();
    const maxWidth = Math.min(400, width - 32);
    assert(
        Math.abs(box.width - maxWidth) <= 1,
        `${label}: panel width ${box.width} ≠ ${maxWidth}`,
    );
    assert(
        Math.abs(box.x + box.width / 2 - width / 2) <= 1,
        `${label}: panel centred`,
    );
    assert.equal(
        await panel.evaluate((el) => getComputedStyle(el).borderTopLeftRadius),
        "32px",
        `${label}: radius 32`,
    );
    const scrim = await page
        .getByTestId(`${testID}-scrim`)
        .evaluate((el) => getComputedStyle(el.parentElement).backgroundColor);
    assert.equal(scrim, SCRIM, `${label}: scrim #1A0F30 24%`);
    for (const id of buttons) {
        const b = await panel.getByTestId(id).boundingBox();
        assert(b.height >= 48, `${label}: ${id} 48 tall`);
    }
    const close = await panel.getByTestId(`${testID}-close`).boundingBox();
    assert(close.width >= 44 && close.height >= 44, `${label}: X ≥ 44`);
    report.geometry.push({ state: label, panel: box });
}

const flag = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);

// Independent encoder (`qrcode` devDependency, as in verify-pairing.mjs).
const referenceQr = createRequire(import.meta.url)("qrcode");

/** Lab fixture key (`RyveHandoffPreview`: seed 0x40 + i), built with Node crypto. */
function labFixtureKey(index) {
    const seed = Buffer.alloc(32, 0x40 + index);
    const privateKey = createPrivateKey({
        key: Buffer.concat([
            Buffer.from("302e020100300506032b657004220420", "hex"),
            seed,
        ]),
        format: "der",
        type: "pkcs8",
    });
    const publicKey = Buffer.from(
        createPublicKey(privateKey).export({ format: "jwk" }).x,
        "base64url",
    );
    return Buffer.concat([seed, publicKey])
        .toString("base64")
        .replace(/=+$/, "");
}

/** The web lab's n-station bundle link, built independently of the app. */
function expectedLabBundle(count) {
    const json = JSON.stringify({
        version: 2,
        data: {
            stations: Array.from({ length: count }, (_, i) => ({
                source: "hosted",
                key: labFixtureKey(i),
                name: `Fixture Cloud ${i + 1}`,
            })),
        },
    });
    const claim = Buffer.from(json, "utf8").toString("base64url");
    const padded = claim + "=".repeat((4 - (claim.length % 4)) % 4);
    return `network.ryve.app://(app)/conduits?claim=${padded}`;
}

/** Dark-module rows and drawn size of the revealed claim QR, from its SVG. */
async function renderedClaimQr(page) {
    return page.getByTestId("ryve-claim-qr-code").evaluate((element) => {
        // Background rect `moduleCount` units wide (viewBox in module units),
        // one path of dark-module runs `M{x} {y}h{n}v1h-{n}z`.
        const svg = element.querySelector("svg");
        const count = Number(svg.querySelector("rect").getAttribute("width"));
        const d = svg.querySelector("path").getAttribute("d");
        const matrix = Array.from({ length: count }, () =>
            Array(count).fill(false),
        );
        for (const [, x, y, run] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g))
            for (let i = 0; i < Number(run); i++)
                matrix[Number(y)][Number(x) + i] = true;
        const box = svg.getBoundingClientRect();
        return {
            rows: matrix.map((row) =>
                row.map((dark) => (dark ? 1 : 0)).join(""),
            ),
            moduleSize: box.width / count,
            drawnWidth: box.width,
            svgNodes: svg.querySelectorAll("rect, path").length,
        };
    });
}

/** Asserts the revealed claim QR encodes `link` exactly (byte, level L, any mask). */
async function assertClaimQrEncodes(page, link, label) {
    const { rows, moduleSize, drawnWidth, svgNodes } =
        await renderedClaimQr(page);
    assert.equal(svgNodes, 2, `${label}: one rect + one path`);
    assert(moduleSize >= 2, `${label}: modules ≥ 2 px (${moduleSize})`);
    let matched = false;
    for (let maskPattern = 0; maskPattern < 8 && !matched; maskPattern++) {
        const reference = referenceQr.create([{ data: link, mode: "byte" }], {
            errorCorrectionLevel: "L",
            maskPattern,
        });
        const n = reference.modules.size;
        if (n !== rows.length) break;
        let same = true;
        for (let y = 0; y < n && same; y++)
            for (let x = 0; x < n && same; x++)
                same = (reference.modules.get(y, x) ? "1" : "0") === rows[y][x];
        matched = same;
    }
    assert(matched, `${label}: QR does not encode the expected bundle link`);
    report.qr.push({
        state: label,
        modules: rows.length,
        modulePx: Math.round(moduleSize * 100) / 100,
        drawnWidth: Math.round(drawnWidth),
        svgNodes,
        encodes: "independently built bundle link",
    });
}

const browser = await chromium.launch();
try {
    // --- Real app (web, no hosted claim): Get Ryve every tap, both entries --
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const tag = `${skin}-${width}`;
            const { context, page, errors } = await newPage(browser, {
                width,
                skin,
            });
            await page.goto(new URL("/", BASE_URL).toString());
            const oat = vis(page, "nav-ryve");
            await oat.waitFor({ timeout: 120000 });
            // Tooltip: localized “Open Ryve” after 500 ms hover, described-by.
            await oat.hover();
            const tooltip = page.getByRole("tooltip");
            await tooltip.getByText(COPY.openRyve, { exact: true }).waitFor();
            assert.equal(
                await oat.getAttribute("aria-describedby"),
                await tooltip.getAttribute("id"),
            );
            assert.equal(await oat.getAttribute("aria-label"), COPY.openRyve);
            const path = new URL(page.url()).pathname;

            // Fewest taps: the very first tap is Get Ryve, no explainer, and
            // the explainer stays unconsumed.
            for (const closer of ["secondary", "close", "escape", "scrim"]) {
                await oat.click();
                await waitSettled(page, "ryve-get");
                assert.equal(
                    await page.getByTestId("ryve-explainer").count(),
                    0,
                );
                assert.equal(await page.getByTestId("ryve-claim").count(), 0);
                if (closer === "secondary") {
                    await assertPanel(page, "ryve-get", {
                        title: COPY.getTitle,
                        body: COPY.getBody,
                        width,
                        label: `get-${tag}`,
                    });
                    await page
                        .getByTestId("ryve-get-primary")
                        .getByText(COPY.getRyve, { exact: true })
                        .waitFor();
                    await apca(page, '[data-testid="ryve-get"]', `get-${tag}`);
                    await page.screenshot({
                        path: join(output, `get-ryve-${tag}.png`),
                    });
                    await page.getByTestId("ryve-get-secondary").click();
                } else if (closer === "close") {
                    await page.getByTestId("ryve-get-close").click();
                } else if (closer === "escape") {
                    await page.keyboard.press("Escape");
                } else {
                    await page.mouse.click(4, 4);
                }
                await closedPanel(page, "ryve-get");
                assert.equal(new URL(page.url()).pathname, path);
            }
            assert.equal(
                await flag(page, APP_FLAG),
                null,
                `${tag}: Get Ryve never consumes the explainer`,
            );
            await page.reload();
            await vis(page, "nav-ryve").waitFor({ timeout: 120000 });
            await vis(page, "nav-ryve").click();
            await waitSettled(page, "ryve-get");
            await page.keyboard.press("Escape");
            await closedPanel(page, "ryve-get");

            // Settings › Rewards is the same owner.
            await page.goto(new URL("/settings", BASE_URL).toString());
            await page.getByTestId("settings-title").waitFor({
                timeout: 120000,
            });
            await vis(page, "settings-rewards").click();
            await waitSettled(page, "ryve-get");
            await page.getByTestId("ryve-get-close").click();
            await closedPanel(page, "ryve-get");
            assert.deepEqual(errors, [], `${tag}: no page errors`);
            report.states.push({
                state: `app-${tag}`,
                verified:
                    "tooltip, Get Ryve on every tap incl. the first (Not now/X/Escape/scrim), explainer not consumed, reload, Settings › Rewards",
            });
            await context.close();
        }
    }
    console.log(
        "PASS: real app Get Ryve on every tap (first included) / reload / Settings › Rewards / tooltip",
    );

    // --- Real app: Get Ryve ↗ opens the Ryve site in a new tab -------------
    for (const skin of SKINS) {
        const { context, page, errors } = await newPage(browser, {
            width: 390,
            skin,
        });
        await page.goto(new URL("/settings", BASE_URL).toString());
        await page.getByTestId("settings-title").waitFor({ timeout: 120000 });
        await vis(page, "settings-rewards").click();
        await waitSettled(page, "ryve-get");
        const popup = page.waitForEvent("popup", { timeout: 5000 });
        await page.getByTestId("ryve-get-primary").click();
        const store = await popup;
        assert.equal(new URL(store.url()).origin, "https://ryve.app");
        await store.close();
        await closedPanel(page, "ryve-get");
        assert.equal(new URL(page.url()).pathname, "/settings");
        assert.deepEqual(errors, []);
        report.states.push({
            state: `app-store-${skin}`,
            verified: "Get Ryve ↗ → ryve.app in a new tab; Conduit stays",
        });
        await context.close();
    }
    console.log("PASS: Get Ryve ↗ (web store link in a new tab)");

    // --- Morph timing: 350 ms open, Reduce Motion 150 ms crossfade --------
    for (const reducedMotion of ["no-preference", "reduce"]) {
        const { context, page } = await newPage(browser, {
            width: 390,
            skin: "current",
            reducedMotion,
        });
        await page.goto(
            labUrl({
                scenario: "ryve-handoff",
                chrome: "0",
                ryveClaim: "none",
            }),
        );
        await page.waitForSelector(READY_SELECTOR);
        await page.getByTestId("nav-ryve").click();
        const panel = page.getByTestId("ryve-get");
        await panel.waitFor();
        const sample = () =>
            panel.evaluate((el) => {
                const s = getComputedStyle(el);
                return { opacity: Number(s.opacity), transform: s.transform };
            });
        await page.waitForTimeout(60);
        const early = await sample();
        await page.waitForTimeout(450);
        const late = await sample();
        assert.equal(late.opacity, 1, `${reducedMotion}: settles opaque`);
        if (reducedMotion === "reduce")
            assert(
                ["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(early.transform),
                "Reduce Motion: crossfade only, no morph transform",
            );
        else
            assert(
                early.transform !== late.transform || early.opacity < 1,
                "morph animates out of the OAT button",
            );
        report.states.push({ state: `motion-${reducedMotion}`, early, late });
        await context.close();
    }
    console.log("PASS: morph and Reduce Motion crossfade");

    // --- Lab: web claim panel, Android branch, bundles --------------------
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const tag = `${skin}-${width}`;
            const { context, page, errors } = await newPage(browser, {
                width,
                skin,
            });
            const open = async (params) => {
                await page.goto(
                    labUrl({
                        scenario: "ryve-handoff",
                        chrome: "0",
                        skin,
                        ...params,
                    }),
                );
                await page.waitForSelector(READY_SELECTOR);
            };
            const resetFlag = async () => {
                await page.evaluate(
                    (k) => localStorage.removeItem(k),
                    LAB_FLAG,
                );
                await page.reload();
                await page.waitForSelector(READY_SELECTOR);
            };
            const opened = async () =>
                (
                    await page.getByTestId("ryve-lab-opened").textContent()
                ).trim();

            // Web with a hosted claim: the first tap is ONE panel carrying
            // the explainer copy and the claim (Open in Ryve + QR + Get Ryve).
            await open({});
            await resetFlag();
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-claim");
            assert.equal(await flag(page, LAB_FLAG), "1", `${tag}: consumed`);
            await assertPanel(page, "ryve-claim", {
                title: COPY.explainerTitle,
                body: COPY.explainerBody,
                width,
                label: `claim-first-${tag}`,
                buttons: ["ryve-claim-open", "ryve-claim-get"],
            });
            const claim = page.getByTestId("ryve-claim");
            await claim.getByTestId("ryve-claim-qr-reveal").click();
            await claim.getByTestId("ryve-claim-qr-code").waitFor();
            await apca(
                page,
                '[data-testid="ryve-claim"]',
                `claim-first-${tag}`,
            );
            await page.screenshot({
                path: join(output, `claim-first-${tag}.png`),
            });
            await claim.getByTestId("ryve-claim-open").click();
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v1, 1 station)",
            );
            await page.keyboard.press("Escape");
            await closedPanel(page, "ryve-claim");
            // Reload keeps it consumed: later taps show the claim panel.
            await page.reload();
            await page.waitForSelector(READY_SELECTOR);
            await page.getByTestId("settings-rewards").click();
            await waitSettled(page, "ryve-claim");
            await claim
                .getByText("Claim rewards in Ryve", { exact: true })
                .waitFor();
            assert.equal(
                await page.getByTestId("ryve-claim-explainer").count(),
                0,
            );
            await page.screenshot({ path: join(output, `claim-${tag}.png`) });
            await page.getByTestId("ryve-claim-close").click();
            await closedPanel(page, "ryve-claim");

            // Android, Ryve absent: Get Ryve on the first tap and every tap;
            // the explainer is not consumed. Get Ryve ↗ → Google Play.
            await open({ ryvePlatform: "android", ryveInstalled: "0" });
            await resetFlag();
            for (let i = 0; i < 2; i++) {
                await page.getByTestId("nav-ryve").click();
                await waitSettled(page, "ryve-get");
                assert.equal(
                    await page.getByTestId("ryve-explainer").count(),
                    0,
                );
                await page.getByTestId("ryve-get-secondary").click();
                await closedPanel(page, "ryve-get");
            }
            assert.equal(await flag(page, LAB_FLAG), null);
            await page.getByTestId("settings-rewards").click();
            await waitSettled(page, "ryve-get");
            await page.getByTestId("ryve-get-primary").click();
            await closedPanel(page, "ryve-get");
            assert.match(
                await opened(),
                /^Store https:\/\/play\.google\.com\/store\/apps\/details\?id=network\.ryve\.app/,
            );

            // Android, installed: first tap explains (consumed), later taps
            // open Ryve directly with no modal.
            await open({ ryvePlatform: "android" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-explainer");
            await assertPanel(page, "ryve-explainer", {
                title: COPY.explainerTitle,
                body: COPY.explainerBody,
                width,
                label: `explainer-${tag}`,
            });
            await apca(
                page,
                '[data-testid="ryve-explainer"]',
                `explainer-${tag}`,
            );
            await page.screenshot({
                path: join(output, `explainer-${tag}.png`),
            });
            await page.getByTestId("ryve-explainer-secondary").click();
            await closedPanel(page, "ryve-explainer");
            assert.equal(await flag(page, LAB_FLAG), "1");
            assert.equal(await opened(), "Nothing opened yet");
            await page.getByTestId("nav-ryve").click();
            await page.waitForTimeout(400);
            assert.equal(await page.getByTestId("ryve-explainer").count(), 0);
            assert.equal(await page.getByTestId("ryve-get").count(), 0);
            // The build's default gate is ON: this phone + 1 hosted claim.
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v2, 2 stations)",
                `${tag}: default gate ON in this build`,
            );

            // Store failure stays open with a notice; open failure reports.
            await open({
                ryvePlatform: "android",
                ryveInstalled: "0",
                ryveStoreFails: "1",
            });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-get");
            await page.getByTestId("ryve-get-primary").click();
            await page.getByTestId("ryve-get-notice").waitFor();
            await apca(
                page,
                '[data-testid="ryve-get"]',
                `store-failure-${tag}`,
            );
            await page.screenshot({
                path: join(output, `store-failure-${tag}.png`),
            });
            await page.keyboard.press("Escape");
            await open({ ryvePlatform: "android", ryveOpenFails: "1" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-failure");
            await apca(
                page,
                '[data-testid="ryve-failure"]',
                `open-failure-${tag}`,
            );
            await page.screenshot({
                path: join(output, `open-failure-${tag}.png`),
            });
            await page.getByTestId("ryve-failure-secondary").click();
            await closedPanel(page, "ryve-failure");

            // Claim bundles: gate ON by default; ryveBundles=0 is OFF.
            await open({ ryvePlatform: "android", ryveClaims: "2" });
            await page.getByTestId("nav-ryve").click();
            await page.waitForTimeout(400);
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v2, 3 stations)",
                `${tag}: Android bundle carries this phone + 2 hosted`,
            );
            await open({
                ryvePlatform: "android",
                ryveClaims: "2",
                ryveBundles: "0",
            });
            await page.getByTestId("nav-ryve").click();
            await page.waitForTimeout(400);
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v1, 1 station)",
                `${tag}: gate OFF hands over this phone only`,
            );
            // Web 3-station bundle: the QR now renders and encodes exactly
            // the link Open in Ryve opens (built independently here).
            await open({ ryveClaims: "3" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-claim");
            assert.equal(
                await page.getByTestId("ryve-claim-qr-too-long").count(),
                0,
            );
            await page.getByTestId("ryve-claim-qr-reveal").click();
            await page.getByTestId("ryve-claim-qr-code").waitFor();
            await assertClaimQrEncodes(
                page,
                expectedLabBundle(3),
                `bundle-3-${tag}`,
            );
            const qrBox = await page
                .getByTestId("ryve-claim-qr-code")
                .boundingBox();
            const panelBox = await page.getByTestId("ryve-claim").boundingBox();
            assert(
                qrBox.x >= panelBox.x &&
                    qrBox.x + qrBox.width <= panelBox.x + panelBox.width,
                `${tag}: bundle QR inside the panel`,
            );
            await apca(page, '[data-testid="ryve-claim"]', `bundle-${tag}`);
            await page.screenshot({ path: join(output, `bundle-${tag}.png`) });
            await page.getByTestId("ryve-claim-open").click();
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v2, 3 stations)",
            );
            await page.keyboard.press("Escape");
            await closedPanel(page, "ryve-claim");
            // Gate OFF on web: the first hosted claim only (version 1 QR).
            await open({ ryveClaims: "3", ryveBundles: "0" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-claim");
            await page.getByTestId("ryve-claim-qr-reveal").waitFor();
            await page.getByTestId("ryve-claim-open").click();
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v1, 1 station)",
            );
            await page.keyboard.press("Escape");
            await closedPanel(page, "ryve-claim");
            // 16 named stations exceed QR version 40: truthful message,
            // Open in Ryve still hands over all 16.
            await open({ ryveClaims: "16" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-claim");
            const tooLong = page.getByTestId("ryve-claim-qr-too-long");
            await tooLong.waitFor();
            assert.equal((await tooLong.innerText()).trim(), QR_TOO_LONG);
            assert.equal(
                await page.getByTestId("ryve-claim-qr-reveal").count(),
                0,
            );
            await apca(
                page,
                '[data-testid="ryve-claim"]',
                `bundle-too-long-${tag}`,
            );
            await page.screenshot({
                path: join(output, `bundle-too-long-${tag}.png`),
            });
            await page.getByTestId("ryve-claim-open").click();
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v2, 16 stations)",
            );
            await page.keyboard.press("Escape");
            await closedPanel(page, "ryve-claim");
            await open({ ryveClaims: "17" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-failure");
            await page
                .getByTestId("ryve-failure")
                .getByText("Too many stations for one claim", { exact: true })
                .waitFor();
            assert.equal(
                await page.getByTestId("ryve-failure-secondary").count(),
                0,
            );
            await apca(page, '[data-testid="ryve-failure"]', `too-many-${tag}`);
            await page.screenshot({
                path: join(output, `too-many-${tag}.png`),
            });
            await page.getByTestId("ryve-failure-primary").click();
            await closedPanel(page, "ryve-failure");
            assert.equal(await opened(), "Nothing opened yet");
            assert.deepEqual(errors, [], `${tag}: no lab page errors`);
            report.states.push({
                state: `lab-${tag}`,
                verified:
                    "web first tap = one panel (explainer copy + claim), reload, later claim panel; Android absent → Get Ryve every tap (not consumed) → Google Play; installed → explainer then direct; store/open failures; bundles default ON (Android v2 phone + hosted; web 3-station QR = independently built link, modules ≥ 2 px; 16 stations QR too long), ryveBundles=0 → v1 one station; >16 notice",
            });
            await context.close();
        }
    }
    console.log(
        "PASS: lab claim panel, Android absent/installed/store/failure, claim bundles (default ON, QR decodes to the bundle link, gate OFF)",
    );

    writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log(`Ryve handoff verified. Evidence: ${output}`);
} finally {
    await browser.close();
}
