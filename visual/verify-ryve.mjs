import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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

// OAT/Ryve handoff (option C; Figma `1470:42` Open Ryve,
// `1470:62` Get Ryve, OAT `1116:1979`). Real web routes `/` and `/settings`
// signed out (no hosted claim on web → Get Ryve; nothing is claimed), plus
// `/orb-lab?scenario=ryve-handoff` for the hosted-claim panel and the
// Android branch with fixture linking (the lab records only the destination
// kind; Ryve and stores are never opened). The one real “Get Ryve ↗” click
// is answered by a local stub route, so no external site is contacted.
// Evidence: CONDUIT_EVIDENCE_ROOT (default artifacts/conduit-2.6/p6/web)/ryve.
const output = ensureDir(join(packageEvidenceRoot("p6"), "ryve"));
const WIDTHS = [320, 390, 1280];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], geometry: [], states: [] };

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

/** Centred glass panel geometry, scrim and copy. */
async function assertPanel(page, testID, { title, body, width, label }) {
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
    const style = await panel.evaluate((el) => {
        const s = getComputedStyle(el);
        return { radius: s.borderTopLeftRadius, blur: s.backdropFilter };
    });
    assert.equal(style.radius, "32px", `${label}: radius 32`);
    const scrim = await page
        .getByTestId(`${testID}-scrim`)
        .evaluate((el) => getComputedStyle(el.parentElement).backgroundColor);
    assert.equal(scrim, SCRIM, `${label}: scrim #1A0F30 24%`);
    for (const id of [`${testID}-primary`, `${testID}-secondary`]) {
        const b = await panel.getByTestId(id).boundingBox();
        assert(b.height >= 48, `${label}: ${id} 48 tall`);
    }
    const close = await panel.getByTestId(`${testID}-close`).boundingBox();
    assert(close.width >= 44 && close.height >= 44, `${label}: X ≥ 44`);
    report.geometry.push({ state: label, panel: box });
}

