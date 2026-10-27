import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import {
    BASE_URL,
    PROJECT_ROOT,
    READY_SELECTOR,
    ensureDir,
    labUrl,
    measureTextApca,
} from "./lib.mjs";

// Personal Pairing page and Reset link (Figma `1406:21585` lane 2,
// confirm `1440:8737`, toast `1427:9583`). The lab
// (`/orb-lab?scenario=pairing-states`) renders the real PersonalPairingScreen,
// shared copy/share owner, reset confirm, ModalStore and toast with redacted
// fixture IDs and a fixture reset outcome: no native service or hosted API,
// so nothing is reset. The real web route is checked signed out.
// Evidence: artifacts/conduit-2.6/p4d/web/pairing (CONDUIT_EVIDENCE_ROOT).
const output = ensureDir(
    join(
        process.env.CONDUIT_EVIDENCE_ROOT ??
            join(PROJECT_ROOT, "artifacts", "conduit-2.6", "p4d", "web"),
        "pairing",
    ),
);
const WIDTHS = [320, 390, 1280];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], geometry: [], states: [] };

const TEXT = {
    intro: "Share this link with friends and family and they will connect to your Conduit station. They will need to paste this link into the Psiphon app.",
    notice: "Your old pairing link no longer works. Share your new link with people to get them connected to your Conduit station.",
    linkDescription: "Anyone with this link can connect",
    notReady: "Your link isn’t ready yet",
    confirmTitle: "Reset pairing link?",
    confirmBody:
        "Your current pairing link will stop working immediately. Anyone who has connected previously will need a new link to connect.",
    restartNote:
        "Your station is on, so it will restart with the new link. Anyone connected right now will be disconnected.",
    cloudNote:
        "If you have a Conduit Cloud station, it restarts with the new link too. The old link stops working there once it’s updated.",
    accountBody:
        "Your current pairing link will stop working once your Cloud station restarts with the new one. Anyone who has connected previously will need a new link to connect.",
    failed: "Your link wasn’t reset. Check your connection and try again.",
    unconfirmed:
        "Your new link isn’t confirmed yet, so the old one may still work. Try again in a moment.",
    rateLimited: "You reset your link a moment ago. Try again in a minute.",
    resetToast: "New pairing link ready",
    copiedToast: "Pairing link copied",
};

async function labPage(
    browser,
    { width, height = 844, skin, reduced = false, params = {} },
) {
    const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: reduced ? "reduce" : "no-preference",
        serviceWorkers: "block",
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
        origin: new URL(BASE_URL).origin,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(
        labUrl({
            scenario: "pairing-states",
            viewport: "fit",
            chrome: "0",
            skin,
            ...params,
        }),
    );
    await page.waitForSelector(READY_SELECTOR);
    await page.getByTestId("pairing-page").waitFor();
    return { page, context, errors };
}

/**
 * `inactive` lists labels of controls asserted disabled just before: their
 * text is recorded but exempt (WCAG 1.4.3 inactive components). The shared
 * disabled primary Button paint measures below 75; see the report.
 */
