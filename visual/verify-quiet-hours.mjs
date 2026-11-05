import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import {
    BASE_URL,
    READY_SELECTOR,
    describeApcaExceptions,
    ensureDir,
    labUrl,
    measureTextApca,
    packageEvidenceRoot,
    summarizeApcaExceptions,
} from "./lib.mjs";

// Daily Quiet hours (Figma `1463:6853`, S8 `1469:6644`). The lab
// (`/orb-lab?scenario=quiet-hours-states`) renders the real Android
// `QuietHoursPage` against an in-memory station (the browser route redirects
// to Settings: no local station, no fake scheduling). A labelled lab panel
// stands in for Android's system time dialog, and “Lab: leave the page” for
// the back row / Android Back / tab tap. Stage, then Done: edits only stage (no release, no prompt); Done applies the
// whole draft as one patch, prompting only with connected peers; Cancel
// keeps the draft; leaving with staged changes asks “Discard changes?”.
// The subtitle under the title says what Quiet hours does. The sliders span
// the full normal ranges (Public peers 1–25, speed 1–40 MB/s with half steps
// below 5) with a “Normal: N” marker; the thumb stops at the marker with a
// “Can’t be more than your normal N” line, step dots show while the thumb
// is held, and the slider's aria value carries the clamp and the marker.
// Matrix: off / switch on (default daytime 09:00–17:00 local, staged, Done)
// / stored overnight / daytime / pick / equal (staged + error, Done
// disabled) / dismiss / slider / discard-keep-editing / prompt once at
// Done + cancel keeps draft + confirm / failure+retry / invalid, both skins
// at 320 and 390, plus a 12-hour clock; no DST note in a DST or a no-DST
// zone (the caption was removed). APCA covers every
// text element of the page and of the discard dialog (Lc ≥ 75 below 24px,
// ≥ 45 at 24+, opaque).
// Evidence: CONDUIT_EVIDENCE_ROOT (default artifacts/conduit-2.6/quiet-hours/web)/quiet-hours.
const output = ensureDir(
    join(packageEvidenceRoot("quiet-hours"), "quiet-hours"),
);
const WIDTHS = [320, 390];
/** The sliders' marker, clamp and step dots, down to a narrow phone. */
const SLIDER_WIDTHS = [280, 320, 390];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], states: [], geometry: [] };

const TEXT = {
    // Under the title, always: true to tunnel-core (only Public peers are
    // fewer, the speed applies to everyone, nobody connected is dropped).
    subtitle:
        "In the hours you pick, your station takes fewer Public peers and slows down. No one is cut off.",
    helper: "At times you choose, your station shares less: fewer peers and a lower speed. It keeps running, so people stay connected.",
    // Truthful to tunnel-core: Personal peer count unchanged, reduced speed
    // applies to Personal peers too.
    personal:
        "Personal peers keep their normal number. The lower speed applies to all peers.",
    equal: "From and To can’t be the same time.",
    // Removed caption: must never show.
    dst: /keeps these times in UTC|daylight saving/,
    failed: "The change couldn’t be confirmed. Check your station and try again.",
    invalid:
        "Those limits can’t be used together. Adjust the sliders and try again.",
    discardBody: "Your Quiet hours changes haven’t been applied.",
};

