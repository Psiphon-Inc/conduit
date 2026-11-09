import assert from "node:assert/strict";
import { join } from "node:path";

import { writeEvidenceJson } from "./evidence-text-redaction.mjs";
import {
    BASE_URL,
    PROJECT_ROOT,
    READY_SELECTOR,
    describeApcaExceptions,
    ensureDir,
    labUrl,
    measureTextApca,
    summarizeApcaExceptions,
} from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

// Account. The lab (`/orb-lab?scenario=account-states`) renders
// the real AccountView, confirm modals, ModalStore and toast against
// fixtures — no hosted API, auth SDK or billing call, so nothing is deleted.
// The real web route is checked signed out (no credentials are used).
// Evidence: artifacts/conduit-2.6/account/web/account (CONDUIT_EVIDENCE_ROOT).
const output = ensureDir(
    join(
        process.env.CONDUIT_EVIDENCE_ROOT ??
            join(PROJECT_ROOT, "artifacts", "conduit-2.6", "account", "web"),
        "account",
    ),
);
const WIDTHS = [320, 390, 1280];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], geometry: [], states: [] };

const TEXT = {
    signInSecondary: "For Conduit Cloud and your subscription",
    helper: "You don’t need an account to run your Conduit Station.",
    deleteTitle: "Delete your account?",
    deleteBody:
        "This deletes your Conduit Cloud Station and removes your account from our servers. You can’t undo this.\n\nIf you pay for a subscription, cancel it in the App Store or Google Play as well. Deleting your account doesn’t stop the billing.",
    signOutTitle: "Sign out?",
    signOutBody:
        "You can sign in again at any time with the same Google account.",
    deleteFailed:
        "Your account wasn’t deleted. Check your connection and try again.",
    deleted: "Account deleted",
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
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(
        labUrl({
            scenario: "account-states",
            viewport: "fit",
            chrome: "0",
            skin,
            ...params,
        }),
    );
    await page.waitForSelector(READY_SELECTOR);
    await page
        .locator(
            '[data-testid="account-signed-in"], [data-testid="account-signed-out"]',
        )
        .first()
        .waitFor();
    return { page, context, errors };
}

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

/** Opens a confirm from its row and waits for the morph to settle. */
async function openConfirm(page, rowId, dialogId) {
    await page.getByTestId(rowId).click();
    await page.getByTestId(dialogId).waitFor();
    await page.waitForTimeout(450);
}

/**
 * The scrim never dismisses Account confirms. Escape (web Back) does nothing
 * on Delete or any pending confirm; on an idle Sign out it cancels, so pass
 * `escape: false` there and check Escape separately.
 */
async function assertNotDismissible(
    page,
    dialogId,
    label,
    { escape = true } = {},
) {
    const panel = await page.getByTestId(dialogId).boundingBox();
    const viewport = page.viewportSize();
    // Click the scrim well outside the panel.
    const x = Math.max(4, panel.x / 2);
    const y = panel.y > 24 ? panel.y / 2 : viewport.height - 8;
    await page.mouse.click(x, y);
    if (escape) await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    assert.equal(
        await page.getByTestId(dialogId).count(),
        1,
        `${label}: scrim${escape ? "/Escape" : ""} must not dismiss`,
    );
}

