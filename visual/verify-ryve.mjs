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

// OAT/Ryve claim modal (decision “Ryve claim modal
// restored”; planner, ). Every tap on the OAT button or
// Settings › Rewards opens the Ryve claim modal, morphing out of the tapped
// control like the Personal Pairing modal. Real web routes `/` and
// `/settings` signed out (no hosted claim on web → the modal offers Get Ryve
// only; nothing is claimed), plus `/orb-lab?scenario=ryve-handoff` for the
// hosted-claim modal (Open in Ryve + Get Ryve ↗ + claim QR), the Android
// branch (installed → Open in Ryve, absent → Get Ryve ↗, QR either way) and
// claim bundles (gate ON by default, `ryveBundles=0` OFF) with fixture
// linking — the lab records only the destination kind and station count;
// Ryve and stores are never opened. A bundle's QR is read back from its SVG
// and compared with an independently built link (Node crypto + JSON)
// encoded by the independent `qrcode` encoder; links and keys are never
// printed or saved. The one real “Get Ryve ↗” click is answered by a local
// stub route, so no external site is contacted.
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
    getRyve: "Get Ryve ↗",
    revealQr: "Reveal QR",
};
const QR_TOO_LONG =
    "This claim is too long for a QR code. Use Open in Ryve instead.";
const QR_TOO_LONG_NOT_INSTALLED =
    "This claim is too long for a QR code. Install Ryve on this phone to claim it.";
const SCRIM = "rgba(26, 15, 48, 0.24)";
const MODAL = "ryve-claim";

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
    { title, body, width, label, buttons },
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

