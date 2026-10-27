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

// Settings (, S12). Real web routes /settings,
// /station-name and /appearance (no hosted account, backend or native
// tunnel), plus `/orb-lab?scenario=settings-states` for the Android-only
// Send Diagnostic confirm/Loading/toast against fixture results (nothing is
// uploaded). Evidence: CONDUIT_EVIDENCE_ROOT (default
// artifacts/conduit-2.6/p4c/web)/settings.
const output = ensureDir(join(packageEvidenceRoot("p4c"), "settings"));
const WIDTHS = [320, 390, 1280];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], geometry: [], states: [] };
const NAME_KEY = "conduitName";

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

const browser = await chromium.launch();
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
            await page.getByTestId("settings-version").scrollIntoViewIfNeeded();
            await page.screenshot({
                path: join(output, `settings-bottom-${tag}.png`),
            });
            await apca(
                page,
                '[data-testid="settings-legal"]',
                `legal-scrolled-${tag}`,
            );
            assert.deepEqual(errors, [], `${tag}: no page errors`);
            await context.close();
        }
    }
    console.log("PASS: Settings structure, 56/72 rows, web diagnostics, APCA");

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
            "Conduit Station",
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

    // --- Appearance page geometry/APCA (behaviour: verify-skins.mjs) ------
    for (const skin of SKINS) {
        const { context, page, errors } = await newPage(browser, {
            width: 390,
            skin,
        });
        await page.goto(new URL("/appearance", BASE_URL).toString());
        await page.getByTestId("appearance-options").waitFor({
            timeout: 120000,
        });
        for (const id of ["current", "classic-dark", "match-system"]) {
            const box = await rowBox(page, `appearance-${id}`);
            assert(Math.abs(box.height - 56) <= 1, `${skin}: ${id} 56 tall`);
        }
        await apca(
            page,
            '[data-testid="appearance-page"]',
            `appearance-${skin}`,
        );
        await page.screenshot({ path: join(output, `appearance-${skin}.png`) });
        assert.deepEqual(errors, []);
        await context.close();
    }
    console.log("PASS: Appearance page rows and APCA");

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
                sent: "Diagnostic info sent",
                queued: "Diagnostic info will be sent automatically",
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

    const small = report.apca
        .filter((entry) => entry.required === 75)
        .sort((a, b) => a.lc - b.lc)[0];
    report.summary = {
        samples: report.apca.length,
        lowestSmallText: small,
    };
    console.log(
        `Settings verified (${report.apca.length} APCA samples, lowest small-text Lc ${small.lc} “${small.text}” ${small.state}). Evidence: ${output}`,
    );
} finally {
    writeFileSync(
        join(output, "report.json"),
        JSON.stringify(report, null, 2) + "\n",
    );
    await browser.close();
}
