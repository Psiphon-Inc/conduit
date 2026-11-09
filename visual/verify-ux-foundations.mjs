import assert from "node:assert/strict";
import { join } from "node:path";

import {
    PACKAGE_EVIDENCE_ROOT,
    READY_SELECTOR,
    ensureDir,
    labUrl,
} from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

const output = ensureDir(join(PACKAGE_EVIDENCE_ROOT, "foundations"));
const browser = await launchGuardedChromium();
try {
    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 1280, height: 800 },
        { width: 720, height: 760 },
        { width: 390, height: 844 },
        { width: 320, height: 740 },
    ]) {
        for (const skin of ["current", "classic-dark"]) {
            const context = await browser.newContext({
                viewport,
                colorScheme: "light",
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
            await page.getByTestId("ux-foundations").waitFor();
            const wide = viewport.width >= 900;
            assert(
                (
                    await page.getByTestId("layout-readout").textContent()
                ).startsWith(
                    wide ? "wide / bottom / 600" : "compact / bottom / 600",
                ),
            );
            assert.equal(
                await page.getByTestId("appearance-readout").textContent(),
                `${skin} / ${skin}`,
            );
            assert.equal(
                await page
                    .getByTestId("jura-medium-sample")
                    .evaluate(
                        (element) => getComputedStyle(element).fontFamily,
                    ),
                "JuraMedium",
            );
            assert(
                await page.evaluate(() =>
                    document.fonts.check("16px JuraMedium"),
                ),
            );
            assert(
                await page.evaluate(
                    () => document.documentElement.scrollWidth <= innerWidth,
                ),
            );
            await page.screenshot({
                path: join(output, `${viewport.width}-${skin}-top.png`),
            });
            const action = page.getByRole("button", {
                name: "primary action",
                exact: true,
            });
            await action.click();
            assert.equal(
                await page.getByTestId("press-count").textContent(),
                "1",
            );
            for (const variant of [
                "primary",
                "secondary",
                "destructive",
                "ghost",
            ]) {
                assert(
                    await page
                        .getByRole("button", {
                            name: `${variant} disabled`,
                            exact: true,
                        })
                        .isDisabled(),
                );
                assert.equal(
                    await page
                        .getByRole("button", {
                            name: `${variant} loading`,
                            exact: true,
                        })
                        .getAttribute("aria-busy"),
                    "true",
                );
            }
            await action.hover();
            // Keyboard focus: the ring is for :focus-visible only, and script
            // focus right after pointer input does not match it.
            await action.focus();
            await page.keyboard.press("Shift+Tab");
            await page.keyboard.press("Tab");
            assert.equal(
                await action.evaluate(
                    (element) => element === document.activeElement,
                ),
                true,
            );
            assert.equal(
                await action.evaluate(
                    (element) => getComputedStyle(element).outlineWidth,
                ),
                "2px",
            );
            await page.screenshot({
                path: join(output, `${viewport.width}-${skin}-buttons.png`),
            });
            const group = page.getByRole("radiogroup", {
                name: "Example segments",
            });
            const first = group.getByRole("radio", {
                name: "First",
                exact: true,
            });
            await first.scrollIntoViewIfNeeded();
            await first.focus();
            await page.keyboard.press("ArrowRight");
            assert(
                await group
                    .getByRole("radio", { name: "Second", exact: true })
                    .isChecked(),
            );
            assert.equal(
                await page.getByTestId("segment-readout").textContent(),
                "second",
            );
            await page.keyboard.press("ArrowRight");
            assert(await first.isChecked());
            await page
                .getByRole("button", { name: "Show toast", exact: true })
                .click();
            const toast = page
                .getByTestId("toast-region")
                .filter({ hasText: "Changes saved" });
            await toast.getByText("Changes saved").waitFor();
            await page.waitForFunction(
                () =>
                    getComputedStyle(
                        document.querySelector('[data-testid="toast-message"]'),
                    ).opacity === "1",
            );
            const bounds = await toast.boundingBox();
            assert(bounds.y + bounds.height <= viewport.height - 80 + 1);
            await page.screenshot({
                path: join(output, `${viewport.width}-${skin}-toast.png`),
            });
            await toast
                .getByText("Changes saved")
                .waitFor({ state: "detached" });
            await page.getByTestId("open-pending-modal").click();
            await page.waitForFunction(
                () =>
                    document.activeElement?.getAttribute("data-testid") ===
                    "dialog-cancel",
            );
            await page.keyboard.press("Escape");
            await page
                .getByRole("button", { name: "Cancel", exact: true })
                .click();
            await page
                .getByTestId("pending-scrim")
                .click({ position: { x: 2, y: 2 } });
            await page
                .getByRole("heading", { name: "Pending action" })
                .waitFor();
            // The nav stays rendered beneath the modal's scrim, inert
            // (no pointer events) and hidden from assistive technology.
            assert.deepEqual(
                await page.getByTestId("floating-bottom-nav").evaluate((el) => {
                    const wrapper = el.parentElement;
                    const style = getComputedStyle(wrapper);
                    return {
                        opacity: style.opacity,
                        pointerEvents: style.pointerEvents,
                        ariaHidden: wrapper.getAttribute("aria-hidden"),
                    };
                }),
                { opacity: "1", pointerEvents: "none", ariaHidden: "true" },
            );
            const complete = page.getByRole("button", {
                name: "Complete action",
                exact: true,
            });
            await complete.focus();
            await page.keyboard.press("Tab");
            assert.equal(
                await page.evaluate(() =>
                    document.activeElement?.getAttribute("data-testid"),
                ),
                "dialog-cancel",
            );
            // Capture the settled dialog, not a translucent intermediate fade frame.
            await page.waitForFunction(() => {
                let element = document.querySelector(
                    '[data-testid="dialog-cancel"]',
                );
                while (element) {
                    if (Number(getComputedStyle(element).opacity) < 1)
                        return false;
                    element = element.parentElement;
                }
                return true;
            });
            await page.screenshot({
                path: join(output, `${viewport.width}-${skin}-modal.png`),
            });
            await page
                .getByRole("button", {
                    name: "Copy pairing link (preview)",
                    exact: true,
                })
                .click();
            const modalToast = page.getByTestId("toast-message");
            await modalToast
                .getByText("Pairing link copied", { exact: true })
                .waitFor();
            await page.waitForFunction(
                () =>
                    getComputedStyle(
                        document.querySelector('[data-testid="toast-message"]'),
                    ).opacity === "1",
            );
            assert(
                await modalToast.evaluate((el) => {
                    const box = el.getBoundingClientRect();
                    return el.contains(
                        document.elementFromPoint(
                            box.x + box.width / 2,
                            box.y + box.height / 2,
                        ),
                    );
                }),
                "Modal toast must paint above the modal and scrim",
            );
            const toastAction = page.getByRole("button", {
                name: "Toast action",
                exact: true,
            });
            await toastAction.focus();
            assert(
                await toastAction.evaluate(
                    (el) =>
                        el === document.activeElement &&
                        Boolean(el.closest('[aria-modal="true"]')),
                ),
            );
            await page.screenshot({
                path: join(output, `${viewport.width}-${skin}-modal-toast.png`),
            });
            await page.keyboard.press("Enter");
            await modalToast
                .getByText("Action completed", { exact: true })
                .waitFor();
            await complete.click();
            assert(
                await page
                    .getByTestId("toast-message")
                    .evaluate((el) => !el.closest('[aria-modal="true"]')),
                "Closing a modal returns the toast to the root host",
            );
            await page.waitForFunction(
                () =>
                    document.activeElement?.getAttribute("data-testid") ===
                    "open-pending-modal",
            );
            assert.equal(
                await page
                    .getByTestId("floating-bottom-nav")
                    .evaluate(
                        (el) => getComputedStyle(el.parentElement).opacity,
                    ),
                "1",
            );
            await page.getByTestId("skin-picker").click();
            await page
                .getByRole("radio", { name: "Match system", exact: true })
                .click();
            await page.emulateMedia({
                colorScheme: "dark",
                reducedMotion: "reduce",
            });
            await page.waitForFunction(
                () =>
                    document.querySelector('[data-testid="appearance-readout"]')
                        .textContent === "match-system / classic-dark",
            );
            await page.getByText("Reduced motion", { exact: true }).waitFor();
            await page.screenshot({
                path: join(
                    output,
                    `${viewport.width}-${skin}-system-dark-reduced.png`,
                ),
            });
            await page.emulateMedia({ colorScheme: "light" });
            await page.waitForFunction(
                () =>
                    document.querySelector('[data-testid="appearance-readout"]')
                        .textContent === "match-system / current",
            );
            assert.equal(
                await page.evaluate(() => localStorage.getItem("appSkin")),
                null,
                "Lab must not persist preview choices",
            );
            await page
                .getByRole("button", { name: "Back to Settings", exact: true })
                .click();
            await page.waitForURL("**/settings");
            await page.getByTestId("skin-picker").waitFor();
            assert.deepEqual(errors, []);
            await context.close();
        }
    }
    console.log(
        `UX foundations verified at 1440/1280/720/390/320 in both skins, keyboard, modal, toast, live system and reduced motion: ${output}`,
    );
} finally {
    await browser.close();
}
