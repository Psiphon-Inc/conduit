import assert from "node:assert/strict";
import { createRequire } from "node:module";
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

// Personal Pairing page and Reset link (Figma `1406:21585` lane 2,
// confirm `1440:8737`, toast `1427:9583`). The lab
// (`/orb-lab?scenario=pairing-states`) renders the real PersonalPairingScreen,
// shared copy/share owner, reset confirm, ModalStore and toast with redacted
// fixture IDs and a fixture reset outcome: no native service or hosted API,
// so nothing is reset. The real web route is checked signed out.
// It also covers the pairing QR behind the shared “Reveal QR” gate on the page and
// the Home modal (lab `pairingSurface=modal`), and the reset confirm's restart
// sentence only with connected peers (`pairingPublicPeers`/`pairingPersonalPeers`).
// and the identity sync device/account pairing Choice (lab `pairingChoice=1`, fixture
// outcomes `pairingChoiceUse` / `pairingChoiceKeep`): both skins at 320/390,
// idle/pending/failure states, 409/404/429 notices and success toasts.
// Evidence: artifacts/conduit-2.6/pairing/web/pairing (CONDUIT_EVIDENCE_ROOT).
const output = ensureDir(
    join(
        process.env.CONDUIT_EVIDENCE_ROOT ??
            join(PROJECT_ROOT, "artifacts", "conduit-2.6", "pairing", "web"),
        "pairing",
    ),
);
const WIDTHS = [320, 390, 1280];
const SKINS = ["current", "classic-dark"];
const report = {
    apca: [],
    geometry: [],
    states: [],
    qr: [],
    choice: [],
    sharingFrom: [],
};
// “Sharing from” row screenshots (both skins; unnamed at 320/390 and
// en-XA 320, named and editing at 390) for design review. Under a gate
// (CONDUIT_EVIDENCE_ROOT) they stay inside this verifier's own folder.
const sharingFromOutput = ensureDir(
    process.env.CONDUIT_EVIDENCE_ROOT
        ? join(output, "sharing-from")
        : join(PROJECT_ROOT, "artifacts", "conduit-2.6", "sharing-from", "web"),
);
/** Primary button fill / label per skin: the unnamed row's chip. */
const CHIP = {
    current: { fill: "rgb(78, 54, 119)", text: "rgb(255, 255, 255)" },
    "classic-dark": { fill: "rgb(35, 73, 90)", text: "rgb(241, 248, 252)" },
};

/** The chip and its label fit: inside the row and the viewport, no clipping. */
async function assertChipFits(page, prefix, label) {
    const chip = page.getByTestId(`${prefix}-name-needed`);
    const row = await page.getByTestId(`${prefix}-sharing-from`).boundingBox();
    const box = await chip.boundingBox();
    assert(
        box.x >= row.x - 1 &&
            box.x + box.width <= row.x + row.width + 1 &&
            box.y >= row.y - 1 &&
            box.y + box.height <= row.y + row.height + 1,
        `${label}: chip inside the row`,
    );
    assert(
        box.x + box.width <= page.viewportSize().width,
        `${label}: chip inside the viewport`,
    );
    const text = await chip
        .locator("[dir=auto]")
        .last()
        .evaluate((el) => ({
            width: el.scrollWidth,
            available: el.clientWidth,
            height: el.scrollHeight,
            availableHeight: el.clientHeight,
            ellipsis: getComputedStyle(el).textOverflow,
        }));
    assert(
        text.width <= text.available + 1 &&
            text.height <= text.availableHeight + 1 &&
            text.ellipsis !== "ellipsis",
        `${label}: chip text not clipped (${JSON.stringify(text)})`,
    );
    return box;
}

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
    revealQr: "Reveal QR",
    qrLabel: "QR code of your pairing link",
};

// Identity sync Choice copy (en).
const CHOICE = {
    title: "Choose your pairing link",
    body: "This phone and your Conduit account have different pairing links. Choose one for both.",
    account: "Use your account’s link",
    accountDetail:
        "This phone switches to it. This phone’s current link stops working.",
    keep: "Keep this phone’s link",
    keepDetail:
        "Other phones on your account and your Cloud station switch to it. Your account’s old link stops working.",
    restart:
        "Your station is on, so this restarts it and disconnects anyone connected now.",
    later: "Decide later",
    laterDetail:
        "Decide later changes nothing for now. You’ll be asked again when Conduit next starts or you sign in.",
    changed: "Your account’s link changed just now. Choose again.",
    unavailable:
        "Keeping this phone’s link isn’t available right now. You can use your account’s link or decide later.",
    rateLimited:
        "Your account’s link was changed a moment ago. Try again in a minute.",
    failed: "Your choice wasn’t saved. Check your connection and try again.",
    unconfirmed:
        "This phone hasn’t switched to your account’s link yet. Try again in a moment.",
    accountToast: "This phone now uses your account’s link",
    keepToast: "Your account now uses this phone’s link",
};