async function apca(page, label, root = '[data-testid="quiet-hours-page"]') {
    const entries = await measureTextApca(page, root);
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

async function open(
    browser,
    { skin, width = 390, timezoneId = "America/New_York", ...params },
) {
    const context = await browser.newContext({
        viewport: { width, height: 900 },
        timezoneId,
        locale: "en-US",
        serviceWorkers: "block",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(
        labUrl({
            scenario: "quiet-hours-states",
            skin,
            chrome: "0",
            ...params,
        }),
    );
    await page.waitForSelector(READY_SELECTOR, { timeout: 120000 });
    await page.getByTestId("quiet-hours-page").waitFor();
    return { context, page, errors };
}

const text = (page, value) => page.getByText(value, { exact: true });
const visible = async (page, value) => (await text(page, value).count()) > 0;
const valueOf = (page, row) =>
    page.getByTestId(`quiet-hours-${row}-value`).innerText();

async function pick(page, row, value) {
    await page.getByTestId(`quiet-hours-${row}`).click();
    await page.getByTestId("lab-time-picker").waitFor();
    await page.getByTestId("lab-time-picker-input").fill(value);
    await page.getByTestId("lab-time-picker-ok").click();
    await page.getByTestId("lab-time-picker").waitFor({ state: "detached" });
}

const done = (page) => page.getByTestId("quiet-hours-done");
const noPrompt = async (page, tag) =>
    assert.equal(
        await page.getByTestId("runtime-settings-confirm").count(),
        0,
        `${tag}: no restart prompt`,
    );

/** Done is shown and enabled, pressed; with zero peers it applies at once. */
async function applyWithoutPrompt(page, tag) {
    assert.equal(await done(page).getAttribute("aria-disabled"), null);
    await done(page).click();
    await done(page).waitFor({ state: "detached", timeout: 5000 });
    await noPrompt(page, tag);
}

async function noOverflow(page, tag, width) {
    const scrollWidth = await page.evaluate(
        () => document.documentElement.scrollWidth,
    );
    assert(scrollWidth <= width + 1, `${tag}: no horizontal overflow`);
}

async function targets(page, tag, testIDs) {
    for (const testID of testIDs) {
        const box = await page.getByTestId(testID).boundingBox();
        assert(box, `${tag}: ${testID} rendered`);
        report.geometry.push({ tag, testID, ...box });
        assert(
            box.height >= 44,
            `${tag}: ${testID} target ≥ 44 (${box.height})`,
        );
    }
}

/** Centre of a stacked slider's thumb at track position `position` (0 … 1). */
async function thumbPoint(page, slider, position) {
    const track = await page.getByTestId(`${slider}-track`).boundingBox();
    const radius = 10;
    return {
        x: track.x + radius + position * (track.width - radius * 2),
        y: track.y + track.height / 2,
        track,
    };
}

/** Computed opacity of an element (and its ancestors). */
const paintedOpacity = (page, testID) =>
    page.getByTestId(testID).evaluate((element) => {
        let opacity = 1;
        for (let node = element; node; node = node.parentElement)
            opacity *= Number(getComputedStyle(node).opacity);
        return opacity;
    });

const browser = await chromium.launch();
try {
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const tag = `${skin}-${width}`;

            // --- Off: helper verbatim, switch off, nothing else -------------
            {
                const { context, page, errors } = await open(browser, {
                    skin,
                    width,
                });
                assert.equal(
                    (
                        await page.getByTestId("quiet-hours-title").innerText()
                    ).trim(),
                    "Quiet hours",
                );
                assert.equal(
                    await page
                        .getByTestId("quiet-hours-back")
                        .getAttribute("aria-label"),
                    "Back to Home",
                );
                assert(await visible(page, TEXT.helper), `${tag}: off helper`);
                assert(await visible(page, TEXT.subtitle), `${tag}: subtitle`);
                assert.equal(
                    await page.getByRole("switch").isChecked(),
                    false,
                    `${tag}: switch off`,
                );
                for (const absent of [
                    "quiet-hours-schedule",
                    "quiet-hours-limits",
                ])
                    assert.equal(await page.getByTestId(absent).count(), 0);
                assert.equal(
                    await page.getByText(/^Days$|Every day/).count(),
                    0,
                );
                await targets(page, `off-${tag}`, ["quiet-hours-back"]);
                await noOverflow(page, `off-${tag}`, width);
                await apca(page, `off-${tag}`);
                await page.screenshot({ path: join(output, `off-${tag}.png`) });
                assert.equal(await done(page).count(), 0, `${tag}: no Done`);
                // Switch on (stages only): the default daytime window
                // 09:00–17:00 local and the truthful Personal note, shown
                // at once; nothing applied, no prompt until Done.
                await page.getByRole("switch").click();
                await page.getByTestId("quiet-hours-schedule").waitFor();
                await done(page).waitFor();
                await page.waitForTimeout(700);
                await noPrompt(page, `${tag} staged`);
                assert.equal(await page.getByRole("switch").isChecked(), true);
                assert.equal(
                    await valueOf(page, "from"),
                    "09:00",
                    `${tag}: default From`,
                );
                assert.equal(
                    await valueOf(page, "to"),
                    "17:00",
                    `${tag}: default To`,
                );
                assert(
                    await visible(page, TEXT.personal),
                    `${tag}: Personal note`,
                );
                await targets(page, `staged-${tag}`, ["quiet-hours-done"]);
                await noOverflow(page, `on-default-${tag}`, width);
                await apca(page, `on-default-${tag}`);
                await page.screenshot({
                    path: join(output, `on-default-staged-${tag}.png`),
                    fullPage: true,
                });
                // Done (running, zero peers): applies without a prompt and
                // hides; the page stays.
                await applyWithoutPrompt(page, `on-default-${tag}`);
                assert.equal(await page.getByRole("switch").isChecked(), true);
                assert.equal(await valueOf(page, "from"), "09:00");
                assert.deepEqual(errors, []);
                report.states.push({ tag, state: "off/switch-on-default" });
                await context.close();
            }

            // --- Stored overnight 22:00–07:00 local, DST zone --------------
            {
                const { context, page, errors } = await open(browser, {
                    skin,
                    width,
                    qhState: "overnight",
                });
                assert.equal(await page.getByRole("switch").isChecked(), true);
                assert.equal(await valueOf(page, "from"), "22:00");
                assert.equal(await valueOf(page, "to"), "07:00");
                for (const value of [
                    "Schedule",
                    "From",
                    "To",
                    "During quiet hours",
                    "Public peers",
                    "Speed per peer",
                    TEXT.personal,
                ])
                    assert(await visible(page, value), `${tag}: “${value}”`);
                // New York observes daylight saving; still no DST caption.
                assert.equal(
                    await page.getByText(TEXT.dst).count(),
                    0,
                    `${tag}: no DST note`,
                );
                assert.equal(
                    await page.getByTestId("quiet-hours-dst-note").count(),
                    0,
                    `${tag}: no DST note test ID`,
                );
                assert(
                    !(await visible(page, TEXT.helper)),
                    `${tag}: no helper`,
                );
                assert.equal(
                    await page.getByText(/^Days$|Every day/).count(),
                    0,
                );
                // Time rows are buttons announcing label and value.
                const from = page.getByTestId("quiet-hours-from");
                assert.equal(await from.getAttribute("role"), "button");
                assert.equal(
                    await from.getAttribute("aria-label"),
                    "From, 22:00",
                );
                await targets(page, `on-${tag}`, [
                    "quiet-hours-from",
                    "quiet-hours-to",
                ]);
                await noOverflow(page, `on-${tag}`, width);
                await apca(page, `on-${tag}`);
                await page.screenshot({
                    path: join(output, `on-overnight-${tag}.png`),
                    fullPage: true,
                });

                // Pick: staged at once (minute precision), no prompt.
                await pick(page, "from", "23:17");
                await page.waitForTimeout(700);
                await noPrompt(page, `${tag} pick`);
                assert.equal(await valueOf(page, "from"), "23:17");
                await done(page).waitFor();

                // Equal times: staged with the inline error; Done disabled.
                await pick(page, "from", "07:00");
                await text(page, TEXT.equal).waitFor();
                assert.equal(await valueOf(page, "from"), "07:00");
                assert.equal(
                    await done(page).getAttribute("aria-disabled"),
                    "true",
                    `${tag}: Done disabled while times are equal`,
                );
                await apca(page, `equal-${tag}`);
                await page.screenshot({
                    path: join(output, `equal-${tag}.png`),
                    fullPage: true,
                });
                await pick(page, "from", "23:17");
                assert(
                    !(await visible(page, TEXT.equal)),
                    `${tag}: valid pick clears the error`,
                );
                // Dismissed picker: nothing changes.
                await page.getByTestId("quiet-hours-to").click();
                await page.getByTestId("lab-time-picker-cancel").click();
                assert.equal(await valueOf(page, "to"), "07:00");

                // Slider release stages (Public peers 3 of 10).
                const peersValue = page.getByTestId("quiet-hours-peers-value");
                const before = await peersValue.innerText();
                const track = await page
                    .getByTestId("quiet-hours-peers-track")
                    .boundingBox();
                const y = track.y + track.height / 2;
                await page.mouse.move(track.x + track.width * 0.3, y);
                await page.mouse.down();
                for (let step = 1; step <= 8; step++)
                    await page.mouse.move(
                        track.x + track.width * 0.3 + step * 14,
                        y,
                    );
                await page.mouse.up();
                await page.waitForTimeout(700);
                const staged = await peersValue.innerText();
                assert.notEqual(staged, before, `${tag}: peers slider staged`);
                await noPrompt(page, `${tag} slider`);

                // Done applies pick + slider together (zero peers: no prompt).
                await applyWithoutPrompt(page, `overnight-${tag}`);
                assert.equal(await valueOf(page, "from"), "23:17");
                assert.equal(await peersValue.innerText(), staged);

                // Turn off (staged), then leave: “Discard changes?”.
                await page.getByRole("switch").click();
                await text(page, TEXT.helper).waitFor();
                await done(page).waitFor();
                const leave = page.getByTestId("lab-quiet-hours-leave");
                const dialog = page.getByTestId("quiet-hours-discard-dialog");
                await leave.click();
                await dialog.waitFor();
                await page.waitForTimeout(500);
                for (const value of [
                    "Discard changes?",
                    TEXT.discardBody,
                    "Discard",
                    "Keep editing",
                ])
                    assert(await visible(page, value), `${tag}: “${value}”`);
                await targets(page, `discard-${tag}`, [
                    "quiet-hours-discard",
                    "quiet-hours-keep-editing",
                ]);
                await apca(
                    page,
                    `discard-${tag}`,
                    '[data-testid="quiet-hours-discard-dialog"]',
                );
                await page.screenshot({
                    path: join(output, `discard-${tag}.png`),
                });
                // Keep editing: still on the page with the draft.
                await page.getByTestId("quiet-hours-keep-editing").click();
                await dialog.waitFor({ state: "detached" });
                assert.equal(await page.getByRole("switch").isChecked(), false);
                await done(page).waitFor();
                // Discard: a fresh page shows the applied schedule.
                await leave.click();
                await dialog.waitFor();
                await page.getByTestId("quiet-hours-discard").click();
                await dialog.waitFor({ state: "detached" });
                await page.getByTestId("quiet-hours-schedule").waitFor();
                assert.equal(await page.getByRole("switch").isChecked(), true);
                assert.equal(await valueOf(page, "from"), "23:17");
                assert.equal(await done(page).count(), 0);
                // Nothing staged: leaving does not ask.
                await leave.click();
                await page.waitForTimeout(400);
                assert.equal(await dialog.count(), 0, `${tag}: no dialog`);
                assert.deepEqual(errors, []);
                report.states.push({
                    tag,
                    state: "on/pick/equal/dismiss/slider/done/off/discard-keep",
                });
                await context.close();
            }

            // --- Peers connected: edits stage, Done prompts once ----------
            {
                const { context, page, errors } = await open(browser, {
                    skin,
                    width,
                    qhPeers: "3",
                });
                const confirm = page.getByTestId("runtime-settings-confirm");
                await page.getByRole("switch").click();
                await page.getByTestId("quiet-hours-schedule").waitFor();
                await pick(page, "from", "22:15");
                await page.waitForTimeout(400);
                assert.equal(
                    await confirm.count(),
                    0,
                    `${tag}: edits never prompt`,
                );
                await done(page).click();
                await confirm.waitFor();
                await page.waitForTimeout(400);
                await page.screenshot({
                    path: join(output, `prompt-${tag}.png`),
                });
                // Cancel keeps the staged draft and Done.
                await page.getByTestId("runtime-settings-cancel").click();
                await confirm.waitFor({ state: "detached" });
                assert.equal(await page.getByRole("switch").isChecked(), true);
                assert.equal(await valueOf(page, "from"), "22:15");
                await done(page).waitFor();
                // Confirm applies the whole draft; Done hides.
                await done(page).click();
                await confirm.waitFor();
                await confirm.click();
                await confirm.waitFor({ state: "detached" });
                await done(page).waitFor({ state: "detached", timeout: 5000 });
                assert.equal(await valueOf(page, "from"), "22:15");
                assert.equal(await valueOf(page, "to"), "17:00");
                assert.deepEqual(errors, []);
                report.states.push({
                    tag,
                    state: "prompt-once-cancel-confirm",
                });
                await context.close();
            }

            // --- Failure: notice + Try again ------------------------------
            {
                const { context, page, errors } = await open(browser, {
                    skin,
                    width,
                    qhFail: "1",
                });
                await page.getByRole("switch").click();
                await done(page).click();
                await text(page, TEXT.failed).waitFor({ timeout: 5000 });
                await page.getByTestId("settings-runtime-retry").waitFor();
                await apca(page, `failure-${tag}`);
                await page.screenshot({
                    path: join(output, `failure-${tag}.png`),
                });
                assert.deepEqual(errors, []);
                report.states.push({ tag, state: "failure" });
                await context.close();
            }
        }

        // --- Sliders: full range, Normal marker, clamp, step dots ---------
        for (const width of SLIDER_WIDTHS) {
            const tag = `sliders-${skin}-${width}`;
            // Lab station: normal 10 Public peers and 4 MB/s; Quiet hours
            // 3 peers and 1 MB/s.
            const { context, page, errors } = await open(browser, {
                skin,
                width,
                qhState: "daytime",
            });
            assert(await visible(page, TEXT.subtitle), `${tag}: subtitle`);
            const peers = page.getByTestId("quiet-hours-peers");
            const speed = page.getByTestId("quiet-hours-speed");
            const peersValue = page.getByTestId("quiet-hours-peers-value");
            const speedValue = page.getByTestId("quiet-hours-speed-value");
            assert.equal(await peersValue.innerText(), "Up to 3");
            assert.equal(await speedValue.innerText(), "Up to 1 MB/s");
            assert.equal(
                await page
                    .getByTestId("quiet-hours-peers-marker-label")
                    .innerText(),
                "Normal: 10",
            );
            assert.equal(
                await page
                    .getByTestId("quiet-hours-speed-marker-label")
                    .innerText(),
                "Normal: 4 MB/s",
            );
            // Screen readers: the clamp is the maximum; the normal value is
            // read with the current one.
            assert.equal(await peers.getAttribute("aria-valuemax"), "10");
            assert.equal(
                await peers.getAttribute("aria-valuetext"),
                "Up to 3, Normal: 10",
            );
            assert.equal(await speed.getAttribute("aria-valuemax"), "4");
            // Full tracks: the marker sits at 10 of 1–25 and at 4 MB/s
            // (step 7 of 44: half steps below 5 MB/s).
            for (const [slider, position] of [
                ["quiet-hours-peers", 9 / 24],
                ["quiet-hours-speed", 6 / 43],
            ]) {
                const expected = await thumbPoint(page, slider, position);
                const notch = await page
                    .getByTestId(`${slider}-marker`)
                    .boundingBox();
                assert(
                    Math.abs(notch.x + notch.width / 2 - expected.x) <= 1.5,
                    `${tag}: ${slider} marker at the normal value (${notch.x + notch.width / 2} vs ${expected.x})`,
                );
                const label = await page
                    .getByTestId(`${slider}-marker-label`)
                    .boundingBox();
                assert(
                    label.x >= expected.track.x - 1 &&
                        label.x + label.width <=
                            expected.track.x + expected.track.width + 1,
                    `${tag}: ${slider} marker label inside the track`,
                );
            }
            // Dots hidden until the thumb is held.
            assert(
                (await paintedOpacity(page, "quiet-hours-peers-dots")) < 0.01,
                `${tag}: dots hidden at rest`,
            );
            await noOverflow(page, tag, width);
            await apca(page, tag);
            await page.screenshot({
                path: join(output, `${tag}.png`),
                fullPage: true,
            });

            // Drag Public peers far past the marker: the thumb stops at
            // Normal (10) and says why; dots show while held.
            {
                const from = await thumbPoint(
                    page,
                    "quiet-hours-peers",
                    2 / 24,
                );
                await page.mouse.move(from.x, from.y);
                await page.mouse.down();
                const end = from.track.x + from.track.width - 2;
                for (let step = 1; step <= 10; step++)
                    await page.mouse.move(
                        from.x + ((end - from.x) * step) / 10,
                        from.y,
                    );
                await page
                    .getByTestId("quiet-hours-peers-ceiling-hint")
                    .waitFor();
                await page.waitForTimeout(250);
                assert.equal(await peersValue.innerText(), "Up to 10");
                assert.equal(
                    await page
                        .getByTestId("quiet-hours-peers-ceiling-hint")
                        .innerText(),
                    "Can’t be more than your normal 10.",
                );
                assert(
                    (await paintedOpacity(page, "quiet-hours-peers-dots")) >
                        0.99,
                    `${tag}: dots shown while held`,
                );
                const dots = await page
                    .getByTestId("quiet-hours-peers-dots")
                    .locator(":scope > div")
                    .count();
                assert(
                    dots > 0 && dots <= 25,
                    `${tag}: ≤ 25 peer dots (${dots})`,
                );
                const thumbAt = await thumbPoint(
                    page,
                    "quiet-hours-peers",
                    9 / 24,
                );
                const fill = await page
                    .getByTestId("quiet-hours-peers-track")
                    .evaluate((track) => {
                        // The fill ends at the thumb's centre.
                        const clip = track.querySelector(
                            ":scope > div > div:last-of-type",
                        );
                        const box = clip.getBoundingClientRect();
                        return box.right;
                    });
                assert(
                    Math.abs(fill - thumbAt.x) <= 1.5,
                    `${tag}: thumb held at the marker (${fill} vs ${thumbAt.x})`,
                );
                await apca(page, `${tag}-held`);
                await page.screenshot({
                    path: join(output, `${tag}-held-past-normal.png`),
                    fullPage: true,
                });
                await page.mouse.up();
                // Released at Normal; the line lingers, then goes.
                await page.waitForTimeout(300);
                assert.equal(await peersValue.innerText(), "Up to 10");
                assert.equal(
                    await page
                        .getByTestId("quiet-hours-peers-ceiling-hint")
                        .count(),
                    1,
                    `${tag}: hint lingers after release`,
                );
                await page
                    .getByTestId("quiet-hours-peers-ceiling-hint")
                    .waitFor({ state: "detached", timeout: 5000 });
                assert(
                    (await paintedOpacity(page, "quiet-hours-peers-dots")) <
                        0.01,
                    `${tag}: dots hidden after release`,
                );
                await done(page).waitFor();
            }

            // Speed: half steps below 5 MB/s, stopping at Normal (4 MB/s).
            {
                const from = await thumbPoint(page, "quiet-hours-speed", 0);
                const stepWidth = (from.track.width - 20) / 43;
                await page.mouse.move(from.x, from.y);
                await page.mouse.down();
                for (let step = 1; step <= 3; step++)
                    await page.mouse.move(from.x + stepWidth * step, from.y);
                await page.waitForTimeout(150);
                assert.equal(await speedValue.innerText(), "Up to 2.5 MB/s");
                const end = from.track.x + from.track.width - 2;
                for (let step = 1; step <= 6; step++)
                    await page.mouse.move(
                        from.x + ((end - from.x) * step) / 6,
                        from.y,
                    );
                await page
                    .getByTestId("quiet-hours-speed-ceiling-hint")
                    .waitFor();
                assert.equal(await speedValue.innerText(), "Up to 4 MB/s");
                assert.equal(
                    await page
                        .getByTestId("quiet-hours-speed-ceiling-hint")
                        .innerText(),
                    "Can’t be more than your normal 4 MB/s.",
                );
                await page.waitForTimeout(250);
                await page.screenshot({
                    path: join(output, `${tag}-speed-held-past-normal.png`),
                    fullPage: true,
                });
                await page.mouse.up();
            }
            assert.equal(
                await speed.getAttribute("aria-valuetext"),
                "Up to 4 MB/s, Normal: 4 MB/s",
            );
            // Done applies the clamped values (zero peers: no prompt).
            await applyWithoutPrompt(page, tag);
            assert.equal(await peersValue.innerText(), "Up to 10");
            assert.equal(await speedValue.innerText(), "Up to 4 MB/s");
            assert.deepEqual(errors, []);
            report.states.push({ tag, state: "sliders-marker-clamp-dots" });
            await context.close();
        }

        // --- Invalid draft notice -----------------------------------------
        {
            const { context, page, errors } = await open(browser, {
                skin,
                qhState: "on",
                qhInvalid: "1",
            });
            await text(page, TEXT.invalid).waitFor();
            await apca(page, `invalid-${skin}`);
            await page.screenshot({
                path: join(output, `invalid-${skin}.png`),
            });
            assert.deepEqual(errors, []);
            report.states.push({ skin, state: "invalid" });
            await context.close();
        }

        // --- Daytime range, 12-hour clock, Settings origin, no-DST zone -----
        {
            const { context, page, errors } = await open(browser, {
                skin,
                qhState: "daytime",
                qhClock: "12",
                qhFrom: "settings",
                timezoneId: "Asia/Kolkata",
            });
            assert.match(await valueOf(page, "from"), /^9:00\sAM$/);
            assert.match(await valueOf(page, "to"), /^5:00\sPM$/);
            assert.equal(
                await page
                    .getByTestId("quiet-hours-back")
                    .getAttribute("aria-label"),
                "Back to Settings",
            );
            assert.equal(
                await page.getByTestId("quiet-hours-dst-note").count(),
                0,
                "no DST note (Kolkata)",
            );
            await apca(page, `daytime-12h-${skin}`);
            await page.screenshot({
                path: join(output, `daytime-12h-${skin}.png`),
            });
            assert.deepEqual(errors, []);
            report.states.push({ skin, state: "daytime-12h-kolkata" });
            await context.close();
        }
    }

    // Web has no local station: /quiet-hours never offers a schedule.
    {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 },
            serviceWorkers: "block",
        });
        const page = await context.newPage();
        await page.goto(new URL("/quiet-hours", BASE_URL).toString());
        await page.getByTestId("settings-title").waitFor({ timeout: 120000 });
        await page.waitForURL("**/settings");
        assert.equal(await page.getByTestId("quiet-hours-page").count(), 0);
        report.states.push({ state: "web-route-redirects-to-settings" });
        await context.close();
    }

    report.apcaExceptions = summarizeApcaExceptions(report.apca);
    console.log(describeApcaExceptions(report.apcaExceptions));
    const minimum = report.apca.reduce((low, entry) =>
        entry.lc < low.lc ? entry : low,
    );
    writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log(
        `Quiet hours verified: subtitle; sliders full range with Normal marker, clamp at the marker (hint lingers), step dots while held, half MB/s steps, aria max/value text at ${SLIDER_WIDTHS.join("/")}; stage then Done — off/switch-on default 09:00–17:00 (staged, Done, no prompt)/overnight/daytime/pick/equal (Done disabled)/dismiss/slider/discard dialog (keep editing, discard)/prompt once at Done (cancel keeps draft, confirm)/failure-retry/invalid, both skins at ${WIDTHS.join("/")}, 12h clock, no DST note in any zone, time rows as buttons with label+value, web route redirects; ${report.apca.length} APCA samples, lowest Lc ${minimum.lc} (“${minimum.text}”, ${minimum.state}). Evidence: ${output}`,
    );
} finally {
    await browser.close();
}