/** Which actions the modal offers (testIDs present), in a fixed order. */
async function offered(page) {
    const ids = [
        "ryve-claim-open",
        "ryve-claim-get",
        "ryve-claim-retry",
        "ryve-claim-dismiss",
        "ryve-claim-qr-reveal",
        "ryve-claim-failure",
    ];
    const present = [];
    for (const id of ids)
        if ((await page.getByTestId(id).count()) > 0) present.push(id);
    return present;
}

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
    // --- Real app (web, no hosted claim): the modal offers Get Ryve -------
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

            // Every tap opens the same modal; every dismissal works.
            for (const closer of ["close", "escape", "scrim"]) {
                await oat.click();
                await waitSettled(page, MODAL);
                assert.deepEqual(
                    await offered(page),
                    ["ryve-claim-get"],
                    `${tag}: no claim on web → Get Ryve only, no QR`,
                );
                if (closer === "close") {
                    await assertPanel(page, MODAL, {
                        title: COPY.getTitle,
                        body: COPY.getBody,
                        width,
                        label: `get-${tag}`,
                        buttons: ["ryve-claim-get"],
                    });
                    await page
                        .getByTestId("ryve-claim-get")
                        .getByText(COPY.getRyve, { exact: true })
                        .waitFor();
                    await apca(page, `[data-testid="${MODAL}"]`, `get-${tag}`);
                    await page.screenshot({
                        path: join(output, `get-ryve-${tag}.png`),
                    });
                    await page.getByTestId("ryve-claim-close").click();
                } else if (closer === "escape") {
                    await page.keyboard.press("Escape");
                } else {
                    await page.mouse.click(4, 4);
                }
                await closedPanel(page, MODAL);
                assert.equal(new URL(page.url()).pathname, path);
            }

            // Settings › Rewards is the same owner and the same modal.
            await page.goto(new URL("/settings", BASE_URL).toString());
            await page.getByTestId("settings-title").waitFor({
                timeout: 120000,
            });
            await vis(page, "settings-rewards").click();
            await waitSettled(page, MODAL);
            await page
                .getByTestId(MODAL)
                .getByText(COPY.getTitle, { exact: true })
                .waitFor();
            await page.screenshot({
                path: join(output, `get-ryve-settings-${tag}.png`),
            });
            await page.getByTestId("ryve-claim-close").click();
            await closedPanel(page, MODAL);
            assert.deepEqual(errors, [], `${tag}: no page errors`);
            report.states.push({
                state: `app-${tag}`,
                verified:
                    "tooltip, modal on every tap (Get Ryve only without a claim; X/Escape/scrim), Settings › Rewards opens the same modal",
            });
            await context.close();
        }
    }
    console.log(
        "PASS: real app modal on every tap (Get Ryve without a claim) / Settings › Rewards / tooltip",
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
        await waitSettled(page, MODAL);
        const popup = page.waitForEvent("popup", { timeout: 5000 });
        await page.getByTestId("ryve-claim-get").click();
        const store = await popup;
        assert.equal(new URL(store.url()).origin, "https://ryve.app");
        await store.close();
        await closedPanel(page, MODAL);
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
        for (const source of ["nav-ryve", "settings-rewards"]) {
            const { context, page } = await newPage(browser, {
                width: 390,
                skin: "current",
                reducedMotion,
            });
            await page.goto(
                labUrl({
                    scenario: "ryve-handoff",
                    chrome: "0",
                    ryvePlatform: "android",
                }),
            );
            await page.waitForSelector(READY_SELECTOR);
            await page.getByTestId(source).click();
            const panel = page.getByTestId(MODAL);
            await panel.waitFor();
            const sample = () =>
                panel.evaluate((el) => {
                    const s = getComputedStyle(el);
                    return {
                        opacity: Number(s.opacity),
                        transform: s.transform,
                    };
                });
            await page.waitForTimeout(60);
            const early = await sample();
            await page.waitForTimeout(450);
            const late = await sample();
            assert.equal(late.opacity, 1, `${reducedMotion}: settles opaque`);
            if (reducedMotion === "reduce")
                assert(
                    ["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(
                        early.transform,
                    ),
                    "Reduce Motion: crossfade only, no morph transform",
                );
            else
                assert(
                    early.transform !== late.transform || early.opacity < 1,
                    `morph animates out of ${source}`,
                );
            // Keyboard focus stays inside the modal and returns to the
            // tapped control on close (ModalStore restore).
            await page.keyboard.press("Tab");
            const inside = await page.evaluate(
                (id) =>
                    !!document
                        .querySelector(`[data-testid="${id}"]`)
                        ?.contains(document.activeElement),
                MODAL,
            );
            assert(inside, `${reducedMotion}/${source}: Tab stays inside`);
            await page.keyboard.press("Escape");
            await closedPanel(page, MODAL);
            const restored = await page.evaluate(
                (id) =>
                    document.activeElement?.closest(`[data-testid="${id}"]`) !=
                    null,
                source,
            );
            assert(restored, `${reducedMotion}/${source}: focus restored`);
            report.states.push({
                state: `motion-${reducedMotion}-${source}`,
                early,
                late,
            });
            await context.close();
        }
    }
    console.log(
        "PASS: morph from both entries, Reduce Motion crossfade, focus",
    );

    // --- Lab: web claim modal, Android branch, bundles --------------------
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
            const opened = async () =>
                (
                    await page.getByTestId("ryve-lab-opened").textContent()
                ).trim();
            const modal = page.getByTestId(MODAL);

            // Web with a hosted claim: Open in Ryve + Get Ryve ↗ + the QR on
            // every tap; Open in Ryve keeps the modal (success undetectable).
            await open({});
            for (const source of ["nav-ryve", "settings-rewards"]) {
                await page.getByTestId(source).click();
                await waitSettled(page, MODAL);
                assert.deepEqual(await offered(page), [
                    "ryve-claim-open",
                    "ryve-claim-get",
                    "ryve-claim-qr-reveal",
                ]);
                await page.keyboard.press("Escape");
                await closedPanel(page, MODAL);
            }
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            await assertPanel(page, MODAL, {
                title: COPY.explainerTitle,
                body: COPY.explainerBody,
                width,
                label: `claim-web-${tag}`,
                buttons: ["ryve-claim-open", "ryve-claim-get"],
            });
            await page.screenshot({
                path: join(output, `claim-web-${tag}.png`),
            });
            await modal.getByTestId("ryve-claim-qr-reveal").click();
            await modal.getByTestId("ryve-claim-qr-code").waitFor();
            await apca(page, `[data-testid="${MODAL}"]`, `claim-web-${tag}`);
            await page.screenshot({
                path: join(output, `claim-web-revealed-${tag}.png`),
            });
            await modal.getByTestId("ryve-claim-open").click();
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v1, 1 station)",
            );
            await page.waitForTimeout(300);
            assert.equal(await modal.count(), 1, `${tag}: web modal stays`);
            await page.keyboard.press("Escape");
            await closedPanel(page, MODAL);

            // Android, Ryve installed: Open in Ryve (+ QR) on every tap;
            // Open in Ryve hands over and closes the modal.
            await open({ ryvePlatform: "android" });
            for (let i = 0; i < 2; i++) {
                await page
                    .getByTestId(i ? "settings-rewards" : "nav-ryve")
                    .click();
                await waitSettled(page, MODAL);
                assert.equal(await opened(), "Nothing opened yet");
                assert.deepEqual(await offered(page), [
                    "ryve-claim-open",
                    "ryve-claim-qr-reveal",
                ]);
                await page.getByTestId("ryve-claim-close").click();
                await closedPanel(page, MODAL);
            }
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            await assertPanel(page, MODAL, {
                title: COPY.explainerTitle,
                body: COPY.explainerBody,
                width,
                label: `claim-android-${tag}`,
                buttons: ["ryve-claim-open"],
            });
            await modal
                .getByTestId("ryve-claim-qr-reveal")
                .getByText(COPY.revealQr, { exact: true })
                .waitFor();
            await apca(
                page,
                `[data-testid="${MODAL}"]`,
                `claim-android-${tag}`,
            );
            await page.screenshot({
                path: join(output, `claim-android-${tag}.png`),
            });
            await modal.getByTestId("ryve-claim-open").click();
            await closedPanel(page, MODAL);
            // The build's default gate is ON: this phone + 1 hosted claim.
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v2, 2 stations)",
                `${tag}: default gate ON in this build`,
            );

            // Android, Ryve absent: Get Ryve ↗ (Google Play) + the QR.
            await open({ ryvePlatform: "android", ryveInstalled: "0" });
            await page.getByTestId("settings-rewards").click();
            await waitSettled(page, MODAL);
            assert.deepEqual(await offered(page), [
                "ryve-claim-get",
                "ryve-claim-qr-reveal",
            ]);
            await assertPanel(page, MODAL, {
                title: COPY.getTitle,
                body: COPY.getBody,
                width,
                label: `claim-android-absent-${tag}`,
                buttons: ["ryve-claim-get"],
            });
            await apca(
                page,
                `[data-testid="${MODAL}"]`,
                `claim-android-absent-${tag}`,
            );
            await page.screenshot({
                path: join(output, `claim-android-absent-${tag}.png`),
            });
            await page.getByTestId("ryve-claim-get").click();
            await closedPanel(page, MODAL);
            assert.match(
                await opened(),
                /^Store https:\/\/play\.google\.com\/store\/apps\/details\?id=network\.ryve\.app/,
            );

            // Absent + a claim too long for a QR: install-here copy, never a
            // pointer at the hidden Open in Ryve.
            await open({
                ryvePlatform: "android",
                ryveInstalled: "0",
                // This phone + 15 hosted = 16 stations (17 is too many).
                ryveClaims: "15",
            });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            assert.equal(
                (
                    await page.getByTestId("ryve-claim-qr-too-long").innerText()
                ).trim(),
                QR_TOO_LONG_NOT_INSTALLED,
            );
            assert.deepEqual(await offered(page), ["ryve-claim-get"]);
            await apca(
                page,
                `[data-testid="${MODAL}"]`,
                `too-long-absent-${tag}`,
            );
            await page.screenshot({
                path: join(output, `too-long-absent-${tag}.png`),
            });
            await page.keyboard.press("Escape");
            await closedPanel(page, MODAL);

            // Store failure and refused open stay open with a notice.
            await open({
                ryvePlatform: "android",
                ryveInstalled: "0",
                ryveStoreFails: "1",
            });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            await page.getByTestId("ryve-claim-get").click();
            await page.getByTestId("ryve-claim-notice").waitFor();
            await apca(
                page,
                `[data-testid="${MODAL}"]`,
                `store-failure-${tag}`,
            );
            await page.screenshot({
                path: join(output, `store-failure-${tag}.png`),
            });
            await page.keyboard.press("Escape");
            await closedPanel(page, MODAL);
            await open({ ryvePlatform: "android", ryveOpenFails: "1" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            await page.getByTestId("ryve-claim-open").click();
            await page.getByTestId("ryve-claim-notice").waitFor();
            await apca(page, `[data-testid="${MODAL}"]`, `open-failure-${tag}`);
            await page.screenshot({
                path: join(output, `open-failure-${tag}.png`),
            });
            await page.getByTestId("ryve-claim-close").click();
            await closedPanel(page, MODAL);
            assert.equal(await opened(), "Nothing opened yet");

            // No local identity: truthful failure in the modal, Try again.
            await open({ ryvePlatform: "android", ryveIdentity: "0" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            assert.deepEqual(await offered(page), [
                "ryve-claim-retry",
                "ryve-claim-dismiss",
                "ryve-claim-failure",
            ]);
            await apca(
                page,
                `[data-testid="${MODAL}"]`,
                `identity-failure-${tag}`,
            );
            await page.screenshot({
                path: join(output, `identity-failure-${tag}.png`),
            });
            await page.getByTestId("ryve-claim-retry").click();
            await page.waitForTimeout(200);
            assert.equal(await modal.count(), 1, `${tag}: retry stays`);
            await page.getByTestId("ryve-claim-dismiss").click();
            await closedPanel(page, MODAL);

            // Claim bundles: gate ON by default; ryveBundles=0 is OFF.
            await open({ ryvePlatform: "android", ryveClaims: "2" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            await page.getByTestId("ryve-claim-open").click();
            await closedPanel(page, MODAL);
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
            await waitSettled(page, MODAL);
            await page.getByTestId("ryve-claim-open").click();
            await closedPanel(page, MODAL);
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v1, 1 station)",
                `${tag}: gate OFF hands over this phone only`,
            );
            // Web 3-station bundle: the QR renders and encodes exactly the
            // link Open in Ryve opens (built independently here).
            await open({ ryveClaims: "3" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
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
            const panelBox = await modal.boundingBox();
            assert(
                qrBox.x >= panelBox.x &&
                    qrBox.x + qrBox.width <= panelBox.x + panelBox.width,
                `${tag}: bundle QR inside the modal`,
            );
            await apca(page, `[data-testid="${MODAL}"]`, `bundle-${tag}`);
            await page.screenshot({ path: join(output, `bundle-${tag}.png`) });
            await page.getByTestId("ryve-claim-open").click();
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v2, 3 stations)",
            );
            await page.keyboard.press("Escape");
            await closedPanel(page, MODAL);
            // Gate OFF on web: the first hosted claim only (version 1 QR).
            await open({ ryveClaims: "3", ryveBundles: "0" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            await page.getByTestId("ryve-claim-qr-reveal").waitFor();
            await page.getByTestId("ryve-claim-open").click();
            assert.equal(
                await opened(),
                "Ryve Conduits screen (v1, 1 station)",
            );
            await page.keyboard.press("Escape");
            await closedPanel(page, MODAL);
            // 16 named stations exceed QR version 40: truthful message,
            // Open in Ryve still hands over all 16.
            await open({ ryveClaims: "16" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            const tooLong = page.getByTestId("ryve-claim-qr-too-long");
            await tooLong.waitFor();
            assert.equal((await tooLong.innerText()).trim(), QR_TOO_LONG);
            assert.equal(
                await page.getByTestId("ryve-claim-qr-reveal").count(),
                0,
            );
            await apca(
                page,
                `[data-testid="${MODAL}"]`,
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
            await closedPanel(page, MODAL);
            await open({ ryveClaims: "17" });
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, MODAL);
            await modal
                .getByText("Too many stations for one claim", { exact: true })
                .waitFor();
            assert.deepEqual(await offered(page), [
                "ryve-claim-dismiss",
                "ryve-claim-failure",
            ]);
            await apca(page, `[data-testid="${MODAL}"]`, `too-many-${tag}`);
            await page.screenshot({
                path: join(output, `too-many-${tag}.png`),
            });
            await page.getByTestId("ryve-claim-dismiss").click();
            await closedPanel(page, MODAL);
            assert.equal(await opened(), "Nothing opened yet");
            assert.deepEqual(errors, [], `${tag}: no lab page errors`);
            report.states.push({
                state: `lab-${tag}`,
                verified:
                    "web claim modal (Open in Ryve + Get Ryve + QR, every tap, stays after Open); Android installed → Open in Ryve + QR every tap, Open closes; absent → Get Ryve + QR → Google Play; store/open failures inline; identity failure + Try again; bundles default ON (Android v2 phone + hosted; web 3-station QR = independently built link, modules ≥ 2 px; 16 stations QR too long), ryveBundles=0 → v1 one station; >16 notice (Close only)",
            });
            await context.close();
        }
    }
    console.log(
        "PASS: lab claim modal (web, Android installed/absent), failures, claim bundles (default ON, QR decodes to the bundle link, gate OFF)",
    );

    writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log(`Ryve claim modal verified. Evidence: ${output}`);
} finally {
    await browser.close();
}