const browser = await chromium.launch();
try {
    // --- Real app: first use, dismiss, reload, later taps, both entries ---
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

            // First tap: explainer, consumed immediately.
            await oat.click();
            await waitSettled(page, "ryve-explainer");
            assert.equal(
                await page.evaluate((k) => localStorage.getItem(k), APP_FLAG),
                "1",
                `${tag}: first tap persists the explainer flag`,
            );
            await assertPanel(page, "ryve-explainer", {
                title: COPY.explainerTitle,
                body: COPY.explainerBody,
                width,
                label: `explainer-${tag}`,
            });
            const explainer = page.getByTestId("ryve-explainer");
            assert.equal(
                await explainer
                    .getByTestId("ryve-explainer-primary")
                    .getAttribute("aria-label"),
                COPY.openRyve,
            );
            assert.equal(
                await explainer
                    .getByTestId("ryve-explainer-secondary")
                    .getAttribute("aria-label"),
                COPY.notNow,
            );
            await apca(
                page,
                '[data-testid="ryve-explainer"]',
                `explainer-${tag}`,
            );
            await page.screenshot({
                path: join(output, `explainer-${tag}.png`),
            });
            // Not now closes; nothing opened, route unchanged.
            await explainer.getByTestId("ryve-explainer-secondary").click();
            await closedPanel(page, "ryve-explainer");
            assert.equal(new URL(page.url()).pathname, path);

            // Later tap (web, no hosted claim): Get Ryve, every time.
            for (const closer of ["secondary", "close", "escape", "scrim"]) {
                await oat.click();
                await waitSettled(page, "ryve-get");
                assert.equal(
                    await page.getByTestId("ryve-explainer").count(),
                    0,
                );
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
            }

            // Reload: the flag survives; still a later tap.
            await page.reload();
            await vis(page, "nav-ryve").waitFor({ timeout: 120000 });
            await vis(page, "nav-ryve").click();
            await waitSettled(page, "ryve-get");
            await page.keyboard.press("Escape");
            await closedPanel(page, "ryve-get");

            // Settings › Rewards is the same owner and shares the flag.
            await page.goto(new URL("/settings", BASE_URL).toString());
            await page.getByTestId("settings-title").waitFor({
                timeout: 120000,
            });
            await vis(page, "settings-rewards").click();
            await waitSettled(page, "ryve-get");
            assert.equal(await page.getByTestId("ryve-explainer").count(), 0);
            await page.getByTestId("ryve-get-close").click();
            await closedPanel(page, "ryve-get");
            assert.deepEqual(errors, [], `${tag}: no page errors`);
            report.states.push({
                state: `app-${tag}`,
                verified:
                    "tooltip, first-tap explainer persisted, Not now, Get Ryve every later tap (Not now/X/Escape/scrim), reload, Settings shares the flag",
            });
            await context.close();
        }
    }
    console.log(
        "PASS: real app first use / dismiss / reload / later taps / Get Ryve / Settings › Rewards / tooltip",
    );

    // --- Real app: first use from Settings › Rewards; Get Ryve ↗ ----------
    for (const skin of SKINS) {
        const { context, page, errors } = await newPage(browser, {
            width: 390,
            skin,
        });
        await page.goto(new URL("/settings", BASE_URL).toString());
        await page.getByTestId("settings-title").waitFor({ timeout: 120000 });
        await vis(page, "settings-rewards").click();
        await waitSettled(page, "ryve-explainer");
        await page.screenshot({
            path: join(output, `explainer-from-rewards-${skin}.png`),
        });
        // Back/Escape also consume it.
        await page.keyboard.press("Escape");
        await closedPanel(page, "ryve-explainer");
        await vis(page, "nav-ryve").click();
        await waitSettled(page, "ryve-get");
        // Get Ryve ↗ opens the Ryve site (stubbed), closes the modal and
        // leaves Conduit on Settings.
        const popup = page.waitForEvent("popup", { timeout: 5000 });
        await page.getByTestId("ryve-get-primary").click();
        const store = await popup;
        assert.equal(new URL(store.url()).origin, "https://ryve.app");
        await store.close();
        await closedPanel(page, "ryve-get");
        assert.equal(new URL(page.url()).pathname, "/settings");
        assert.deepEqual(errors, []);
        report.states.push({
            state: `app-rewards-first-${skin}`,
            verified:
                "Rewards first tap, Escape consumes, Get Ryve ↗ → ryve.app",
        });
        await context.close();
    }
    console.log("PASS: Rewards first use and Get Ryve ↗ (web store link)");

    // --- Morph timing: 350 ms open, Reduce Motion 150 ms crossfade --------
    for (const reducedMotion of ["no-preference", "reduce"]) {
        const { context, page } = await newPage(browser, {
            width: 390,
            skin: "current",
            reducedMotion,
        });
        await page.goto(labUrl({ scenario: "ryve-handoff", chrome: "0" }));
        await page.waitForSelector(READY_SELECTOR);
        await page.getByTestId("nav-ryve").click();
        const panel = page.getByTestId("ryve-explainer");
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

    // --- Lab: hosted claim panel (web) and Android branch -----------------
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
            const opened = () =>
                page.getByTestId("ryve-lab-opened").textContent();

            // Web with a hosted claim: explainer → Open Ryve → claim panel.
            await open({});
            await page.evaluate((k) => localStorage.removeItem(k), LAB_FLAG);
            await page.reload();
            await page.waitForSelector(READY_SELECTOR);
            await page.getByTestId("nav-ryve").click();
            await waitSettled(page, "ryve-explainer");
            await page.getByTestId("ryve-explainer-primary").click();
            await waitSettled(page, "ryve-claim");
            const claim = page.getByTestId("ryve-claim");
            await claim
                .getByText("Claim rewards in Ryve", { exact: true })
                .waitFor();
            await claim.getByTestId("ryve-claim-qr-reveal").click();
            await claim.getByTestId("ryve-claim-qr-code").waitFor();
            await apca(page, '[data-testid="ryve-claim"]', `claim-${tag}`);
            await page.screenshot({ path: join(output, `claim-${tag}.png`) });
            await claim.getByTestId("ryve-claim-open").click();
            assert.equal((await opened()).trim(), "Ryve Conduits screen");
            await page.keyboard.press("Escape");
            await closedPanel(page, "ryve-claim");
            // Later tap goes straight to the claim panel (no explainer).
            await page.getByTestId("settings-rewards").click();
            await waitSettled(page, "ryve-claim");
            await page.getByTestId("ryve-claim-close").click();
            await closedPanel(page, "ryve-claim");

            // Android, installed: later taps open Ryve directly, no modal.
            await open({ ryvePlatform: "android" });
            await page.getByTestId("nav-ryve").click();
            await page.waitForTimeout(400);
            assert.equal(await page.getByTestId("ryve-get").count(), 0);
            assert.equal(await page.getByTestId("ryve-claim").count(), 0);
            assert.equal((await opened()).trim(), "Ryve Conduits screen");

            // Android, not installed: Get Ryve every tap → Google Play.
            await open({ ryvePlatform: "android", ryveInstalled: "0" });
            for (let i = 0; i < 2; i++) {
                await page.getByTestId("nav-ryve").click();
                await waitSettled(page, "ryve-get");
                await page.getByTestId("ryve-get-secondary").click();
                await closedPanel(page, "ryve-get");
            }
            await page.getByTestId("settings-rewards").click();
            await waitSettled(page, "ryve-get");
            await page.getByTestId("ryve-get-primary").click();
            await closedPanel(page, "ryve-get");
            assert.match(
                (await opened()).trim(),
                /^Store https:\/\/play\.google\.com\/store\/apps\/details\?id=network\.ryve\.app/,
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
            assert.deepEqual(errors, [], `${tag}: no lab page errors`);
            report.states.push({
                state: `lab-${tag}`,
                verified:
                    "web claim panel (explainer → Open Ryve → QR + Open in Ryve), Android installed direct, Get Ryve every tap → Google Play, store/open failures",
            });
            await context.close();
        }
    }
    console.log(
        "PASS: lab claim panel, Android installed/absent/store/failure",
    );

    writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log(`Ryve handoff verified. Evidence: ${output}`);
} finally {
    await browser.close();
}