async function apca(page, rootSelector, label, { inactive = [] } = {}) {
    const entries = await measureTextApca(page, rootSelector);
    assert(entries.length > 0, `${label}: no text measured`);
    for (const entry of entries) {
        if (inactive.includes(entry.text)) {
            report.apca.push({ state: label, ...entry, exempt: "disabled" });
            continue;
        }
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

async function activeTestId(page) {
    return page.evaluate(
        () => document.activeElement?.getAttribute("data-testid") ?? null,
    );
}

async function assertNoHorizontalOverflow(page, label) {
    const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
    );
    assert(overflow <= 0, `${label}: horizontal overflow ${overflow}px`);
}

async function assertTargets(page, ids, label) {
    for (const id of ids) {
        const box = await page.getByTestId(id).boundingBox();
        assert(box, `${label}: ${id} missing`);
        assert(
            box.height >= 44 && box.width >= 44,
            `${label}: ${id} target ${box.width}×${box.height}`,
        );
    }
}

async function disabled(page, id) {
    return (
        (await page.getByTestId(id).getAttribute("aria-disabled")) === "true"
    );
}

async function linkText(page) {
    return page.getByTestId("pairing-page-link").innerText();
}

/** Opens the reset confirm from its button and waits for the morph to settle. */
async function openConfirm(page) {
    await page.getByTestId("pairing-page-reset").click();
    await page.getByTestId("pairing-reset-dialog").waitFor();
    await page.waitForTimeout(450);
}

/** Scrim and Escape never dismiss the destructive reset confirm. */
async function assertNotDismissible(page, label) {
    const panel = await page.getByTestId("pairing-reset-dialog").boundingBox();
    const viewport = page.viewportSize();
    const x = Math.max(4, panel.x / 2);
    const y = panel.y > 24 ? panel.y / 2 : viewport.height - 8;
    await page.mouse.click(x, y);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    assert.equal(
        await page.getByTestId("pairing-reset-dialog").count(),
        1,
        `${label}: scrim/Escape must not dismiss`,
    );
}

async function dialogBody(page) {
    return (
        await page.getByTestId("pairing-reset-dialog-content").innerText()
    ).replace(/\s+/g, " ");
}

const browser = await chromium.launch();
try {
    for (const width of WIDTHS) {
        for (const skin of SKINS) {
            const tag = `${width}-${skin}`;

            // --- Acknowledged link -----------------------------------------
            const ack = await labPage(browser, { width, skin });
            const { page } = ack;
            for (const text of [
                "Settings",
                "Personal Pairing",
                TEXT.intro,
                "Your link",
                TEXT.linkDescription,
                "Copy",
                "Details",
                "Sharing from",
                "Example Station",
                "Send link in",
                "Share link",
                "Reset link",
            ])
                await page.getByText(text, { exact: true }).first().waitFor();
            assert.match(await linkText(page), /^psiphon:\/\/pair\//);
            await assertTargets(
                page,
                [
                    "pairing-back",
                    "pairing-page-copy",
                    "pairing-page-language",
                    "pairing-page-share",
                    "pairing-page-reset",
                ],
                tag,
            );
            for (const id of [
                "pairing-page-copy",
                "pairing-page-share",
                "pairing-page-reset",
            ])
                assert.equal(await disabled(page, id), false, `${tag}: ${id}`);
            const back = await page.getByTestId("pairing-back").boundingBox();
            const share = await page
                .getByTestId("pairing-page-share")
                .boundingBox();
            const reset = await page
                .getByTestId("pairing-page-reset")
                .boundingBox();
            const content = await page
                .getByTestId("pairing-page")
                .boundingBox();
            assert(back.y < share.y, `${tag}: back row above content`);
            assert(reset.y > share.y, `${tag}: Reset link last`);
            assert(content.width <= 600.5, `${tag}: 600 clamp`);
            report.geometry.push({
                state: `acknowledged-${tag}`,
                content,
                share,
                reset,
            });
            await assertNoHorizontalOverflow(page, `acknowledged-${tag}`);
            await apca(
                page,
                '[data-testid="pairing-page"]',
                `acknowledged-${tag}`,
            );
            await page.screenshot({
                path: join(output, `acknowledged-${tag}.png`),
            });

            // Copy toasts above the page; the language list expands inline.
            await page.getByTestId("pairing-page-copy").click();
            await page
                .getByText(TEXT.copiedToast, { exact: true })
                .first()
                .waitFor();
            const copied = await page.evaluate(() =>
                navigator.clipboard.readText(),
            );
            assert.match(copied, /^psiphon:\/\/pair\//, `${tag}: copied link`);
            await page.getByTestId("pairing-page-language").click();
            await page.getByTestId("pairing-language-de").waitFor();
            assert.equal(
                await page
                    .getByTestId("pairing-page-language")
                    .getAttribute("aria-expanded"),
                "true",
            );
            await apca(
                page,
                '[data-testid="pairing-page"]',
                `languages-${tag}`,
            );
            await page.getByTestId("pairing-language-de").click();
            await page
                .getByTestId("pairing-language-de")
                .waitFor({ state: "detached" });
            await page.getByText("Deutsch", { exact: true }).waitFor();

            // --- Reset confirm (stopped): focus Cancel, Enter cancels -------
            await openConfirm(page);
            await page.getByText(TEXT.confirmTitle, { exact: true }).waitFor();
            assert.equal(
                await dialogBody(page),
                `${TEXT.confirmTitle} ${TEXT.confirmBody}`,
            );
            assert.equal(await activeTestId(page), "pairing-reset-cancel");
            const panel = await page
                .getByTestId("pairing-reset-dialog")
                .boundingBox();
            assert(panel.width <= 400.5, `${tag}: web modal max width 400`);
            const actions = await page
                .getByTestId("pairing-reset-dialog-actions")
                .boundingBox();
            assert(
                actions.y + actions.height <= page.viewportSize().height,
                `${tag}: pinned actions on screen`,
            );
            await page.keyboard.press("Enter");
            await page
                .getByTestId("pairing-reset-dialog")
                .waitFor({ state: "detached" });
            await openConfirm(page);
            await assertNotDismissible(page, `confirm-${tag}`);
            await apca(
                page,
                '[data-testid="pairing-reset-dialog"]',
                `confirm-${tag}`,
            );
            await page.screenshot({
                path: join(output, `confirm-stopped-${tag}.png`),
            });
            await page.getByTestId("pairing-reset-cancel").click();
            await page
                .getByTestId("pairing-reset-dialog")
                .waitFor({ state: "detached" });
            assert.deepEqual(ack.errors, []);
            await ack.context.close();

            // --- Applying / unavailable readback: nothing shareable ---------
            for (const state of ["applying", "unavailable"]) {
                const pending = await labPage(browser, {
                    width,
                    skin,
                    params: { pairingState: state },
                });
                await pending.page
                    .getByText(TEXT.notReady, { exact: true })
                    .waitFor();
                for (const id of [
                    "pairing-page-copy",
                    "pairing-page-share",
                    "pairing-page-reset",
                ])
                    assert.equal(
                        await disabled(pending.page, id),
                        true,
                        `${tag}: ${state} disables ${id}`,
                    );
                await pending.page.getByTestId("pairing-page-reset").click({
                    force: true,
                });
                await pending.page.waitForTimeout(300);
                assert.equal(
                    await pending.page
                        .getByTestId("pairing-reset-dialog")
                        .count(),
                    0,
                );
                await apca(
                    pending.page,
                    '[data-testid="pairing-page"]',
                    `${state}-${tag}`,
                    { inactive: ["Copy", "Share link", "Reset link"] },
                );
                await pending.page.screenshot({
                    path: join(output, `${state}-${tag}.png`),
                });
                assert.deepEqual(pending.errors, []);
                await pending.context.close();
            }

            // --- Running: the confirm states the restart --------------------
            const running = await labPage(browser, {
                width,
                skin,
                params: { pairingRunning: "1" },
            });
            await openConfirm(running.page);
            assert.equal(
                await dialogBody(running.page),
                `${TEXT.confirmTitle} ${TEXT.confirmBody} ${TEXT.restartNote}`,
            );
            await apca(
                running.page,
                '[data-testid="pairing-reset-dialog"]',
                `confirm-running-${tag}`,
            );
            await running.page.screenshot({
                path: join(output, `confirm-running-${tag}.png`),
            });
            await running.context.close();

            // --- Pending: Cancel hidden, confirm busy, not dismissible ------
            const hang = await labPage(browser, {
                width,
                skin,
                params: { pairingReset: "hang" },
            });
            await openConfirm(hang.page);
            await hang.page.getByTestId("pairing-reset-confirm").click();
            await hang.page.waitForTimeout(200);
            assert.equal(
                await hang.page.getByTestId("pairing-reset-cancel").count(),
                0,
                `${tag}: Cancel hidden while pending`,
            );
            assert.equal(
                await hang.page
                    .getByTestId("pairing-reset-confirm")
                    .getAttribute("aria-busy"),
                "true",
            );
            await assertNotDismissible(hang.page, `pending-${tag}`);
            await hang.page.screenshot({
                path: join(output, `pending-${tag}.png`),
            });
            await hang.context.close();

            // --- Failure: inline after ≥400ms, modal stays, retryable -------
            const failure = await labPage(browser, {
                width,
                skin,
                params: { pairingReset: "fail" },
            });
            const before = await linkText(failure.page);
            await openConfirm(failure.page);
            for (let attempt = 0; attempt < 2; attempt++) {
                const started = Date.now();
                await failure.page.getByTestId("pairing-reset-confirm").click();
                await failure.page
                    .getByText(TEXT.failed, { exact: true })
                    .waitFor();
                assert(
                    Date.now() - started >= 380,
                    `${tag}: failure after the 400ms minimum`,
                );
                await failure.page
                    .getByTestId("pairing-reset-cancel")
                    .waitFor();
            }
            await apca(
                failure.page,
                '[data-testid="pairing-reset-dialog"]',
                `failure-${tag}`,
            );
            await failure.page.screenshot({
                path: join(output, `failure-${tag}.png`),
            });
            await failure.page.getByTestId("pairing-reset-cancel").click();
            await failure.page
                .getByTestId("pairing-reset-dialog")
                .waitFor({ state: "detached" });
            assert.equal(await linkText(failure.page), before);
            assert.equal(
                await failure.page
                    .getByText(TEXT.resetToast, { exact: true })
                    .count(),
                0,
                `${tag}: no success toast on failure`,
            );
            await failure.context.close();

            // --- Cancel then an immediate confirm tap: nothing is reset -----
            const race = await labPage(browser, { width, skin });
            const raceBefore = await linkText(race.page);
            await openConfirm(race.page);
            const confirmBox = await race.page
                .getByTestId("pairing-reset-confirm")
                .boundingBox();
            await race.page.getByTestId("pairing-reset-cancel").click();
            await race.page.mouse.click(
                confirmBox.x + confirmBox.width / 2,
                confirmBox.y + confirmBox.height / 2,
            );
            await race.page
                .getByTestId("pairing-reset-dialog")
                .waitFor({ state: "detached" });
            await race.page.waitForTimeout(700);
            assert.equal(await linkText(race.page), raceBefore);
            await race.page.getByTestId("pairing-page-intro").waitFor();
            await race.context.close();

            // --- Success: new acknowledged link, notice and toast -----------
            const success = await labPage(browser, { width, skin });
            const old = await linkText(success.page);
            await openConfirm(success.page);
            await success.page.getByTestId("pairing-reset-confirm").click();
            await success.page
                .getByTestId("pairing-reset-dialog")
                .waitFor({ state: "detached" });
            await success.page
                .getByText(TEXT.resetToast, { exact: true })
                .first()
                .waitFor();
            await success.page
                .getByText(TEXT.notice, { exact: true })
                .waitFor();
            assert.notEqual(await linkText(success.page), old);
            assert.equal(
                await success.page
                    .getByText(TEXT.intro, { exact: true })
                    .count(),
                0,
            );
            await apca(
                success.page,
                '[data-testid="pairing-page"]',
                `success-${tag}`,
            );
            await success.page.screenshot({
                path: join(output, `success-${tag}.png`),
            });
            assert.deepEqual(success.errors, []);
            await success.context.close();
            report.states.push(tag);
            console.log(`PASS: Personal Pairing lab ${tag}`);
        }
    }

    // --- Other failure copy and the hosted wrapper link ------------------
    for (const [outcome, text] of [
        ["unconfirmed", TEXT.unconfirmed],
        ["rate-limited", TEXT.rateLimited],
    ]) {
        const lab = await labPage(browser, {
            width: 390,
            skin: "current",
            params: { pairingReset: outcome },
        });
        await openConfirm(lab.page);
        await lab.page.getByTestId("pairing-reset-confirm").click();
        await lab.page.getByText(text, { exact: true }).waitFor();
        await lab.page.screenshot({
            path: join(output, `failure-${outcome}.png`),
        });
        await lab.context.close();
    }
    // --- Confirm copy per reset scope (signed-in device, hosted only) ------
    for (const [scope, running, expected] of [
        [
            "device-and-account",
            "1",
            `${TEXT.confirmTitle} ${TEXT.confirmBody} ${TEXT.cloudNote} ${TEXT.restartNote}`,
        ],
        ["account", "0", `${TEXT.confirmTitle} ${TEXT.accountBody}`],
    ]) {
        for (const skin of SKINS) {
            const lab = await labPage(browser, {
                width: 390,
                skin,
                params: { pairingScope: scope, pairingRunning: running },
            });
            await openConfirm(lab.page);
            assert.equal(await dialogBody(lab.page), expected, `${scope} body`);
            await apca(
                lab.page,
                '[data-testid="pairing-reset-dialog"]',
                `confirm-${scope}-390-${skin}`,
            );
            await lab.page.screenshot({
                path: join(output, `confirm-${scope}-390-${skin}.png`),
            });
            await lab.context.close();
        }
    }
    console.log("PASS: confirm copy per reset scope");

    const wrapper = await labPage(browser, {
        width: 390,
        skin: "current",
        params: { pairingWrapper: "1" },
    });
    assert.match(
        await linkText(wrapper.page),
        /^pairing\.example\.test\/pair\//,
        "wrapper link shown without scheme",
    );
    await wrapper.context.close();
    console.log("PASS: failure copy and wrapper link");

    // --- Reduced motion flips during dismissal: no invisible layer --------
    const motion = await labPage(browser, {
        width: 390,
        skin: "current",
        reduced: true,
    });
    await openConfirm(motion.page);
    await motion.page.getByTestId("pairing-reset-cancel").click();
    await motion.page.emulateMedia({ reducedMotion: "no-preference" });
    await motion.page.waitForTimeout(500);
    assert.equal(
        await motion.page.locator('[aria-modal="true"]').count(),
        0,
        "Closed modal leaves no dialog layer",
    );
    const resetBox = await motion.page
        .getByTestId("pairing-page-reset")
        .boundingBox();
    const hit = await motion.page.evaluate(
        ([x, y]) =>
            Boolean(
                document
                    .elementFromPoint(x, y)
                    ?.closest('[data-testid="pairing-page-reset"]'),
            ),
        [resetBox.x + resetBox.width / 2, resetBox.y + resetBox.height / 2],
    );
    assert(hit, "Background button receives pointer input after dismissal");
    await motion.context.close();
    console.log("PASS: reduced-motion dismissal leaves no input interception");

    // --- Real web route: pushed sub-page, nav visible, signed out ---------
    for (const width of WIDTHS) {
        const context = await browser.newContext({
            viewport: { width, height: 844 },
            serviceWorkers: "block",
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(new URL("/personal-pairing", BASE_URL).toString());
        await page.getByTestId("pairing-page").waitFor({ timeout: 60000 });
        // Signed out on web there is no hosted personal conduit to share.
        await page.getByText(TEXT.notReady, { exact: true }).waitFor();
        for (const id of [
            "pairing-page-copy",
            "pairing-page-share",
            "pairing-page-reset",
        ])
            assert.equal(
                await disabled(page, id),
                true,
                `route ${width}: ${id}`,
            );
        await page.getByTestId("app-bottom-nav").waitFor();
        await page.getByTestId("nav-settings").waitFor();
        await page.screenshot({ path: join(output, `route-${width}.png`) });
        // Direct entry: Back falls back to Settings.
        await page.getByTestId("pairing-back").click();
        await page.waitForURL("**/settings");
        assert.deepEqual(errors, []);
        await context.close();
        console.log(`PASS: real Personal Pairing route ${width}`);
    }
} finally {
    writeFileSync(
        join(output, "report.json"),
        JSON.stringify(report, null, 2) + "\n",
    );
    await browser.close();
}
