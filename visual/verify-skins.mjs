import assert from "node:assert/strict";
import { join } from "node:path";

import {
    BASE_URL,
    READY_SELECTOR,
    ensureDir,
    labUrl,
    packageEvidenceRoot,
} from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

// Run against an exported web build with EXPO_PUBLIC_VISUAL_LAB=1, or Metro.
// No hosted account, backend, native tunnel, or saved browser profile is needed.
// Settings › Appearance (three radios) replaced the earlier dropdown.
// Evidence: CONDUIT_EVIDENCE_ROOT (default artifacts/conduit-2.6/settings/web)/skins;
// other verifiers' folders are never written.
const output = ensureDir(join(packageEvidenceRoot("settings"), "skins"));
const LIGHT_TEXT = "rgb(26, 15, 48)"; // skin.home.text, Classic Light
const DARK_TEXT = "rgb(241, 248, 252)"; // skin.home.text, Classic Dark
const browser = await launchGuardedChromium();
try {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
        // The default (no saved choice) follows the system; start from light.
        colorScheme: "light",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const radio = (name) => page.getByRole("radio", { name, exact: true });
    const current = radio("Classic Light");
    const classic = radio("Classic Dark");
    const system = radio("Match system");
    const row = () =>
        page.locator('[data-testid="skin-picker"]:visible').first();
    const stored = () => page.evaluate(() => localStorage.getItem("appSkin"));
    const titleColor = () =>
        page
            .locator('[data-testid="appearance-title"]:visible')
            .first()
            .evaluate((el) => getComputedStyle(el).color);
    async function expectRow(label) {
        await row().getByText(label, { exact: true }).waitFor();
        assert(
            !(await row().getAttribute("aria-label")).includes("(Current)"),
            "Settings row shows only the preference name",
        );
    }
    async function openAppearance() {
        await row().click();
        await page.waitForURL("**/appearance");
        await page.getByTestId("appearance-options").waitFor();
    }
    async function backToSettings() {
        await page
            .locator('[data-testid="appearance-back"]:visible')
            .first()
            .click();
        await page.waitForURL("**/settings");
    }
    async function crossfadeMs() {
        return page.evaluate(
            () =>
                document.getElementById("conduit-appearance-crossfade")
                    ?.textContent ?? "",
        );
    }

    await page.goto(new URL("/settings", BASE_URL).toString());
    await row().waitFor({ timeout: 120000 });
    const rowBounds = await row().boundingBox();
    assert(
        rowBounds.height <= 64,
        "Appearance is one Settings row with its value",
    );
    assert.equal(
        await current.count(),
        0,
        "No options or carousel inside Settings itself",
    );
    await expectRow("Match system");
    assert.equal(await stored(), null, "The default is never written");
    await page.screenshot({ path: join(output, "settings-default.png") });

    // The sub-page: back row, title, one card with three radios, no Save.
    await openAppearance();
    assert.equal(
        await page.getByRole("radio").count(),
        3,
        "Exactly three options: Classic Light, Classic Dark, Match system",
    );
    assert.equal(
        await page.getByRole("button", { name: /save/i }).count(),
        0,
        "No Save",
    );
    assert(await system.isChecked(), "Match system is the initial choice");
    assert.equal(await titleColor(), LIGHT_TEXT);
    await page.screenshot({ path: join(output, "appearance-default.png") });
    // With no saved choice a dark system paints Classic Dark at once.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(
        (color) =>
            getComputedStyle(
                document.querySelector('[data-testid="appearance-title"]'),
            ).color === color,
        DARK_TEXT,
    );
    assert.equal(await stored(), null, "Following the system writes nothing");
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(
        (color) =>
            getComputedStyle(
                document.querySelector('[data-testid="appearance-title"]'),
            ).color === color,
        LIGHT_TEXT,
    );

    // Selecting applies at once with a 300ms whole-app crossfade.
    await classic.click();
    await page.waitForFunction(
        () => localStorage.getItem("appSkin") === "classic-dark",
    );
    assert(await classic.isChecked());
    await page.waitForFunction(
        (color) =>
            getComputedStyle(
                document.querySelector('[data-testid="appearance-title"]'),
            ).color === color,
        DARK_TEXT,
    );
    const hasViewTransitions = await page.evaluate(
        () => typeof document.startViewTransition === "function",
    );
    if (hasViewTransitions)
        assert((await crossfadeMs()).includes("animation-duration:300ms"));
    await page.waitForTimeout(400);
    await page.screenshot({
        path: join(output, "appearance-classic-dark.png"),
    });
    await page.reload();
    await page.getByTestId("appearance-options").waitFor();
    assert(await classic.isChecked(), "Choice persists across reload");
    assert.equal(await titleColor(), DARK_TEXT);

    // Browser-native radios: Space and arrow keys, not only clicks.
    await current.focus();
    await page.keyboard.press("Space");
    await page.waitForFunction(
        () => localStorage.getItem("appSkin") === "current",
    );
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(
        () => localStorage.getItem("appSkin") === "classic-dark",
    );
    assert(await classic.isChecked());

    // Reduce Motion shortens the crossfade to 150ms.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await current.click();
    await page.waitForFunction(
        () => localStorage.getItem("appSkin") === "current",
    );
    if (hasViewTransitions)
        assert((await crossfadeMs()).includes("animation-duration:150ms"));
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // Without View Transitions (and on native) the old skin's backdrop is
    // laid over the new paint and fades out, never intercepting input.
    await page.evaluate(() => {
        Document.prototype.startViewTransition = undefined;
        document.startViewTransition = undefined;
    });
    await classic.click();
    const overlay = page.getByTestId("appearance-crossfade");
    await overlay.waitFor({ state: "attached", timeout: 2000 });
    assert.equal(
        await overlay.evaluate((el) => getComputedStyle(el).pointerEvents),
        "none",
    );
    await page.screenshot({ path: join(output, "appearance-crossfade.png") });
    await overlay.waitFor({ state: "detached", timeout: 2000 });
    await current.click();
    await page.waitForFunction(
        () => localStorage.getItem("appSkin") === "current",
    );
    await page.reload();
    await page.getByTestId("appearance-options").waitFor();
    await backToSettings();
    await expectRow("Classic Light");

    // Match system follows the OS live without rewriting the preference.
    await page.emulateMedia({ colorScheme: "light" });
    await openAppearance();
    await system.click();
    await page.waitForFunction(
        () => localStorage.getItem("appSkin") === "match-system",
    );
    assert.equal(await titleColor(), LIGHT_TEXT);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(
        (color) =>
            getComputedStyle(
                document.querySelector('[data-testid="appearance-title"]'),
            ).color === color,
        DARK_TEXT,
    );
    await page.screenshot({
        path: join(output, "appearance-match-system-dark.png"),
    });
    assert.equal(await stored(), "match-system");
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(
        (color) =>
            getComputedStyle(
                document.querySelector('[data-testid="appearance-title"]'),
            ).color === color,
        LIGHT_TEXT,
    );
    await page.reload();
    await page.getByTestId("appearance-options").waitFor();
    assert(await system.isChecked());
    await backToSettings();
    await expectRow("Match system");

    // A failed write keeps the selection, explains it, and re-selecting retries.
    await openAppearance();
    await page.evaluate(() => {
        const originalSetItem = Storage.prototype.setItem;
        window.restoreSkinStorage = () => {
            Storage.prototype.setItem = originalSetItem;
        };
        Storage.prototype.setItem = function (key, value) {
            if (key === "appSkin")
                throw new Error("Blocked skin preference write");
            originalSetItem.call(this, key, value);
        };
    });
    await classic.click();
    await page.getByRole("alert").waitFor();
    await page
        .getByText(
            "Skin applied, but could not be saved. Select it again to retry.",
            { exact: true },
        )
        .waitFor();
    assert(await classic.isChecked(), "Selection stays applied");
    assert.equal(await stored(), "match-system");
    await page.screenshot({ path: join(output, "appearance-save-failed.png") });
    await page.evaluate(() => window.restoreSkinStorage());
    await classic.click(); // Already checked: change alone cannot retry.
    await page.waitForFunction(
        () => localStorage.getItem("appSkin") === "classic-dark",
    );
    await page.getByRole("alert").waitFor({ state: "detached" });
    // Metro displays the deliberately induced storage diagnostic above navigation.
    // Dismiss only that known developer toast through its own control, not app UI.
    const diagnosticDismiss = page.locator("#error-toast button");
    if (await diagnosticDismiss.count()) {
        assert(
            (
                await page.locator("#error-toast [role=button]").textContent()
            ).includes("[client-event-error] appearance.operatio"),
        );
        await diagnosticDismiss.click();
    }
    await backToSettings();
    await expectRow("Classic Dark");
    await page.getByTestId("nav-home").click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(output, "home-classic-dark.png") });

    // Unknown stored values fall back to the default, Match system.
    await page.evaluate(() =>
        localStorage.setItem("appSkin", "unknown-future-skin"),
    );
    await page.goto(new URL("/appearance", BASE_URL).toString());
    await page.getByTestId("appearance-options").waitFor();
    assert(await system.isChecked());
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: join(output, "appearance-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });

    const scenarios = [
        "single-off",
        "single-active",
        "two-first-contact",
        "three-idle",
        "lights-multi-lane",
        "provisioning-marker",
        "mini-active",
        "skybox-3",
        "appearance-controls",
    ];
    for (const skin of ["current", "classic-dark"]) {
        for (const scenario of scenarios) {
            await page.goto(labUrl({ skin, scenario, chrome: "0" }));
            await page.waitForSelector(READY_SELECTOR);
            if (scenario === "appearance-controls") {
                const notice = page.getByTestId("dashboard-plot-notice");
                const noticePaint = await notice.evaluate((button) => ({
                    surface: getComputedStyle(button).backgroundColor,
                    text: getComputedStyle(button.firstElementChild).color,
                }));
                assert.deepEqual(
                    noticePaint,
                    skin === "classic-dark"
                        ? {
                              surface: "rgb(35, 73, 90)",
                              text: "rgb(196, 215, 223)",
                          }
                        : {
                              surface: "rgba(255, 255, 255, 0.78)",
                              text: "rgb(25, 18, 36)",
                          },
                    "Local-off dashboard notice must have the skin's readable foreground/surface pair",
                );
                const gradientPaint = async (testID) =>
                    page.getByTestId(testID).evaluate((root) =>
                        Array.from(root.querySelectorAll("div"))
                            .map(
                                (node) =>
                                    getComputedStyle(node).backgroundImage,
                            )
                            .find((paint) => paint !== "none"),
                    );
                const dropdownPaint = await gradientPaint(
                    "preview-local-dropdown",
                );
                if (skin === "classic-dark") {
                    assert(
                        dropdownPaint.includes("rgb(16, 22, 28)") &&
                            dropdownPaint.includes("rgb(35, 73, 90)"),
                        dropdownPaint,
                    );
                } else {
                    assert(
                        dropdownPaint.includes("rgba(255, 255, 255, 0.94)"),
                        dropdownPaint,
                    );
                }
            }
            await page
                .locator('[data-visualstage="native"]')
                .screenshot({ path: join(output, `${skin}-${scenario}.png`) });
        }
    }
    assert.equal(
        await stored(),
        "unknown-future-skin",
        "Visual lab previews must not change the saved preference",
    );
    assert.deepEqual(errors, [], "No uncaught browser errors");
    console.log(
        `Skin verification passed: Settings Appearance row, three-radio sub-page (no Save/carousel), immediate apply with ${hasViewTransitions ? "View Transition 300/150ms" : "backdrop"} crossfade, reload persistence, keyboard radios, Match system default, live Match system, failed-write retry, invalid storage, control gradient paint, isolated previews and 18 scene captures in ${output}`,
    );
} finally {
    await browser.close();
}
