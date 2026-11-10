import assert from "node:assert/strict";
import { join } from "node:path";

import { writeEvidenceJson } from "./evidence-text-redaction.mjs";
import {
    BASE_URL,
    PACKAGE_EVIDENCE_ROOT,
    PROJECT_ROOT,
    READY_SELECTOR,
    ensureDir,
    labUrl,
} from "./lib.mjs";
import {
    NAV_LABEL_FIT_TOLERANCE,
    classifyNavLabelFit,
    describeNavLabelFit,
    measureNavLabelAtFont,
} from "./nav-label-fit-probe.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

const output = ensureDir(join(PACKAGE_EVIDENCE_ROOT, "navigation"));
const measurements = [];
const browser = await launchGuardedChromium();
try {
    for (const width of [320, 390, 1280, 1440]) {
        for (const skin of ["current", "classic-dark"]) {
            const context = await browser.newContext({
                viewport: { width, height: 844 },
                reducedMotion: "reduce",
                serviceWorkers: "block",
            });
            const page = await context.newPage();
            const errors = [];
            page.on("pageerror", (error) => errors.push(error.message));
            await page.goto(
                labUrl({
                    scenario: "ux-foundations",
                    viewport: "fit",
                    chrome: "0",
                    skin,
                }),
            );
            await page.waitForSelector(READY_SELECTOR);
            const nav = page.getByTestId("floating-bottom-nav");
            await nav.waitFor();
            const box = await nav.boundingBox();
            const pill = await page.getByTestId("nav-pill").boundingBox();
            const oat = await page.getByTestId("nav-ryve").boundingBox();
            assert(box.x >= 0 && box.x + box.width <= width);
            assert.equal(box.height, 56);
            assert.equal(oat.width, 56);
            assert.equal(oat.height, 56);
            assert.equal(Math.round(oat.x - pill.x - pill.width), 8);
            const stage = await page
                .getByTestId("ux-foundations")
                .boundingBox();
            assert.equal(
                Math.round(stage.y + stage.height - box.y - box.height),
                8,
            );
            const content = await page
                .getByTestId("layout-readout")
                .boundingBox();
            assert(
                content.width <= 568,
                "600px content cap includes 16px margins",
            );
            const targets = [];
            for (const id of ["nav-home", "nav-dashboard", "nav-settings"]) {
                const button = page.getByTestId(id);
                const rect = await button.boundingBox();
                assert(rect.width >= 48 && rect.height >= 48);
                const label = await button
                    .locator("[dir=auto]")
                    .last()
                    .evaluate(
                        (el, measureId) => ({
                            size: getComputedStyle(el).fontSize,
                            font: getComputedStyle(el).fontFamily,
                            width: el.scrollWidth,
                            available: el.clientWidth,
                            rendered: el.getBoundingClientRect().width,
                            natural: document
                                .querySelector(`[data-testid="${measureId}"]`)
                                .getBoundingClientRect().width,
                        }),
                        `${id}-label-measure`,
                    );
                assert.equal(label.size, "12px");
                assert.equal(label.font, "JuraBold");
                assert(label.width <= label.available + 1);
                // The width cap never cuts into the label (no ellipsis).
                assert(
                    label.rendered >= label.natural - 0.01,
                    `${width} ${skin} ${id}: label ${label.rendered} < natural ${label.natural}`,
                );
                targets.push({ id, width: rect.width });
            }
            // Figma nav glass (`appSkins.ts` `bottomNav`): BlurGlass
            // paints blur and fill in layers under the glass root that
            // carries the `data-nav-glass` marker (pill + Ryve button).
            const glass = await page.evaluate(() =>
                [...document.querySelectorAll("[data-nav-glass]")].map(
                    (root) => {
                        const layers = [...root.querySelectorAll("div")].map(
                            (node) => getComputedStyle(node),
                        );
                        return {
                            skin: root.getAttribute("data-nav-glass"),
                            pill:
                                root.getAttribute("data-testid") === "nav-pill",
                            ryve: Boolean(
                                root.querySelector('[data-testid="nav-ryve"]'),
                            ),
                            blur: layers
                                .map((style) => style.backdropFilter)
                                .filter((value) => value && value !== "none"),
                            fill: layers
                                .map((style) => style.backgroundColor)
                                .filter((value) => value.startsWith("rgba(")),
                        };
                    },
                ),
            );
            const pillGlass = glass.find((entry) => entry.pill);
            const ryveGlass = glass.find((entry) => entry.ryve);
            assert(pillGlass && ryveGlass, "both nav glass roots are marked");
            assert.equal(pillGlass.skin, skin);
            assert.equal(ryveGlass.skin, skin);
            // CSS blur = Figma ÷ 2: pill 20 → 10px, Ryve 8 → 4px (both skins).
            assert.deepEqual(pillGlass.blur, ["blur(10px)"]);
            assert.deepEqual(ryveGlass.blur, ["blur(4px)"]);
            // Light: Figma 40% / 30% white; Classic Dark: its 80% / 70%.
            const expectedFill =
                skin === "current"
                    ? {
                          pill: "rgba(255, 255, 255, 0.4)",
                          ryve: "rgba(255, 255, 255, 0.3)",
                      }
                    : {
                          pill: "rgba(16, 22, 28, 0.8)",
                          ryve: "rgba(16, 22, 28, 0.7)",
                      };
            assert(
                pillGlass.fill.includes(expectedFill.pill),
                `nav pill fill ${pillGlass.fill.join(", ")}`,
            );
            assert(
                ryveGlass.fill.includes(expectedFill.ryve),
                `Ryve glass fill ${ryveGlass.fill.join(", ")}`,
            );
            await page.getByTestId("nav-dashboard").focus();
            assert.equal(
                await page
                    .getByTestId("nav-dashboard")
                    .evaluate((el) => getComputedStyle(el).outlineWidth),
                "2px",
            );
            await page.keyboard.press("Enter");
            assert.equal(
                await page
                    .getByTestId("nav-dashboard")
                    .getAttribute("aria-selected"),
                "true",
            );
            await page.keyboard.press("Tab");
            assert.equal(
                await page.evaluate(() =>
                    document.activeElement?.getAttribute("data-testid"),
                ),
                "nav-settings",
            );
            await page.keyboard.press("Tab");
            assert.equal(
                await page.evaluate(() =>
                    document.activeElement?.getAttribute("data-testid"),
                ),
                "nav-ryve",
            );
            await page.getByTestId("nav-ryve").hover();
            await page.getByText("Open Ryve", { exact: true }).waitFor();
            const tooltip = page.getByRole("tooltip");
            assert.equal(
                await page
                    .getByTestId("nav-ryve")
                    .getAttribute("aria-describedby"),
                await tooltip.getAttribute("id"),
            );
            await page.keyboard.press("Enter");
            await page
                .getByText("Open Ryve action invoked", { exact: true })
                .waitFor();
            await page.waitForFunction(
                () =>
                    getComputedStyle(
                        document.querySelector('[data-testid="toast-message"]'),
                    ).opacity === "1",
            );
            const toast = await page.getByTestId("toast-message").boundingBox();
            assert(toast.y + toast.height <= box.y - 15);
            await page.screenshot({
                path: join(output, `${width}-${skin}.png`),
            });
            measurements.push({
                width,
                skin,
                nav: box,
                pill,
                oat,
                targets,
                clearance: 80,
            });
            await page.evaluate(
                (value) => localStorage.setItem("appSkin", value),
                skin,
            );
            await page.goto(`${BASE_URL}/settings`);
            await page.getByTestId("nav-settings").waitFor();
            const actualClamp = await page
                .getByTestId("skin-picker")
                .evaluate((el) => {
                    for (
                        let parent = el.parentElement;
                        parent;
                        parent = parent.parentElement
                    ) {
                        if (getComputedStyle(parent).maxWidth === "600px")
                            return parent.getBoundingClientRect().width;
                    }
                    throw new Error("App content clamp missing");
                });
            assert.equal(actualClamp, Math.min(width, 600));
            const actualNav = await page
                .getByTestId("floating-bottom-nav")
                .boundingBox();
            assert.equal(Math.round(844 - actualNav.y - actualNav.height), 8);
            await page.screenshot({
                path: join(output, `${width}-${skin}-settings.png`),
            });
            await page.goto(`${BASE_URL}/account`);
            await page.getByTestId("nav-settings").waitFor();
            assert.equal(
                await page
                    .getByTestId("nav-settings")
                    .getAttribute("aria-selected"),
                "true",
            );
            await page.getByTestId("nav-home").click();
            await page.waitForURL(`${BASE_URL}/`);
            await page.getByTestId("nav-settings").click();
            await page.waitForURL("**/settings");
            // Re-entering a leaf now goes through its parent, so Account Back cannot land on Home.
            await page.getByText("Account", { exact: true }).click();
            await page.waitForURL("**/account");
            await page.goBack();
            await page.waitForURL("**/settings");
            // Active tab on a sub-page pops back to the tab's root.
            await page.getByText("Account", { exact: true }).click();
            await page.waitForURL("**/account");
            await page.getByTestId("nav-settings").click();
            await page.waitForURL("**/settings");
            await page
                .locator('[data-testid="settings-title"]:visible')
                .waitFor();
            // Direct entry on a sub-page (no parent) lands on the root too.
            await page.goto(`${BASE_URL}/appearance`);
            await page.getByTestId("nav-settings").waitFor();
            await page.getByTestId("nav-settings").click();
            await page.waitForURL("**/settings");
            await page
                .locator('[data-testid="settings-title"]:visible')
                .waitFor();
            assert.deepEqual(errors, []);
            await context.close();
        }
    }
    // Long tab labels at 320 (2.6 translations): en-XA plus the locales with
    // the longest Home / Dashboard / Settings strings. Labels stay on one
    // line, never break mid-word or clip, and shrink together (≥ 9px, the
    // 75% floor) only when the natural 12px widths don't fit.
    // Under a gate (CONDUIT_EVIDENCE_ROOT) inside this verifier's folder.
    const navFitOutput = ensureDir(
        process.env.CONDUIT_EVIDENCE_ROOT
            ? join(output, "nav-fit")
            : join(
                  PROJECT_ROOT,
                  "artifacts",
                  "conduit-2.6",
                  "translations",
                  "nav-fit",
              ),
    );
    for (const locale of [
        "en-XA",
        "de-DE",
        "es-ES",
        "pt-BR",
        "fr-FR",
        "vi",
        "sw-KE",
        "ar",
    ]) {
        for (const skin of ["current", "classic-dark"]) {
            const context = await browser.newContext({
                viewport: { width: 320, height: 844 },
                locale,
                reducedMotion: "reduce",
                serviceWorkers: "block",
            });
            const page = await context.newPage();
            await page.goto(
                labUrl({
                    scenario: "ux-foundations",
                    viewport: "fit",
                    chrome: "0",
                    skin,
                }),
            );
            await page.waitForSelector(READY_SELECTOR);
            const navLocator = page.getByTestId("floating-bottom-nav");
            const nav = await navLocator.boundingBox();
            assert(
                nav.x >= 0 && nav.x + nav.width <= 320,
                `${locale} ${skin}: navigation fits 320 (${nav.x}+${nav.width})`,
            );
            assert.equal(
                nav.height,
                56,
                `${locale} ${skin}: one-line labels keep the 56px nav`,
            );
            assert.notEqual(
                await page
                    .getByTestId("nav-settings")
                    .getAttribute("aria-label"),
                "Settings",
                `${locale} ${skin}: translated strings loaded`,
            );
            const labels = [];
            for (const id of ["nav-home", "nav-dashboard", "nav-settings"]) {
                const bounds = await page.getByTestId(id).boundingBox();
                assert(bounds.width >= 48 && bounds.height >= 48);
                const label = await page.getByTestId(`${id}-label`).evaluate(
                    (el, measureId) => ({
                        text: el.textContent,
                        width: el.scrollWidth,
                        available: el.clientWidth,
                        rendered: el.getBoundingClientRect().width,
                        height: el.getBoundingClientRect().height,
                        font: parseFloat(getComputedStyle(el).fontSize),
                        // Natural 12px single-line width.
                        natural: document
                            .querySelector(`[data-testid="${measureId}"]`)
                            .getBoundingClientRect().width,
                    }),
                    `${id}-label-measure`,
                );
                // Its own text's width at the size it is rendered at (a
                // linear scaling of the 12px width is not it: glyph
                // advances are rounded per size), its item's cap and
                // whether its CSS asks for an ellipsis (nav-label-fit-probe).
                Object.assign(
                    label,
                    await page
                        .getByTestId(`${id}-label`)
                        .evaluate(measureNavLabelAtFont, { itemId: id }),
                );
                const fit = describeNavLabelFit(label);
                assert(
                    label.height <= 15,
                    `${locale} ${skin} ${id}: “${label.text}” on one line (${label.height}px tall)`,
                );
                assert(
                    label.width <= label.available + 1,
                    `${locale} ${skin} ${id}: “${label.text}” not clipped (${label.width}>${label.available})`,
                );
                // The width cap never cuts into the label (no ellipsis):
                // its box is as wide as its own text at its size.
                assert.equal(
                    classifyNavLabelFit(label).verdict,
                    "fits",
                    `${locale} ${skin} ${id}: “${label.text}” cut by its cap (${fit})`,
                );
                assert(
                    Number.isFinite(label.cap) &&
                        label.item <= label.cap + NAV_LABEL_FIT_TOLERANCE,
                    `${locale} ${skin} ${id}: item within its cap (${fit})`,
                );
                assert(
                    label.font >= 9 && label.font <= 12,
                    `${locale} ${skin} ${id}: font ${label.font}px`,
                );
                labels.push({ id, ...label, target: bounds.width });
            }
            assert.equal(
                new Set(labels.map((label) => label.font)).size,
                1,
                `${locale} ${skin}: the three labels share one size`,
            );
            const shot = `320-${locale.toLowerCase()}-${skin}.png`;
            await navLocator.screenshot({
                path: join(navFitOutput, `nav-${shot}`),
            });
            if (locale === "en-XA") {
                await page.screenshot({ path: join(output, shot) });
            }
            measurements.push({
                width: 320,
                locale,
                skin,
                nav,
                labels,
                clearance: nav.height + 24,
            });
            await context.close();
        }
    }
    const page = await browser.newPage({
        viewport: { width: 390, height: 480 },
        reducedMotion: "reduce",
    });
    await page.goto(`${BASE_URL}/settings`);
    await page.getByTestId("nav-settings").waitFor();
    // Exercise the real root ScrollView through the DOM, not the lab's simulated tabs.
    const handle = await page
        .getByTestId("skin-picker")
        .evaluateHandle((el) => {
            for (
                let parent = el.parentElement;
                parent;
                parent = parent.parentElement
            ) {
                if (
                    ["auto", "scroll"].includes(
                        getComputedStyle(parent).overflowY,
                    )
                )
                    return parent;
            }
            throw new Error("Settings scroll owner missing");
        });
    await handle.evaluate((el) => {
        el.scrollTop = 180;
    });
    await page.waitForTimeout(100);
    const offset = await handle.evaluate((el) => el.scrollTop);
    assert(offset > 0);
    await page.getByTestId("nav-home").click();
    await page.getByTestId("nav-settings").click();
    await page.locator('[data-testid="skin-picker"]:visible').waitFor();
    await page.waitForFunction((expected) => {
        let el = [
            ...document.querySelectorAll('[data-testid="skin-picker"]'),
        ].find((node) => node.checkVisibility());
        for (; el; el = el.parentElement)
            if (["auto", "scroll"].includes(getComputedStyle(el).overflowY))
                return Math.abs(el.scrollTop - expected) <= 1;
        return false;
    }, offset);
    await page.getByTestId("nav-settings").click();
    await page.waitForFunction(() => {
        let el = [
            ...document.querySelectorAll('[data-testid="skin-picker"]'),
        ].find((node) => node.checkVisibility());
        for (; el; el = el.parentElement)
            if (["auto", "scroll"].includes(getComputedStyle(el).overflowY))
                return el.scrollTop === 0;
        return false;
    });
    for (const route of ["/hosted-setup", "/onboarding"]) {
        await page.goto(`${BASE_URL}${route}`);
        await page.waitForTimeout(600);
        assert.equal(await page.getByTestId("nav-home").count(), 0);
    }
    writeEvidenceJson(join(output, "geometry.json"), measurements);
    console.log(
        `Navigation verified: 320/390/1280/1440, both skins, 600 cap, targets, blur, keyboard, tooltip, toast, retention, active-tab pop-to-root and scroll-to-top. ${output}`,
    );
} finally {
    await browser.close();
}