// Independent encoder (transitive dependency, optional) used to prove the
// rendered code encodes exactly the copied link: the app's generator picks
// byte mode, level L and the smallest version; the mask is matched by trying
// all eight. Skipped (and recorded) if the module is not installed.
let referenceQr = null;
try {
    referenceQr = createRequire(import.meta.url)("qrcode");
} catch {
    referenceQr = null;
}

/**
 * Dark-module matrix of the revealed code `<prefix>-qr-code`, read from its
 * SVG: the background rect is `moduleCount` units wide (viewBox in module
 * units) and one path holds every run of dark modules (`M{x} {y}h{n}v1h-{n}z`).
 */
async function renderedQrMatrix(page, prefix) {
    return page.getByTestId(`${prefix}-qr-code`).evaluate((element) => {
        const svg = element.querySelector("svg");
        const count = Number(svg.querySelector("rect").getAttribute("width"));
        const d = svg.querySelector("path").getAttribute("d");
        const matrix = Array.from({ length: count }, () =>
            Array(count).fill(false),
        );
        for (const [, x, y, run] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g))
            for (let i = 0; i < Number(run); i++)
                matrix[Number(y)][Number(x) + i] = true;
        return matrix.map((row) => row.map((dark) => (dark ? 1 : 0)).join(""));
    });
}

/** Asserts the revealed code encodes `link` exactly (when the reference encoder exists). */
async function assertQrEncodes(page, prefix, link, label) {
    const rendered = await renderedQrMatrix(page, prefix);
    if (!referenceQr) {
        report.qr.push({ state: label, decoded: "skipped: no qrcode module" });
        return rendered;
    }
    let matched = false;
    for (let maskPattern = 0; maskPattern < 8 && !matched; maskPattern++) {
        const reference = referenceQr.create([{ data: link, mode: "byte" }], {
            errorCorrectionLevel: "L",
            maskPattern,
        });
        const n = reference.modules.size;
        if (n !== rendered.length) continue;
        const rows = [];
        for (let y = 0; y < n; y++) {
            let row = "";
            for (let x = 0; x < n; x++)
                row += reference.modules.get(y, x) ? "1" : "0";
            rows.push(row);
        }
        matched = rows.every((row, i) => row === rendered[i]);
    }
    assert(matched, `${label}: QR does not encode the copied link`);
    report.qr.push({
        state: label,
        modules: rendered.length,
        encodes: "copied link",
    });
    return rendered;
}

/** Hidden by default: placeholder + enabled Reveal QR, no code. */
async function assertQrHidden(page, prefix, label, { enabled = true } = {}) {
    assert.equal(
        await page.getByTestId(`${prefix}-qr-code`).count(),
        0,
        `${label}: QR hidden`,
    );
    await page.getByTestId(`${prefix}-qr`).waitFor();
    const reveal = page.getByTestId(`${prefix}-qr-reveal`);
    assert.equal(
        (await reveal.getAttribute("aria-disabled")) === "true",
        !enabled,
        `${label}: Reveal QR ${enabled ? "enabled" : "disabled"}`,
    );
    assert.equal((await reveal.innerText()).trim(), TEXT.revealQr);
}

/** Reveals the code; checks its accessible name (never the link) and box. */
async function revealQr(page, prefix, label) {
    await page.getByTestId(`${prefix}-qr-reveal`).click();
    const code = page.getByTestId(`${prefix}-qr-code`);
    await code.waitFor();
    assert.equal(await code.getAttribute("aria-label"), TEXT.qrLabel, label);
    const box = await code.boundingBox();
    assert(box.width >= 120 && box.height >= 120, `${label}: QR size`);
    assert(
        box.x >= 0 && box.x + box.width <= page.viewportSize().width,
        `${label}: QR inside the viewport width`,
    );
    return box;
}

