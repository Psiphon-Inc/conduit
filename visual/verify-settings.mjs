import assert from "node:assert/strict";
import { join } from "node:path";

import { writeEvidenceJson } from "./evidence-text-redaction.mjs";
import {
    BASE_URL,
    READY_SELECTOR,
    describeApcaExceptions,
    ensureDir,
    labUrl,
    measureTextApca,
    packageEvidenceRoot,
    summarizeApca,
    summarizeApcaExceptions,
} from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

// Settings (S12). Real web routes /settings,
// /station-name and /appearance (no hosted account, backend or native
// tunnel), plus `/orb-lab?scenario=settings-states` for native Support's
// Welcome screens and Home tour rows, the Android-only
// Send Diagnostic confirm/Loading/toast against fixture results (nothing is
// uploaded) and This Device rendering Home's shared Station settings
// plus the Quiet hours page against a fixture station (full matrix in
// verify-quiet-hours.mjs). Evidence:
// CONDUIT_EVIDENCE_ROOT (default artifacts/conduit-2.6/settings/web)/settings.
const output = ensureDir(join(packageEvidenceRoot("settings"), "settings"));
// 1440 proves the 600 clamp at the widest acceptance width.
const WIDTHS = [320, 390, 1280, 1440];
const SKINS = ["current", "classic-dark"];
// `apcaMin`: lowest Lc per measured state (labels carry skin and width).
const report = { apca: [], apcaMin: [], geometry: [], states: [] };
const NAME_KEY = "conduitName";

async function apca(page, rootSelector, label) {
    const entries = await measureTextApca(page, rootSelector, {
        occluders: ['[data-testid="floating-bottom-nav"]'],
    });
    assert(entries.length > 0, `${label}: no text measured`);
    report.apcaMin.push({ state: label, ...summarizeApca(entries) });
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
    return entries;
}

async function newPage(browser, { width, skin, height = 844 }) {
    const context = await browser.newContext({
        viewport: { width, height },
        serviceWorkers: "block",
    });
    await context.addInitScript((value) => {
        if (!sessionStorage.getItem("p4c-seeded")) {
            localStorage.setItem("appSkin", value);
            sessionStorage.setItem("p4c-seeded", "1");
        }
    }, skin);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    return { context, page, errors };
}

async function openSettings(page) {
    await page.goto(new URL("/settings", BASE_URL).toString());
    await page.getByTestId("settings-title").waitFor({ timeout: 120000 });
}

// Tab switches can retain an earlier Settings entry beneath the current one.
const vis = (page, testID) =>
    page.locator(`[data-testid="${testID}"]:visible`).first();

const storedName = (page) =>
    page.evaluate((key) => localStorage.getItem(key), NAME_KEY);

async function rowBox(page, testID) {
    const box = await page.getByTestId(testID).boundingBox();
    assert(box, `${testID} rendered`);
    return box;
}