const browser = await launchGuardedChromium();
try {
    for (const width of WIDTHS) {
        for (const skin of SKINS) {
            const tag = `${width}-${skin}`;

            // --- Signed out ------------------------------------------------
            const out = await labPage(browser, {
                width,
                skin,
                params: { accountState: "signed-out" },
            });
            for (const text of [
                "Settings",
                "Account",
                "Sign in",
                TEXT.signInSecondary,
                TEXT.helper,
            ])
                await out.page.getByText(text, { exact: true }).waitFor();
            await assertTargets(
                out.page,
                ["account-back", "account-signin"],
                tag,
            );
            const back = await out.page
                .getByTestId("account-back")
                .boundingBox();
            const signIn = await out.page
                .getByTestId("account-signin")
                .boundingBox();
            assert(back.y < signIn.y, `${tag}: back row above content`);
            await assertNoHorizontalOverflow(out.page, `signed-out-${tag}`);
            await apca(
                out.page,
                '[data-testid="account-signed-out"]',
                `signed-out-${tag}`,
            );
            await out.page.screenshot({
                path: join(output, `signed-out-${tag}.png`),
            });
            assert.deepEqual(out.errors, []);
            await out.context.close();

            // --- Signed in -------------------------------------------------
            const signedIn = await labPage(browser, { width, skin });
            const { page } = signedIn;
            for (const text of [
                "Signed in as",
                "alex@example.com",
                "Signed in with Google",
                "Subscription",
                "Conduit Cloud",
                "Renews November 19, 2026",
                "Sign out",
                "Delete account",
            ])
                await page.getByText(text, { exact: true }).waitFor();
            await assertTargets(
                page,
                ["account-subscription", "account-signout", "account-delete"],
                tag,
            );
            const signOutBox = await page
                .getByTestId("account-signout")
                .boundingBox();
            const deleteBox = await page
                .getByTestId("account-delete")
                .boundingBox();
            assert(deleteBox.y > signOutBox.y, `${tag}: Delete last`);
            const content = await page
                .getByTestId("account-signed-in")
                .boundingBox();
            assert(content.width <= 600.5, `${tag}: 600 clamp`);
            report.geometry.push({
                state: `signed-in-${tag}`,
                content,
                signOut: signOutBox,
                delete: deleteBox,
            });
            await assertNoHorizontalOverflow(page, `signed-in-${tag}`);
            await apca(
                page,
                '[data-testid="account-signed-in"]',
                `signed-in-${tag}`,
            );
            await page.screenshot({
                path: join(output, `signed-in-${tag}.png`),
            });

            // --- Sign out confirm: focus Cancel, not dismissible, Enter on
            // the focused Cancel cancels (never an implicit confirm).
            await openConfirm(
                page,
                "account-signout",
                "account-signout-dialog",
            );
            await page.getByText(TEXT.signOutTitle, { exact: true }).waitFor();
            await page.getByText(TEXT.signOutBody, { exact: true }).waitFor();
            assert.equal(await activeTestId(page), "account-signout-cancel");
            const signOutPanel = await page
                .getByTestId("account-signout-dialog")
                .boundingBox();
            assert(
                signOutPanel.width <= 400.5,
                `${tag}: web modal max width 400`,
            );
            const actions = await page
                .getByTestId("account-signout-dialog-actions")
                .boundingBox();
            assert(
                actions.y + actions.height <= page.viewportSize().height,
                `${tag}: pinned actions on screen`,
            );
            // Enter on the initially focused Cancel cancels: never confirms.
            await page.keyboard.press("Enter");
            await page.getByTestId("account-signout-dialog").waitFor({
                state: "detached",
            });
            await page.getByTestId("account-signed-in").waitFor();
            await openConfirm(
                page,
                "account-signout",
                "account-signout-dialog",
            );
            await assertNotDismissible(
                page,
                "account-signout-dialog",
                `signout-${tag}`,
                { escape: false },
            );
            await apca(
                page,
                '[data-testid="account-signout-dialog"]',
                `signout-confirm-${tag}`,
            );
            await page.screenshot({
                path: join(output, `confirm-signout-${tag}.png`),
            });
            // Escape (web Back) cancels an idle Sign out without signing out.
            await page.keyboard.press("Escape");
            await page.getByTestId("account-signout-dialog").waitFor({
                state: "detached",
            });
            await page.getByTestId("account-signed-in").waitFor();

            // --- Delete confirm: verbatim copy and focus ---------------------
            await openConfirm(page, "account-delete", "account-delete-dialog");
            await page.getByText(TEXT.deleteTitle, { exact: true }).waitFor();
            const body = await page
                .getByTestId("account-delete-dialog-content")
                .innerText();
            assert(
                body
                    .replace(/\s+/g, " ")
                    .includes(TEXT.deleteBody.replace(/\s+/g, " ")),
                `${tag}: verbatim delete body`,
            );
            assert.equal(await activeTestId(page), "account-delete-cancel");
            await assertNotDismissible(
                page,
                "account-delete-dialog",
                `delete-${tag}`,
            );
            await apca(
                page,
                '[data-testid="account-delete-dialog"]',
                `delete-confirm-${tag}`,
            );
            await page.screenshot({
                path: join(output, `confirm-delete-${tag}.png`),
            });
            await page.getByTestId("account-delete-cancel").click();
            await page.getByTestId("account-delete-dialog").waitFor({
                state: "detached",
            });
            assert.deepEqual(signedIn.errors, []);
            await signedIn.context.close();

            // --- Pending: Cancel hidden, confirm busy, not dismissible -------
            const pending = await labPage(browser, {
                width,
                skin,
                params: { accountDelete: "hang" },
            });
            await openConfirm(
                pending.page,
                "account-delete",
                "account-delete-dialog",
            );
            await pending.page.getByTestId("account-delete-confirm").click();
            await pending.page.waitForTimeout(200);
            assert.equal(
                await pending.page.getByTestId("account-delete-cancel").count(),
                0,
                `${tag}: Cancel hidden while pending`,
            );
            assert.equal(
                await pending.page
                    .getByTestId("account-delete-confirm")
                    .getAttribute("aria-busy"),
                "true",
            );
            await assertNotDismissible(
                pending.page,
                "account-delete-dialog",
                `pending-${tag}`,
            );
            await pending.page.screenshot({
                path: join(output, `pending-delete-${tag}.png`),
            });
            await pending.context.close();

            const pendingSignOut = await labPage(browser, {
                width,
                skin,
                params: { accountSignOut: "hang" },
            });
            await openConfirm(
                pendingSignOut.page,
                "account-signout",
                "account-signout-dialog",
            );
            await pendingSignOut.page
                .getByTestId("account-signout-confirm")
                .click();
            await pendingSignOut.page.waitForTimeout(200);
            assert.equal(
                await pendingSignOut.page
                    .getByTestId("account-signout-cancel")
                    .count(),
                0,
            );
            await assertNotDismissible(
                pendingSignOut.page,
                "account-signout-dialog",
                `pending-signout-${tag}`,
            );
            await pendingSignOut.context.close();

            // --- Failure: inline after ≥400ms, modal stays, retryable ---------
            const failure = await labPage(browser, {
                width,
                skin,
                params: { accountDelete: "fail" },
            });
            await openConfirm(
                failure.page,
                "account-delete",
                "account-delete-dialog",
            );
            for (let attempt = 0; attempt < 2; attempt++) {
                const started = Date.now();
                await failure.page
                    .getByTestId("account-delete-confirm")
                    .click();
                await failure.page
                    .getByText(TEXT.deleteFailed, { exact: true })
                    .waitFor();
                assert(
                    Date.now() - started >= 380,
                    `${tag}: failure after the 400ms minimum`,
                );
                await failure.page
                    .getByTestId("account-delete-cancel")
                    .waitFor();
                assert.equal(
                    await failure.page
                        .getByTestId("account-delete-dialog")
                        .count(),
                    1,
                );
            }
            await apca(
                failure.page,
                '[data-testid="account-delete-dialog"]',
                `delete-failure-${tag}`,
            );
            await failure.page.screenshot({
                path: join(output, `failure-delete-${tag}.png`),
            });
            await failure.context.close();

            // --- Cancel then an immediate Delete tap: nothing is deleted ------
            const race = await labPage(browser, { width, skin });
            await openConfirm(
                race.page,
                "account-delete",
                "account-delete-dialog",
            );
            const confirmBox = await race.page
                .getByTestId("account-delete-confirm")
                .boundingBox();
            await race.page.getByTestId("account-delete-cancel").click();
            await race.page.mouse.click(
                confirmBox.x + confirmBox.width / 2,
                confirmBox.y + confirmBox.height / 2,
            );
            await race.page.getByTestId("account-delete-dialog").waitFor({
                state: "detached",
            });
            await race.page.waitForTimeout(700);
            await race.page.getByTestId("account-signed-in").waitFor();
            assert.equal(
                await race.page
                    .getByText(TEXT.deleted, { exact: true })
                    .count(),
                0,
                `${tag}: a Delete tap during the close morph must not delete`,
            );
            await race.context.close();

            // --- Success: closes to signed-out Account + toast ---------------
            const success = await labPage(browser, { width, skin });
            await openConfirm(
                success.page,
                "account-delete",
                "account-delete-dialog",
            );
            await success.page.getByTestId("account-delete-confirm").click();
            await success.page.getByTestId("account-signed-out").waitFor();
            await success.page
                .getByText(TEXT.deleted, { exact: true })
                .waitFor();
            await success.page.getByTestId("account-delete-dialog").waitFor({
                state: "detached",
            });
            await success.page.screenshot({
                path: join(output, `deleted-toast-${tag}.png`),
            });
            await success.context.close();

            // --- Sign out success returns to signed-out Account ---------------
            const signOut = await labPage(browser, { width, skin });
            await openConfirm(
                signOut.page,
                "account-signout",
                "account-signout-dialog",
            );
            await signOut.page.getByTestId("account-signout-confirm").click();
            await signOut.page.getByTestId("account-signed-out").waitFor();
            await signOut.page.getByTestId("account-signout-dialog").waitFor({
                state: "detached",
            });
            await signOut.context.close();
            report.states.push(tag);
            console.log(`PASS: Account lab ${tag}`);
        }
    }

    // --- Truthful states: no email, no subscription ------------------------
    // Without an email the profile group is headed “Account” (never “Signed
    // in as” with nothing after it), the row states the known method or just
    // “Signed in”, and the avatar is the generic person glyph.
    const NO_EMAIL_CASES = [
        { method: "google", label: "Signed in with Google" },
        { method: "apple", label: "Signed in with Apple" },
        { method: "unknown", label: "Signed in" },
    ];
    for (const width of [320, 390]) {
        for (const skin of SKINS) {
            for (const { method, label } of NO_EMAIL_CASES) {
                const tag = `no-email-${method}-${width}-${skin}`;
                const lab = await labPage(browser, {
                    width,
                    skin,
                    params: {
                        accountEmail: "0",
                        accountMethod: method,
                        accountSubscription: "none",
                    },
                });
                const profile = lab.page.getByTestId("account-profile");
                await profile.getByText("Account", { exact: true }).waitFor();
                await profile.getByText(label, { exact: true }).waitFor();
                assert.equal(
                    await lab.page
                        .getByText("Signed in as", { exact: true })
                        .count(),
                    0,
                    `${tag}: no “Signed in as” without an email`,
                );
                assert.equal(
                    await lab.page.getByText(/@/).count(),
                    0,
                    `${tag}: no email shown`,
                );
                assert.equal(
                    await profile.getByTestId("account-avatar-person").count(),
                    1,
                    `${tag}: person glyph avatar`,
                );
                const glyph = await profile
                    .getByTestId("account-avatar-person")
                    .boundingBox();
                assert(
                    glyph && glyph.width >= 19 && glyph.height >= 19,
                    `${tag}: person glyph drawn`,
                );
                await lab.page
                    .getByText("No active subscription", { exact: true })
                    .waitFor();
                assert.equal(await lab.page.getByText(/Renews/).count(), 0);
                await assertNoHorizontalOverflow(lab.page, tag);
                await apca(lab.page, '[data-testid="account-signed-in"]', tag);
                await lab.page.screenshot({
                    path: join(output, `signed-in-${tag}.png`),
                });
                assert.deepEqual(lab.errors, []);
                await lab.context.close();
            }
        }
    }
    // With an email the monogram stays and no person glyph is drawn.
    const withEmail = await labPage(browser, { width: 390, skin: "current" });
    await withEmail.page
        .getByTestId("account-profile")
        .getByText("A", { exact: true })
        .waitFor();
    assert.equal(
        await withEmail.page.getByTestId("account-avatar-person").count(),
        0,
    );
    await withEmail.context.close();
    const activeNoDate = await labPage(browser, {
        width: 390,
        skin: "current",
        params: { accountSubscription: "active" },
    });
    await activeNoDate.page.getByText("Active", { exact: true }).waitFor();
    assert.equal(await activeNoDate.page.getByText(/Renews/).count(), 0);
    await activeNoDate.context.close();
    console.log("PASS: unknown email/method/renewal are never fabricated");

    // --- Reduced motion flips during dismissal: no invisible layer --------
    const motion = await labPage(browser, {
        width: 390,
        skin: "current",
        reduced: true,
    });
    await openConfirm(motion.page, "account-delete", "account-delete-dialog");
    await motion.page.getByTestId("account-delete-cancel").click();
    await motion.page.emulateMedia({ reducedMotion: "no-preference" });
    await motion.page.waitForTimeout(500);
    assert.equal(
        await motion.page.locator('[aria-modal="true"]').count(),
        0,
        "Closed modal leaves no dialog layer",
    );
    const row = await motion.page.getByTestId("account-signout").boundingBox();
    const hit = await motion.page.evaluate(
        ([x, y]) =>
            Boolean(
                document
                    .elementFromPoint(x, y)
                    ?.closest('[data-testid="account-signout"]'),
            ),
        [row.x + row.width / 2, row.y + row.height / 2],
    );
    assert(hit, "Background row receives pointer input after dismissal");
    await openConfirm(motion.page, "account-signout", "account-signout-dialog");
    await motion.context.close();
    console.log("PASS: reduced-motion dismissal leaves no input interception");

    // --- Real web route (signed out; existing web auth flow) --------------
    for (const width of WIDTHS) {
        const context = await browser.newContext({
            viewport: { width, height: 844 },
            serviceWorkers: "block",
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(new URL("/settings", BASE_URL).toString());
        // Web Settings' Account entry has no testID.
        await page.getByText("Account", { exact: true }).click();
        await page.getByTestId("account-signed-out").waitFor({
            timeout: 60000,
        });
        await page.getByText(TEXT.helper, { exact: true }).waitFor();
        await page.screenshot({
            path: join(output, `route-signed-out-${width}.png`),
        });
        // Web keeps the setup sign-in flow (no Android chooser imitation).
        await page.getByTestId("account-signin").click();
        await page.getByTestId("signin-google").waitFor({ timeout: 60000 });
        await page.goBack();
        await page.getByTestId("account-signed-out").waitFor();
        await page.getByTestId("account-back").click();
        await page.waitForURL("**/settings");
        assert.deepEqual(errors, []);
        await context.close();
        console.log(`PASS: real Account route ${width}`);
    }
    report.apcaExceptions = summarizeApcaExceptions(report.apca);
    console.log(describeApcaExceptions(report.apcaExceptions));
} finally {
    writeEvidenceJson(join(output, "report.json"), report);
    await browser.close();
}