async function labPage(
    browser,
    { width, height = 844, skin, reduced = false, params = {}, locale },
) {
    const context = await browser.newContext({
        viewport: { width, height },
        ...(locale ? { locale } : {}),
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
 * disabled primary Button paint measures below 75.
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

const browser = await launchGuardedChromium();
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

            // --- QR: hidden by default, reveal shows the copied link --------
            await assertQrHidden(page, "pairing-page", `qr-hidden-${tag}`);
            await assertTargets(page, ["pairing-page-qr-reveal"], tag);
            const qrBox = await revealQr(page, "pairing-page", `qr-${tag}`);
            await assertQrEncodes(page, "pairing-page", copied, `page-${tag}`);
            report.geometry.push({ state: `qr-revealed-${tag}`, qr: qrBox });
            await assertNoHorizontalOverflow(page, `qr-revealed-${tag}`);
            await page
                .getByTestId("pairing-page-qr-code")
                .scrollIntoViewIfNeeded();
            await page.screenshot({
                path: join(output, `qr-revealed-${tag}.png`),
            });
            // Tapping the code hides it again (Ryve gate behaviour).
            await page.getByTestId("pairing-page-qr-code").click();
            await page
                .getByTestId("pairing-page-qr-code")
                .waitFor({ state: "detached" });
            await page.getByTestId("pairing-page-qr-reveal").waitFor();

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
                await assertQrHidden(
                    pending.page,
                    "pairing-page",
                    `${state}-${tag}`,
                    { enabled: false },
                );
                await pending.page
                    .getByTestId("pairing-page-qr-reveal")
                    .click({ force: true });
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
                assert.equal(
                    await pending.page
                        .getByTestId("pairing-page-qr-code")
                        .count(),
                    0,
                    `${tag}: ${state} never reveals the QR`,
                );
                await apca(
                    pending.page,
                    '[data-testid="pairing-page"]',
                    `${state}-${tag}`,
                    {
                        inactive: [
                            "Copy",
                            "Share link",
                            "Reset link",
                            TEXT.revealQr,
                        ],
                    },
                );
                await pending.page.screenshot({
                    path: join(output, `${state}-${tag}.png`),
                });
                assert.deepEqual(pending.errors, []);
                await pending.context.close();
            }

            // --- Running, nobody connected: no restart sentence -------------
            const idle = await labPage(browser, {
                width,
                skin,
                params: { pairingRunning: "1" },
            });
            await openConfirm(idle.page);
            assert.equal(
                await dialogBody(idle.page),
                `${TEXT.confirmTitle} ${TEXT.confirmBody}`,
                `${tag}: running without peers has no restart sentence`,
            );
            await idle.page.screenshot({
                path: join(output, `confirm-running-idle-${tag}.png`),
            });
            await idle.context.close();

            // --- Running with peers: the confirm states the restart ---------
            const running = await labPage(browser, {
                width,
                skin,
                params: { pairingRunning: "1", pairingPersonalPeers: "1" },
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
            await revealQr(success.page, "pairing-page", `pre-reset-${tag}`);
            const oldMatrix = await renderedQrMatrix(
                success.page,
                "pairing-page",
            );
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
            // The reveal collapsed with the reset: the old code is gone.
            await assertQrHidden(
                success.page,
                "pairing-page",
                `post-reset-${tag}`,
            );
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
            await revealQr(success.page, "pairing-page", `new-qr-${tag}`);
            await success.page.getByTestId("pairing-page-copy").click();
            const newLink = await success.page.evaluate(() =>
                navigator.clipboard.readText(),
            );
            const newMatrix = await assertQrEncodes(
                success.page,
                "pairing-page",
                newLink,
                `new-${tag}`,
            );
            assert.notDeepEqual(newMatrix, oldMatrix, `${tag}: new QR`);
            assert.deepEqual(success.errors, []);
            await success.context.close();
            report.states.push(tag);
            console.log(`PASS: Personal Pairing lab ${tag}`);
        }
    }

    // --- Home pairing modal: QR gate, fit at 80% with pinned actions ------
    for (const [width, height] of [
        [320, 640],
        [320, 844],
        [390, 844],
        [1280, 844],
    ]) {
        for (const skin of SKINS) {
            const tag = `${width}x${height}-${skin}`;
            const lab = await labPage(browser, {
                width,
                height,
                skin,
                params: { pairingSurface: "modal" },
            });
            const { page } = lab;
            const modal = page.getByTestId("pairing-modal");
            await modal.waitFor();
            await page.waitForTimeout(450);
            await assertQrHidden(page, "pairing-modal", `modal-${tag}`);
            await assertTargets(page, ["pairing-modal-qr-reveal"], tag);
            await apca(page, '[data-testid="pairing-modal"]', `modal-${tag}`);
            await page.screenshot({
                path: join(output, `modal-qr-hidden-${tag}.png`),
            });

            await revealQr(page, "pairing-modal", `modal-${tag}`);
            await page.getByTestId("pairing-modal-copy").click();
            await page
                .getByText(TEXT.copiedToast, { exact: true })
                .first()
                .waitFor();
            const link = await page.evaluate(() =>
                navigator.clipboard.readText(),
            );
            await assertQrEncodes(page, "pairing-modal", link, `modal-${tag}`);
            // Open the language list too: the tallest content still fits.
            await page.getByTestId("pairing-modal-language").click();
            await page.getByTestId("pairing-language-vi").waitFor();
            await page.waitForTimeout(300);
            const panel = await modal.boundingBox();
            assert(
                panel.height <= height * 0.8 + 1,
                `${tag}: panel capped at 80% height (${panel.height})`,
            );
            const actions = await page
                .getByTestId("pairing-modal-actions")
                .boundingBox();
            for (const id of ["pairing-modal-copy", "pairing-modal-share"]) {
                const box = await page.getByTestId(id).boundingBox();
                assert(
                    box.y >= panel.y &&
                        box.y + box.height <= panel.y + panel.height + 0.5 &&
                        box.y + box.height <= height,
                    `${tag}: ${id} stays pinned and visible`,
                );
            }
            const code = page.getByTestId("pairing-modal-qr-code");
            await code.scrollIntoViewIfNeeded();
            await page.waitForTimeout(150);
            const codeBox = await code.boundingBox();
            assert(
                codeBox.y >= panel.y - 0.5 &&
                    codeBox.y + codeBox.height <= actions.y + 0.5,
                `${tag}: revealed QR scrolls fully into view above the actions`,
            );
            assert(
                codeBox.x >= panel.x &&
                    codeBox.x + codeBox.width <= panel.x + panel.width,
                `${tag}: QR inside the panel width`,
            );
            report.geometry.push({
                state: `modal-qr-${tag}`,
                panel,
                actions,
                qr: codeBox,
            });
            await assertNoHorizontalOverflow(page, `modal-${tag}`);
            await page.screenshot({
                path: join(output, `modal-qr-revealed-${tag}.png`),
            });
            assert.deepEqual(lab.errors, []);
            await lab.context.close();
        }
    }
    for (const skin of SKINS) {
        for (const state of ["applying", "unavailable"]) {
            const lab = await labPage(browser, {
                width: 320,
                height: 640,
                skin,
                params: { pairingSurface: "modal", pairingState: state },
            });
            await lab.page.getByTestId("pairing-modal").waitFor();
            await lab.page.waitForTimeout(450);
            await assertQrHidden(lab.page, "pairing-modal", `modal-${state}`, {
                enabled: false,
            });
            await lab.page
                .getByTestId("pairing-modal-qr-reveal")
                .click({ force: true });
            await lab.page.waitForTimeout(200);
            assert.equal(
                await lab.page.getByTestId("pairing-modal-qr-code").count(),
                0,
                `modal ${state}: never reveals the QR`,
            );
            await apca(
                lab.page,
                '[data-testid="pairing-modal"]',
                `modal-${state}-320-${skin}`,
                { inactive: ["Copy", "Share link", TEXT.revealQr] },
            );
            await lab.page.screenshot({
                path: join(output, `modal-${state}-320x640-${skin}.png`),
            });
            await lab.context.close();
        }
    }
    console.log("PASS: pairing modal QR gate and fit");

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
                params: {
                    pairingScope: scope,
                    pairingRunning: running,
                    pairingPublicPeers: "2",
                },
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
    await wrapper.page.getByTestId("pairing-page-copy").click();
    const wrapperLink = await wrapper.page.evaluate(() =>
        navigator.clipboard.readText(),
    );
    assert.match(wrapperLink, /^https:\/\/pairing\.example\.test\/pair\//);
    await revealQr(wrapper.page, "pairing-page", "wrapper");
    await assertQrEncodes(wrapper.page, "pairing-page", wrapperLink, "wrapper");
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

    // --- identity-sync device/account Choice --------------------------------------
    // State checks use a viewport tall enough that nothing scrolls (APCA
    // reads pixels, so text clipped by the panel's scroll area would be
    // measured against the wrong background); the 640-high fit is separate.
    async function choicePage(width, skin, params = {}, height = 1000) {
        const lab = await labPage(browser, {
            width,
            height,
            skin,
            params: { pairingChoice: "1", ...params },
        });
        await lab.page.getByTestId("identity-choice").waitFor();
        await lab.page.waitForTimeout(450);
        return lab;
    }
    const choiceText = async (page) =>
        (await page.getByTestId("identity-choice").innerText()).replace(
            /\s+/g,
            " ",
        );
    async function clickOutsideChoice(page) {
        const panel = await page.getByTestId("identity-choice").boundingBox();
        const viewport = page.viewportSize();
        const y = panel.y > 24 ? panel.y / 2 : viewport.height - 8;
        await page.mouse.click(Math.max(4, panel.x / 2), y);
    }
    for (const width of [320, 390]) {
        for (const skin of SKINS) {
            const tag = `choice-${width}-${skin}`;

            // Fit at 640 high: ≤80% panel, actions pinned on screen, the
            // content scrolls internally to its last line.
            const fit = await choicePage(
                width,
                skin,
                { pairingRunning: "1", pairingPublicPeers: "1" },
                640,
            );
            const fitPanel = await fit.page
                .getByTestId("identity-choice")
                .boundingBox();
            assert(fitPanel.height <= 640 * 0.8 + 1, `${tag}: ≤80% height`);
            const fitActions = await fit.page
                .getByTestId("identity-choice-actions")
                .boundingBox();
            assert(
                fitActions.y + fitActions.height <= 640,
                `${tag}: actions pinned at 640`,
            );
            await assertNoHorizontalOverflow(fit.page, `fit-${tag}`);
            await fit.page
                .getByText(CHOICE.laterDetail)
                .scrollIntoViewIfNeeded();
            const lastLine = await fit.page
                .getByText(CHOICE.laterDetail)
                .boundingBox();
            assert(
                lastLine.y + lastLine.height <= fitActions.y + 1,
                `${tag}: last line reachable above the actions`,
            );
            report.choice.push({
                state: `fit-640-${tag}`,
                panel: fitPanel,
                actions: fitActions,
            });
            await fit.page.screenshot({
                path: join(output, `${tag}-fit-640.png`),
            });
            await fit.context.close();

            // Idle: both options, restart note (running with a peer), focus later.
            const idle = await choicePage(width, skin, {
                pairingRunning: "1",
                pairingPublicPeers: "1",
            });
            const { page } = idle;
            const shown = await choiceText(page);
            for (const text of [
                CHOICE.title,
                CHOICE.body,
                CHOICE.accountDetail,
                CHOICE.keepDetail,
                CHOICE.restart,
                CHOICE.laterDetail,
                CHOICE.account,
                CHOICE.keep,
                CHOICE.later,
            ])
                assert(shown.includes(text), `${tag}: shows “${text}”`);
            assert.equal(await activeTestId(page), "identity-choice-later");
            const panel = await page
                .getByTestId("identity-choice")
                .boundingBox();
            assert(panel.width <= 400.5, `${tag}: web modal max width 400`);
            const actions = await page
                .getByTestId("identity-choice-actions")
                .boundingBox();
            assert(
                actions.y + actions.height <= page.viewportSize().height,
                `${tag}: pinned actions on screen`,
            );
            await assertTargets(
                page,
                [
                    "identity-choice-account",
                    "identity-choice-keep",
                    "identity-choice-later",
                ],
                tag,
            );
            await assertNoHorizontalOverflow(page, tag);
            await apca(page, '[data-testid="identity-choice"]', tag);
            report.choice.push({ state: `idle-${tag}`, panel, actions });
            await page.screenshot({ path: join(output, `${tag}-idle.png`) });
            // Idle scrim = Decide later.
            await clickOutsideChoice(page);
            await page
                .getByTestId("identity-choice")
                .waitFor({ state: "detached" });
            assert.deepEqual(idle.errors, [], `${tag}: page errors`);
            await idle.context.close();

            // Pending: buttons keep width, later hidden, nothing dismisses.
            const pending = await choicePage(width, skin, {
                pairingChoiceKeep: "hang",
            });
            const keepBefore = await pending.page
                .getByTestId("identity-choice-keep")
                .boundingBox();
            await pending.page.getByTestId("identity-choice-keep").click();
            await pending.page.waitForTimeout(500);
            assert.equal(
                await pending.page.getByTestId("identity-choice-later").count(),
                0,
                `${tag}: Decide later hidden while pending`,
            );
            assert.equal(
                await pending.page
                    .getByTestId("identity-choice-keep")
                    .getAttribute("aria-busy"),
                "true",
                `${tag}: keep busy`,
            );
            assert.equal(
                await disabled(pending.page, "identity-choice-account"),
                true,
                `${tag}: other option blocked while pending`,
            );
            const keepPending = await pending.page
                .getByTestId("identity-choice-keep")
                .boundingBox();
            assert(
                Math.abs(keepPending.width - keepBefore.width) < 1,
                `${tag}: loading keeps the button width`,
            );
            await clickOutsideChoice(pending.page);
            await pending.page.keyboard.press("Escape");
            await pending.page.waitForTimeout(400);
            assert.equal(
                await pending.page.getByTestId("identity-choice").count(),
                1,
                `${tag}: pending is not dismissible`,
            );
            await apca(
                pending.page,
                '[data-testid="identity-choice"]',
                `pending-${tag}`,
                { inactive: [CHOICE.account] },
            );
            await pending.page.screenshot({
                path: join(output, `${tag}-pending.png`),
            });
            await pending.context.close();

            // Failure: inline, retryable, later offered again.
            const failure = await choicePage(width, skin, {
                pairingChoiceUse: "fail",
            });
            await failure.page.getByTestId("identity-choice-account").click();
            await failure.page
                .getByTestId("identity-choice-error")
                .waitFor({ timeout: 5000 });
            assert.equal(
                (
                    await failure.page
                        .getByTestId("identity-choice-error")
                        .innerText()
                ).trim(),
                CHOICE.failed,
            );
            assert.equal(
                await disabled(failure.page, "identity-choice-account"),
                false,
                `${tag}: retryable`,
            );
            await failure.page.getByTestId("identity-choice-later").waitFor();
            await assertNoHorizontalOverflow(failure.page, `failure-${tag}`);
            await apca(
                failure.page,
                '[data-testid="identity-choice"]',
                `failure-${tag}`,
            );
            await failure.page.screenshot({
                path: join(output, `${tag}-failure.png`),
            });
            await failure.context.close();
            console.log(`PASS: identity Choice ${tag}`);
        }
    }

    // Outcomes (390, current skin): success toasts, 409 notice, 404/405, 429.
    for (const [params, expectText, label] of [
        [{}, CHOICE.accountToast, "use-succeed"],
        [
            { pairingChoiceUse: "unconfirmed" },
            CHOICE.unconfirmed,
            "use-unconfirmed",
        ],
    ]) {
        const lab = await choicePage(390, "current", params);
        await lab.page.getByTestId("identity-choice-account").click();
        await lab.page.getByText(expectText, { exact: true }).first().waitFor();
        report.choice.push({ state: label, shown: expectText });
        await lab.context.close();
    }
    {
        const kept = await choicePage(390, "current");
        await kept.page.getByTestId("identity-choice-keep").click();
        await kept.page
            .getByText(CHOICE.keepToast, { exact: true })
            .first()
            .waitFor();
        await kept.page
            .getByTestId("identity-choice")
            .waitFor({ state: "detached" });
        await kept.context.close();

        const conflict = await choicePage(390, "current", {
            pairingChoiceKeep: "conflict",
        });
        await conflict.page.getByTestId("identity-choice-keep").click();
        await conflict.page.getByTestId("identity-choice-notice").waitFor();
        assert.equal(
            (
                await conflict.page
                    .getByTestId("identity-choice-notice")
                    .innerText()
            ).trim(),
            CHOICE.changed,
        );
        await conflict.page.screenshot({
            path: join(output, "choice-390-current-conflict.png"),
        });
        await conflict.page.getByTestId("identity-choice-keep").click();
        await conflict.page
            .getByText(CHOICE.keepToast, { exact: true })
            .first()
            .waitFor();
        await conflict.context.close();

        const unsupported = await choicePage(390, "current", {
            pairingChoiceKeep: "unsupported",
        });
        await unsupported.page.getByTestId("identity-choice-keep").click();
        await unsupported.page
            .getByText(CHOICE.unavailable, { exact: true })
            .first()
            .waitFor();
        await unsupported.page.waitForTimeout(500);
        assert.equal(
            await disabled(unsupported.page, "identity-choice-keep"),
            true,
            "404/405: keep unavailable",
        );
        assert.equal(
            await disabled(unsupported.page, "identity-choice-account"),
            false,
            "404/405: account link offered",
        );
        await unsupported.page.getByTestId("identity-choice-later").waitFor();
        await apca(
            unsupported.page,
            '[data-testid="identity-choice"]',
            "choice-unsupported",
            { inactive: [CHOICE.keep] },
        );
        await unsupported.page.screenshot({
            path: join(output, "choice-390-current-unsupported.png"),
        });
        await unsupported.context.close();

        const limited = await choicePage(390, "current", {
            pairingChoiceKeep: "rate-limited",
        });
        await limited.page.getByTestId("identity-choice-keep").click();
        await limited.page.getByTestId("identity-choice-error").waitFor();
        assert.equal(
            (
                await limited.page
                    .getByTestId("identity-choice-error")
                    .innerText()
            ).trim(),
            CHOICE.rateLimited,
        );
        assert.equal(
            await disabled(limited.page, "identity-choice-keep"),
            true,
            "429: keep blocked until retry_after_seconds",
        );
        // Fixture retry_after_seconds is 5.
        await limited.page.waitForTimeout(5500);
        assert.equal(
            await disabled(limited.page, "identity-choice-keep"),
            false,
            "429: keep retryable after retry_after_seconds",
        );
        await limited.context.close();
        console.log(
            "PASS: identity Choice outcomes (409, 404/405, 429, success)",
        );
    }

    // --- “Sharing from” row --------------------
    // Modal and page share SharingFromRow: one row (44px modal / 56px page),
    // the same height named and unnamed; unnamed is a filled chip “! Name
    // your station” in the primary button colours (no pencil), named shows
    // the name and a pencil; tapping edits in place (the
    // glass Station name field), Escape cancels without closing the modal,
    // Enter saves and the row (and Copy) pick up the name.
    for (const width of [320, 360, 390]) {
        for (const skin of SKINS) {
            for (const surface of ["page", "modal"]) {
                const prefix = `pairing-${surface}`;
                const tag = `sharing-from-${surface}-${width}-${skin}`;
                const rows = {};
                for (const name of ["named", "unnamed"]) {
                    const lab = await labPage(browser, {
                        width,
                        skin,
                        params: {
                            pairingName: name,
                            ...(surface === "modal"
                                ? { pairingSurface: "modal" }
                                : {}),
                        },
                    });
                    const { page } = lab;
                    const row = page.getByTestId(`${prefix}-sharing-from`);
                    await row.waitFor();
                    if (surface === "modal") await page.waitForTimeout(450);
                    const box = await row.boundingBox();
                    assert(
                        box.height >= (surface === "page" ? 56 : 44) &&
                            box.width >= 44,
                        `${tag}-${name}: row target ${box.width}×${box.height}`,
                    );
                    // Place within its group (the page's link description
                    // above legitimately differs when unnamed).
                    const group = await page
                        .getByTestId(
                            surface === "page"
                                ? "pairing-page-details"
                                : "pairing-modal-content",
                        )
                        .boundingBox();
                    rows[name] = { ...box, y: box.y - group.y };
                    assert.equal(
                        await page.getByTestId(`${prefix}-name`).count(),
                        name === "named" ? 1 : 0,
                        `${tag}-${name}: name shown only when named`,
                    );
                    assert.equal(
                        await page.getByTestId(`${prefix}-name-needed`).count(),
                        name === "named" ? 0 : 1,
                        `${tag}-${name}: call to action only when unnamed`,
                    );
                    const label = await row.getAttribute("aria-label");
                    assert.equal(
                        label,
                        `Sharing from, ${name === "named" ? "Example Station" : "Name your station"}`,
                        `${tag}-${name}: accessible name`,
                    );
                    assert.equal(
                        await page.getByTestId(`${prefix}-name-pencil`).count(),
                        name === "named" ? 1 : 0,
                        `${tag}-${name}: pencil only when named`,
                    );
                    if (name === "unnamed") {
                        const chip = page.getByTestId(`${prefix}-name-needed`);
                        const cta = chip.getByText("Name your station", {
                            exact: true,
                        });
                        assert.equal(
                            await chip.evaluate(
                                (element) =>
                                    getComputedStyle(element).backgroundColor,
                            ),
                            CHIP[skin].fill,
                            `${tag}: chip in the primary button fill`,
                        );
                        assert.equal(
                            await cta.evaluate(
                                (element) => getComputedStyle(element).color,
                            ),
                            CHIP[skin].text,
                            `${tag}: chip label in the primary button text colour`,
                        );
                        const chipBox = await assertChipFits(page, prefix, tag);
                        // en never wraps inside the chip; from 360px the
                        // chip sits beside the label in the unchanged row.
                        assert(
                            chipBox.height <= 30,
                            `${tag}: chip text on one line (${chipBox.height})`,
                        );
                        if (width >= 360)
                            assert(
                                Math.abs(
                                    box.height - (surface === "page" ? 56 : 44),
                                ) <= 1,
                                `${tag}: row height unchanged (${box.height})`,
                            );
                        report.sharingFrom.push({
                            state: `${tag}-chip`,
                            chip: chipBox,
                        });
                        assert.equal(
                            await disabled(page, `${prefix}-copy`),
                            true,
                            `${tag}: Copy disabled while unnamed`,
                        );
                    }
                    await apca(
                        page,
                        `[data-testid="${prefix}-sharing-from"]`,
                        `${tag}-${name}`,
                    );
                    const shot = (state) =>
                        width === 390 || (state === "unnamed" && width === 320)
                            ? page.screenshot({
                                  path: join(
                                      sharingFromOutput,
                                      `${surface}-${state}-${width}-${skin}.png`,
                                  ),
                              })
                            : null;
                    await shot(name);

                    // Edit in place; Escape cancels and keeps the modal.
                    await row.click();
                    const input = page.getByTestId(`${prefix}-name-input`);
                    await input.waitFor();
                    await page.waitForTimeout(200);
                    assert.equal(
                        await activeTestId(page),
                        `${prefix}-name-input`,
                        `${tag}-${name}: field focused`,
                    );
                    assert.equal(
                        await input.getAttribute("placeholder"),
                        "Input your Conduit name",
                    );
                    await page
                        .getByText(
                            "Anyone you share personal pairing with will see this text",
                            { exact: true },
                        )
                        .first()
                        .waitFor();
                    await apca(
                        page,
                        `[data-testid="${prefix}-name-editor"]`,
                        `${tag}-${name}-editing`,
                    );
                    if (name === "named")
                        await page
                            .getByTestId(`${prefix}-name-clear`)
                            .waitFor();
                    await shot(`${name}-editing`);
                    await page.keyboard.press("Escape");
                    await row.waitFor();
                    if (surface === "modal")
                        assert.equal(
                            await page.getByTestId("pairing-modal").count(),
                            1,
                            `${tag}-${name}: Escape cancels the edit, not the modal`,
                        );
                    assert.equal(
                        await page.getByTestId(`${prefix}-name-needed`).count(),
                        name === "named" ? 0 : 1,
                        `${tag}-${name}: Escape kept the name`,
                    );

                    // A rejected Enter keeps the field focused with the
                    // reason (no blur-and-submit closing it a moment later).
                    if (name === "named") {
                        await row.click();
                        await input.waitFor();
                        await page.waitForTimeout(200);
                        await input.fill("admin");
                        await page.keyboard.press("Enter");
                        await page.waitForTimeout(600);
                        assert.equal(
                            await input.count(),
                            1,
                            `${tag}: rejected Enter keeps the field open`,
                        );
                        await page
                            .getByTestId(`${prefix}-name-error`)
                            .waitFor();
                        assert.equal(
                            await activeTestId(page),
                            `${prefix}-name-input`,
                            `${tag}: rejected Enter keeps focus`,
                        );
                        await page.keyboard.press("Escape");
                        await page
                            .getByTestId(`${prefix}-name`)
                            .getByText("Example Station", { exact: true })
                            .waitFor();
                    }
                    // Enter saves; the row and Copy pick up the new name.
                    if (name === "unnamed") {
                        await row.click();
                        await input.waitFor();
                        await page.waitForTimeout(200);
                        await input.fill("Lab Station");
                        await page.keyboard.press("Enter");
                        await page
                            .getByTestId(`${prefix}-name`)
                            .getByText("Lab Station", { exact: true })
                            .waitFor();
                        assert.equal(
                            await disabled(page, `${prefix}-copy`),
                            false,
                            `${tag}: Copy enabled once named`,
                        );
                    }
                    assert.deepEqual(lab.errors, [], `${tag}-${name}: errors`);
                    await lab.context.close();
                }
                // en-XA pseudo-locale at 320: the longer label and call to
                // action still fit (the chip wraps rather than truncates).
                if (width === 320) {
                    const xa = await labPage(browser, {
                        width,
                        skin,
                        locale: "en-XA",
                        params: {
                            pairingName: "unnamed",
                            ...(surface === "modal"
                                ? { pairingSurface: "modal" }
                                : {}),
                        },
                    });
                    await xa.page
                        .getByTestId(`${prefix}-name-needed`)
                        .waitFor();
                    if (surface === "modal") await xa.page.waitForTimeout(450);
                    assert.notEqual(
                        (
                            await xa.page
                                .getByTestId(`${prefix}-name-needed`)
                                .innerText()
                        ).trim(),
                        "Name your station",
                        `${tag}: en-XA strings loaded`,
                    );
                    const xaChip = await assertChipFits(
                        xa.page,
                        prefix,
                        `${tag}-en-xa`,
                    );
                    report.sharingFrom.push({
                        state: `${tag}-en-xa-chip`,
                        chip: xaChip,
                    });
                    await apca(
                        xa.page,
                        `[data-testid="${prefix}-sharing-from"]`,
                        `${tag}-en-xa`,
                    );
                    await xa.page.screenshot({
                        path: join(
                            sharingFromOutput,
                            `${surface}-unnamed-320-en-xa-${skin}.png`,
                        ),
                    });
                    assert.deepEqual(xa.errors, [], `${tag}-en-xa: errors`);
                    await xa.context.close();
                }
                // Named and unnamed rows have the same height and place
                // (below 360px the unnamed chip moves under the label).
                if (width >= 360)
                    assert(
                        Math.abs(rows.named.y - rows.unnamed.y) <= 1 &&
                            Math.abs(rows.named.height - rows.unnamed.height) <=
                                1 &&
                            Math.abs(rows.named.width - rows.unnamed.width) <=
                                1,
                        `${tag}: same row shape named/unnamed (${JSON.stringify(rows)})`,
                    );
                report.sharingFrom.push({ state: tag, rows });
            }
            console.log(`PASS: Sharing from row ${width}-${skin}`);
        }
    }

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
    report.apcaExceptions = summarizeApcaExceptions(report.apca);
    console.log(describeApcaExceptions(report.apcaExceptions));
} finally {
    writeEvidenceJson(join(output, "report.json"), report);
    await browser.close();
}