const browser = await launchGuardedChromium();
try {
    // --- Structure, geometry and APCA on the real route -------------------
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const tag = `${skin}-${width}`;
            const { context, page, errors } = await newPage(browser, {
                width,
                skin,
            });
            await openSettings(page);
            const headings = await page.getByRole("heading").allTextContents();
            assert.deepEqual(
                headings.map((text) => text.trim()),
                ["Settings", "General", "Network", "Support", "Legal"],
                `${tag}: groups in order`,
            );
            for (const [testID, height] of [
                ["settings-station-name", 56],
                ["settings-conduit-cloud", 56],
                ["settings-account", 56],
                ["skin-picker", 56],
                ["settings-rewards", 72],
                ["settings-more-info", 56],
                ["settings-diagnostic-unavailable", 72],
                ["settings-privacy", 56],
                ["settings-terms", 56],
            ]) {
                const box = await rowBox(page, testID);
                report.geometry.push({ tag, testID, ...box });
                // Rows grow rather than clip when text wraps at 320.
                if (width >= 390)
                    assert(
                        Math.abs(box.height - height) <= 1,
                        `${tag}: ${testID} is ${height} tall (got ${box.height})`,
                    );
                else
                    assert(
                        box.height >= height - 1,
                        `${tag}: ${testID} at least ${height} tall (got ${box.height})`,
                    );
                assert(box.height >= 44, `${tag}: ${testID} target ≥ 44`);
            }
            // General: Station name, Conduit Cloud, Account, in that order.
            const generalOrder = await page.evaluate(() =>
                [
                    "settings-station-name",
                    "settings-conduit-cloud",
                    "settings-account",
                ].map(
                    (id) =>
                        document
                            .querySelector(`[data-testid="${id}"]`)
                            .getBoundingClientRect().top,
                ),
            );
            assert(
                generalOrder[0] < generalOrder[1] &&
                    generalOrder[1] < generalOrder[2],
                `${tag}: Conduit Cloud sits between Station name and Account`,
            );
            await page
                .getByTestId("settings-conduit-cloud")
                .getByText("Conduit Cloud", { exact: true })
                .waitFor();
            // More Info on web stays a link to Learn more (the onboarding
            // replay and the Home tour are native only; verify-onboarding
            // clicks it).
            assert.equal(
                await page
                    .getByTestId("settings-more-info")
                    .getAttribute("role"),
                "link",
                `${tag}: More Info is a link`,
            );
            // Sound effects keeps its switch; Personal Pairing needs a Cloud
            // entitlement on web, so it is absent signed out.
            await page.getByTestId("settings-sound-toggle").waitFor();
            assert.equal(
                await page.getByTestId("settings-personal-pairing").count(),
                0,
                `${tag}: no Personal Pairing row without entitlement`,
            );
            // Rows are content-clamped to 600 with 16px margins.
            const general = await rowBox(page, "settings-general");
            assert(
                general.width <= 600 - 32 + 1,
                `${tag}: 600 clamp (${general.width})`,
            );
            // Web diagnostics are unavailable: a static explanation, no
            // action, no chevron, never a simulated upload.
            const diagnostics = page.getByTestId(
                "settings-diagnostic-unavailable",
            );
            assert.equal(await diagnostics.getAttribute("role"), null);
            assert.equal(
                await diagnostics.locator("svg").count(),
                1,
                `${tag}: diagnostics row has its icon but no chevron`,
            );
            await diagnostics
                .getByText("Available in the Conduit Android app", {
                    exact: true,
                })
                .waitFor();
            await diagnostics.click();
            await page.waitForTimeout(300);
            assert.equal(await page.getByRole("dialog").count(), 0);
            // Appearance row value follows the stored preference.
            await page
                .getByTestId("skin-picker")
                .getByText(
                    skin === "current" ? "Classic Light" : "Classic Dark",
                    { exact: true },
                )
                .waitFor();
            await apca(page, '[data-testid="settings-header"]', `title-${tag}`);
            for (const group of [
                "settings-general",
                "settings-network",
                "settings-support",
                "settings-legal",
            ])
                await apca(page, `[data-testid="${group}"]`, `${group}-${tag}`);
            await page.screenshot({
                path: join(output, `settings-${tag}.png`),
            });
            // Scroll the Settings scroll owner to its end so the Legal rows
            // sit clear of the nav (nav-occluded text is skipped).
            await page.getByTestId("settings-version").evaluate((element) => {
                for (let node = element; node; node = node.parentElement) {
                    const { overflowY } = getComputedStyle(node);
                    if (
                        ["auto", "scroll"].includes(overflowY) &&
                        node.scrollHeight > node.clientHeight
                    ) {
                        node.scrollTop = node.scrollHeight;
                        return;
                    }
                }
            });
            await page.waitForTimeout(150);
            await page.screenshot({
                path: join(output, `settings-bottom-${tag}.png`),
            });
            const legal = await apca(
                page,
                '[data-testid="settings-legal"]',
                `legal-scrolled-${tag}`,
            );
            for (const text of ["Privacy Policy", "Terms of Use"])
                assert(
                    legal.some((entry) => entry.text === text),
                    `${tag}: “${text}” measured at the end of Settings`,
                );
            assert.deepEqual(errors, [], `${tag}: no page errors`);
            await context.close();
        }
    }
    console.log("PASS: Settings structure, 56/72 rows, web diagnostics, APCA");

    // --- Conduit Cloud row: signed out it opens Cloud setup; × returns ----
    // (an active plan opens the Dashboard's Cloud view: unit-tested, it
    // needs an account).
    {
        const { context, page, errors } = await newPage(browser, {
            width: 390,
            skin: "current",
        });
        await openSettings(page);
        await vis(page, "settings-conduit-cloud").click();
        await page.waitForURL("**/hosted-setup");
        await page.getByTestId("hosted-setup-ready").waitFor();
        await page.getByTestId("signin-google").waitFor();
        await page.getByRole("button", { name: "Close", exact: true }).click();
        await page.waitForURL("**/settings");
        await vis(page, "settings-conduit-cloud").waitFor();
        assert.deepEqual(errors, [], "Conduit Cloud row: no page errors");
        report.states.push({ conduitCloud: "signed out → setup → Settings" });
        await context.close();
    }
    console.log("PASS: Conduit Cloud row opens Cloud setup signed out");

    // --- Station name: save on leave, never per keystroke -----------------
    for (const skin of SKINS) {
        const { context, page, errors } = await newPage(browser, {
            width: 390,
            skin,
        });
        await openSettings(page);
        await vis(page, "settings-station-name")
            .getByText("Conduit Station", { exact: true })
            .waitFor();
        await vis(page, "settings-station-name").click();
        await page.waitForURL("**/station-name");
        const input = vis(page, "station-name-input");
        await input.waitFor();
        await page.waitForFunction(
            () =>
                document.activeElement?.getAttribute("data-testid") ===
                "station-name-input",
        );
        await page
            .getByText("Saved when you leave this page.", { exact: true })
            .waitFor();
        await vis(page, "station-name-back").waitFor();
        assert.equal(
            await vis(page, "station-name-back").getAttribute("aria-label"),
            "Back to Settings",
        );
        await apca(page, '[data-testid="station-name-page"]', `name-${skin}`);
        await input.pressSequentially("  Roof   top ", { delay: 20 });
        assert.equal(await storedName(page), null, "no save per keystroke");
        await page.screenshot({
            path: join(output, `station-name-editing-${skin}.png`),
        });
        // Backgrounding (tab hidden) is not leaving.
        await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", {
                configurable: true,
                get: () => "hidden",
            });
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.waitForTimeout(200);
        assert.equal(
            await storedName(page),
            null,
            "backgrounding is not leave",
        );
        await page.evaluate(() => {
            delete document.visibilityState;
            document.dispatchEvent(new Event("visibilitychange"));
        });
        // Back row leaves: one normalized save, row shows the new name.
        await vis(page, "station-name-back").click();
        await page.waitForURL("**/settings");
        await page.waitForFunction(
            (key) => localStorage.getItem(key) === "Roof top",
            NAME_KEY,
        );
        await vis(page, "settings-station-name")
            .getByText("Roof top", { exact: true })
            .waitFor();

        // Escape leaves (web) and saves non-ASCII names.
        await vis(page, "settings-station-name").click();
        await input.waitFor();
        await page.waitForFunction(
            () =>
                document.activeElement?.getAttribute("data-testid") ===
                "station-name-input",
        );
        await input.fill("屋上のラジオ");
        await page.keyboard.press("Escape");
        await page.waitForURL("**/settings");
        await page.waitForFunction(
            (key) => localStorage.getItem(key) === "屋上のラジオ",
            NAME_KEY,
        );

        // Browser Back leaves.
        await vis(page, "settings-station-name").click();
        await input.waitFor();
        await input.fill("Balcony");
        await page.goBack();
        await page.waitForURL("**/settings");
        await page.waitForFunction(
            (key) => localStorage.getItem(key) === "Balcony",
            NAME_KEY,
        );

        // Leaving through another tab saves.
        await vis(page, "settings-station-name").click();
        await input.waitFor();
        await input.fill("Garden");
        await vis(page, "nav-home").click();
        await page.waitForFunction(
            (key) => localStorage.getItem(key) === "Garden",
            NAME_KEY,
        );
        await vis(page, "nav-settings").click();
        await page.waitForURL("**/settings");

        // Max 32 characters.
        await vis(page, "settings-station-name").click();
        await input.waitFor();
        await input.fill("");
        await input.pressSequentially("x".repeat(40));
        assert.equal((await input.inputValue()).length, 32, "max 32");

        // Invalid names explain and keep the current name.
        await input.fill("ab");
        await vis(page, "station-name-error").waitFor();
        await page.screenshot({
            path: join(output, `station-name-invalid-${skin}.png`),
        });
        await vis(page, "station-name-back").click();
        await page.waitForURL("**/settings");
        await page.waitForTimeout(300);
        assert.equal(await storedName(page), "Garden", "invalid not saved");

        // Clear × empties to the fallback, saved on leave.
        await vis(page, "settings-station-name").click();
        await input.waitFor();
        await vis(page, "station-name-clear").click();
        assert.equal(await input.inputValue(), "");
        assert.equal(
            await input.getAttribute("placeholder"),
            "Input your Conduit name",
        );
        await vis(page, "station-name-empty-hint").waitFor();
        await page.screenshot({
            path: join(output, `station-name-empty-${skin}.png`),
        });
        await vis(page, "station-name-back").click();
        await page.waitForURL("**/settings");
        await page.waitForFunction(
            (key) => localStorage.getItem(key) === "",
            NAME_KEY,
        );
        await vis(page, "settings-station-name")
            .getByText("Conduit Station", { exact: true })
            .waitFor();

        // Closing/reloading the browser page (pagehide) saves.
        await vis(page, "settings-station-name").click();
        await input.waitFor();
        await input.fill("Attic");
        await page.reload();
        await page.waitForFunction(
            (key) => localStorage.getItem(key) === "Attic",
            NAME_KEY,
        );
        report.states.push({ skin, stationName: "save-on-leave verified" });
        assert.deepEqual(errors, [], `station name ${skin}: no page errors`);
        await context.close();
    }
    console.log(
        "PASS: Station name focus, back/Escape/browser back/tab leave/pagehide save, no keystroke or background save, max 32, invalid kept, clear → fallback",
    );

    // --- Appearance and Station name geometry/APCA at every width ---------
    // (behaviour: verify-skins.mjs and the Station name block above).
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const tag = `${skin}-${width}`;
            const { context, page, errors } = await newPage(browser, {
                width,
                skin,
            });
            await page.goto(new URL("/appearance", BASE_URL).toString());
            await page.getByTestId("appearance-options").waitFor({
                timeout: 120000,
            });
            for (const id of ["current", "classic-dark", "match-system"]) {
                const box = await rowBox(page, `appearance-${id}`);
                assert(Math.abs(box.height - 56) <= 1, `${tag}: ${id} 56 tall`);
            }
            await apca(
                page,
                '[data-testid="appearance-page"]',
                `appearance-${tag}`,
            );
            await page.screenshot({
                path: join(output, `appearance-${tag}.png`),
            });
            await page.goto(new URL("/station-name", BASE_URL).toString());
            await page.getByTestId("station-name-input").waitFor({
                timeout: 120000,
            });
            await apca(
                page,
                '[data-testid="station-name-page"]',
                `station-name-${tag}`,
            );
            await page.screenshot({
                path: join(output, `station-name-${tag}.png`),
            });
            assert.deepEqual(errors, []);
            await context.close();
        }
    }
    console.log("PASS: Appearance page rows and APCA; Station name APCA");

    // --- S12 diagnostics (lab: Android composition, fixture results) ------
    for (const skin of SKINS) {
        for (const outcome of ["sent", "queued", "failed"]) {
            const page = await browser.newPage({
                viewport: { width: 390, height: 844 },
            });
            const errors = [];
            page.on("pageerror", (error) => errors.push(error.message));
            await page.goto(
                labUrl({
                    scenario: "settings-states",
                    skin,
                    chrome: "0",
                    diagnostics: outcome,
                }),
            );
            await page.waitForSelector(READY_SELECTOR);
            // Native Support: Welcome screens and Home tour, 56px rows with
            // icon and chevron, above Send Diagnostic.
            const support = [];
            for (const [testID, label] of [
                ["settings-welcome-screens", "Welcome screens"],
                ["settings-home-tour", "Home tour"],
                ["settings-diagnostic", "Send Diagnostic"],
            ]) {
                const supportRow = page.getByTestId(testID);
                const box = await supportRow.boundingBox();
                assert(box, `lab-${skin}: ${testID} rendered`);
                assert.equal(
                    (await supportRow.textContent())?.trim(),
                    label,
                    `lab-${skin}: ${testID} label`,
                );
                if (testID !== "settings-diagnostic") {
                    assert(
                        Math.abs(box.height - 56) <= 1,
                        `lab-${skin}: ${testID} is 56 tall (got ${box.height})`,
                    );
                    assert.equal(
                        await supportRow.locator("svg").count(),
                        2,
                        `lab-${skin}: ${testID} has its icon and a chevron`,
                    );
                }
                support.push(box.y);
            }
            assert(
                support[0] < support[1] && support[1] < support[2],
                `lab-${skin}: Welcome screens, Home tour, Send Diagnostic in order`,
            );
            const row = page.getByTestId("settings-diagnostic");
            assert.equal(
                await row.locator("svg").count(),
                1,
                "Send Diagnostic is an action: icon, no chevron",
            );
            await apca(page, '[data-testid="settings-lab"]', `lab-${skin}`);
            await row.click();
            const dialog = page.getByTestId("diagnostics-dialog");
            await dialog.waitFor();
            await page.waitForTimeout(450);
            await page
                .getByText("Send diagnostic info?", { exact: true })
                .waitFor();
            await page.waitForFunction(
                () =>
                    document.activeElement?.getAttribute("data-testid") ===
                    "diagnostics-cancel",
            );
            // Scrim does nothing on a confirm.
            await page.mouse.click(8, 8);
            await page.waitForTimeout(300);
            assert(await dialog.isVisible(), "scrim does not dismiss");
            await apca(
                page,
                '[data-testid="diagnostics-dialog-content"]',
                `confirm-${skin}`,
            );
            if (outcome === "sent") {
                await page.screenshot({
                    path: join(output, `diagnostics-confirm-${skin}.png`),
                });
                // Cancel closes without sending.
                await page.getByTestId("diagnostics-cancel").click();
                await dialog.waitFor({ state: "detached" });
                assert.equal(
                    await page.getByTestId("toast-message").count(),
                    0,
                );
                await row.click();
                await dialog.waitFor();
                await page.waitForTimeout(450);
            }
            await page.getByTestId("diagnostics-send").click();
            await page.waitForTimeout(200);
            assert.equal(
                await page.getByTestId("diagnostics-cancel").count(),
                0,
                "Cancel hidden while sending",
            );
            assert.equal(
                await page
                    .getByTestId("diagnostics-send")
                    .getAttribute("aria-busy"),
                "true",
            );
            // Pending is nondismissible: Escape does nothing.
            await page.keyboard.press("Escape");
            await page.waitForTimeout(200);
            assert(await dialog.isVisible(), "Escape ignored while sending");
            if (outcome === "sent")
                await page.screenshot({
                    path: join(output, `diagnostics-loading-${skin}.png`),
                });
            await dialog.waitFor({ state: "detached", timeout: 10000 });
            const message = page.getByTestId("toast-message");
            await message.waitFor();
            const expected = {
                sent: "Diagnostic is being sent, thanks for helping us improve!",
                queued: "Diagnostic is being sent, thanks for helping us improve!",
                failed: "Couldn’t send diagnostic info",
            }[outcome];
            await message.getByText(expected, { exact: true }).waitFor();
            // Failures use the error tone (alert glyph, role=alert), never ✓.
            const failure = outcome === "failed";
            assert.equal(
                await message.getByTestId("toast-error-glyph").count(),
                failure ? 1 : 0,
            );
            assert.equal(
                await message.getByTestId("toast-success-glyph").count(),
                failure ? 0 : 1,
            );
            assert.equal(
                await message.getAttribute("role"),
                failure ? "alert" : null,
            );
            await page.waitForTimeout(250);
            await apca(
                page,
                '[data-testid="toast-message"]',
                `toast-${outcome}-${skin}`,
            );
            await page.screenshot({
                path: join(output, `diagnostics-${outcome}-${skin}.png`),
            });
            if (outcome === "failed") {
                await page.getByRole("button", { name: "Try again" }).click();
                await dialog.waitFor();
                // Retry reopens already sending.
                await page.waitForTimeout(200);
                assert.equal(
                    await page
                        .getByTestId("diagnostics-send")
                        .getAttribute("aria-busy"),
                    "true",
                );
                await dialog.waitFor({ state: "detached", timeout: 10000 });
            }
            report.states.push({ skin, diagnostics: outcome });
            assert.deepEqual(errors, []);
            await page.close();
        }
    }
    console.log(
        "PASS: S12 confirm (Cancel focus, scrim/Escape safe), Loading until result, sent/queued/failed toasts, Try again",
    );

    // --- This Device = Home's Station settings; Quiet hours page ------------
    // Settings › This Device renders the shared `StationSettings`
    // component (same test IDs as Home), auto-applies on release with the
    // restart prompt only when peers are connected, and its Quiet hours row
    // opens the Quiet hours page (lab stands in for the native route push).
    const stationLab = async (skin, params) => {
        const page = await browser.newPage({
            viewport: { width: 390, height: 1100 },
        });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(
            labUrl({
                scenario: "settings-states",
                skin,
                chrome: "0",
                ...params,
            }),
        );
        await page.waitForSelector(READY_SELECTOR);
        return { page, errors };
    };
    const dragPublic = async (page, steps = 8) => {
        const track = await page
            .getByTestId("home-public-peers-track")
            .boundingBox();
        const y = track.y + track.height / 2;
        const startX = track.x + track.width * 0.4;
        await page.mouse.move(startX, y);
        await page.mouse.down();
        for (let step = 1; step <= steps; step++)
            await page.mouse.move(startX + step * 12, y);
        await page.mouse.up();
    };
    const noReducedUsageLabel = async (page, label) =>
        assert.equal(
            await page.getByText(/Reduced Usage Window/i).count(),
            0,
            `${label}: no “Reduced Usage Window” label`,
        );
    for (const skin of SKINS) {
        // Running, zero connected peers: release applies with no prompt.
        const quiet = await stationLab(skin, {
            settingsStation: "on",
            settingsPeers: "0",
        });
        const section = quiet.page.getByTestId("settings-local-station");
        await section.getByTestId("home-station-settings-toggle").click();
        await section.getByTestId("home-station-settings").waitFor();
        await quiet.page.waitForTimeout(400);
        for (const testID of [
            "home-public-peers-value",
            "home-personal-peers-value",
            "home-speed-per-peer-value",
            "home-bandwidth-helper",
            "home-quiet-hours",
        ])
            await section.getByTestId(testID).waitFor();
        await section
            .getByText("Together, they can’t go over 30 peers.", {
                exact: true,
            })
            .waitFor();
        assert.equal(
            await quiet.page.getByTestId("settings-save").count(),
            0,
            "no Save button",
        );
        assert.equal(
            await section.getByTestId("home-quiet-hours-value").innerText(),
            "Off",
        );
        await noReducedUsageLabel(quiet.page, `this-device-${skin}`);
        await apca(
            quiet.page,
            '[data-testid="settings-local-station"]',
            `this-device-${skin}`,
        );
        await quiet.page.screenshot({
            path: join(output, `this-device-station-settings-${skin}.png`),
        });
        const value = section.getByTestId("home-public-peers-value");
        const before = await value.innerText();
        await dragPublic(quiet.page);
        await quiet.page.waitForTimeout(700);
        assert.equal(
            await quiet.page.getByTestId("runtime-settings-confirm").count(),
            0,
            "zero peers: no restart prompt",
        );
        const applied = await value.innerText();
        assert.notEqual(applied, before, "zero peers: release applied");
        report.states.push({ skin, thisDevice: "zero-peers", before, applied });
        assert.deepEqual(quiet.errors, []);
        await quiet.page.close();

        // Running with connected peers: release asks; Cancel restores.
        const busy = await stationLab(skin, {
            settingsStation: "on",
            settingsPeers: "3",
        });
        const busySection = busy.page.getByTestId("settings-local-station");
        await busySection.getByTestId("home-station-settings-toggle").click();
        await busySection.getByTestId("home-station-settings").waitFor();
        await busy.page.waitForTimeout(400);
        const busyValue = busySection.getByTestId("home-public-peers-value");
        const busyBefore = await busyValue.innerText();
        await dragPublic(busy.page);
        const confirm = busy.page.getByTestId("runtime-settings-confirm");
        await confirm.waitFor();
        await busy.page.waitForTimeout(400);
        await busy.page.screenshot({
            path: join(output, `this-device-restart-prompt-${skin}.png`),
        });
        await busy.page.getByTestId("runtime-settings-cancel").click();
        await confirm.waitFor({ state: "detached" });
        assert.equal(
            await busyValue.innerText(),
            busyBefore,
            "Cancel restores",
        );
        report.states.push({ skin, thisDevice: "peers-prompt-cancel" });

        // The Quiet hours row opens the Quiet hours page.
        await busySection.getByTestId("home-quiet-hours").click();
        await busy.page.getByTestId("quiet-hours-page").waitFor();
        assert.equal(
            (
                await busy.page.getByTestId("quiet-hours-title").innerText()
            ).trim(),
            "Quiet hours",
        );
        assert.equal(
            await busy.page
                .getByTestId("quiet-hours-back")
                .getAttribute("aria-label"),
            "Back to Settings",
        );
        await noReducedUsageLabel(busy.page, `quiet-hours-${skin}`);
        // With peers connected, turning Quiet hours on only stages; Done
        // asks first, and Cancel keeps the staged draft (stage-then-Done,
        // full matrix in verify-quiet-hours.mjs).
        const quietSwitch = busy.page
            .getByTestId("quiet-hours-page")
            .getByRole("switch");
        const quietDone = busy.page.getByTestId("quiet-hours-done");
        await quietSwitch.click();
        await busy.page.getByTestId("quiet-hours-schedule").waitFor();
        assert.equal(await confirm.count(), 0, "staging does not prompt");
        await quietDone.click();
        await confirm.waitFor();
        await busy.page.getByTestId("runtime-settings-cancel").click();
        await confirm.waitFor({ state: "detached" });
        assert.equal(
            await quietSwitch.isChecked(),
            true,
            "Cancel keeps the draft",
        );
        await quietDone.waitFor();
        await busy.page.screenshot({
            path: join(output, `quiet-hours-page-${skin}.png`),
        });
        assert.deepEqual(busy.errors, []);
        await busy.page.close();

        // Zero peers on the Quiet hours page: the switch stages on and off
        // again; no prompt either way. The whole page is APCA-checked (the
        // interim page sampled only its header).
        const page = await stationLab(skin, {
            settingsStation: "on",
            settingsPeers: "0",
            settingsPage: "quiet-hours",
        });
        await page.page.getByTestId("quiet-hours-page").waitFor();
        const pageSwitch = page.page
            .getByTestId("quiet-hours-page")
            .getByRole("switch");
        await pageSwitch.click();
        await page.page.getByTestId("quiet-hours-schedule").waitFor();
        await page.page.waitForTimeout(700);
        assert.equal(
            await page.page.getByText(/Configure lower usage limits/i).count(),
            0,
            "no legacy editor description",
        );
        assert.equal(
            await page.page.getByText(/Reduced usage/i).count(),
            0,
            "no Reduced usage wording",
        );
        assert.equal(
            await page.page.getByTestId("runtime-settings-confirm").count(),
            0,
            "Quiet hours zero peers: no prompt",
        );
        await page.page.screenshot({
            path: join(output, `quiet-hours-on-${skin}.png`),
        });
        await apca(
            page.page,
            '[data-testid="quiet-hours-page"]',
            `quiet-hours-page-${skin}`,
        );
        await pageSwitch.click();
        await page.page.getByTestId("quiet-hours-off-helper").waitFor();
        assert.deepEqual(page.errors, []);
        await page.page.close();
        report.states.push({ skin, quietHours: "page-on-off" });
    }
    // Web has no local station: a direct /quiet-hours visit lands on Settings.
    {
        const { context, page, errors } = await newPage(browser, {
            width: 390,
            skin: "current",
        });
        await page.goto(new URL("/quiet-hours", BASE_URL).toString());
        await page.getByTestId("settings-title").waitFor({ timeout: 120000 });
        await page.waitForURL("**/settings");
        assert.equal(
            await page.getByTestId("settings-local-station").count(),
            0,
        );
        assert.deepEqual(errors, []);
        await context.close();
    }
    console.log(
        "PASS: Settings › This Device is Home's Station settings (auto-apply, prompt only with peers); Quiet hours row → Quiet hours page",
    );

    report.apcaExceptions = summarizeApcaExceptions(report.apca);
    console.log(describeApcaExceptions(report.apcaExceptions));
    const small = report.apca
        .filter((entry) => entry.normalRequired === 75)
        .sort((a, b) => a.lc - b.lc)[0];
    report.summary = {
        samples: report.apca.length,
        lowestSmallText: small,
    };
    console.log(
        `Settings verified (${report.apca.length} APCA samples, lowest small-text Lc ${small.lc} “${small.text}” ${small.state}). Evidence: ${output}`,
    );
} finally {
    writeEvidenceJson(join(output, "report.json"), report);
    await browser.close();
}
