import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";

import { BASE_URL, PACKAGE_EVIDENCE_ROOT, ensureDir } from "./lib.mjs";

// Real app placements, local preference storage and lifecycle events; no backend
// credentials or account mutations. Keep this separate from skin visual state.
const output = ensureDir(join(PACKAGE_EVIDENCE_ROOT, "hosted-promotion"));
const key = "hostedPromotionDismissedAt";
const start = Date.UTC(2026, 8, 14);
const cooldown = 60 * 24 * 60 * 60 * 1000;

async function assertHomeActionUsable(page, { plain = true } = {}) {
    const action = page.getByTestId("hosted-cta");
    if (plain) {
        await page
            .getByTestId("home-hosted-promotion")
            .waitFor({ state: "detached" });
    } else {
        // While the preference hydrates, web shows the plain fallback first;
        // measure the promotion's action only once the card has replaced it.
        await page.getByTestId("home-hosted-promotion").waitFor();
    }
    await action.waitFor();
    assert.equal(await action.getAttribute("role"), "button");
    assert.equal(await action.isEnabled(), true);
    if (plain) {
        assert.equal(await action.innerText(), "Set up Conduit Cloud");
        assert.equal(
            await page.getByTestId("home-hosted-promotion").count(),
            0,
        );
        assert.equal(
            await page.getByTestId("dismiss-hosted-promotion").count(),
            0,
            "The replacement primary action must not look dismissible",
        );
    }
    const bounds = await action.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(
        bounds &&
            viewport &&
            bounds.width > 0 &&
            bounds.height > 0 &&
            bounds.x >= 0 &&
            bounds.y >= 0 &&
            bounds.x + bounds.width <= viewport.width &&
            bounds.y + bounds.height <= viewport.height,
        `Home action must fit within the viewport (bounds ${JSON.stringify(
            bounds,
        )}, viewport ${JSON.stringify(viewport)}, url ${page.url()})`,
    );
    // Exercise the actual home action, not a direct URL or dashboard recovery path.
    await action.click();
    await page.getByTestId("signin-google").waitFor();
    if (plain) {
        await page.getByTestId("hosted-setup-explanation").waitFor();
        assert.equal(
            await page.getByTestId("hosted-setup-promotion").count(),
            0,
        );
    }
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await action.waitFor();
    await page.getByTestId("orb-primary").waitFor();
}

const browser = await chromium.launch();
try {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.clock.setFixedTime(start);
    const home = page.getByTestId("home-hosted-promotion");
    const hero = page.getByTestId("hosted-setup-promotion");
    const close = page.getByRole("button", {
        name: "Dismiss Conduit Cloud promotion for 60 days",
    });
    const setupAction = page.getByTestId("signin-google");
    async function navigate(path) {
        await page.goto(new URL(path, BASE_URL).toString());
    }
    async function resumeAt(time) {
        await page.clock.setFixedTime(time);
        // Drive the real web useAppIsActive subscription (the native equivalent
        // listens to AppState change). No provider hooks or cached state are stubbed.
        await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", {
                configurable: true,
                value: "hidden",
            });
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", {
                configurable: true,
                value: "visible",
            });
            document.dispatchEvent(new Event("visibilitychange"));
        });
    }
    await navigate("/");
    await home.waitFor();
    await page.screenshot({ path: join(output, "home-before-dismiss.png") });
    const homeUrl = page.url();
    await close.click();
    await home.waitFor({ state: "detached" });
    assert.equal(
        page.url(),
        homeUrl,
        "Dismiss must not activate promo navigation",
    );
    await page.waitForFunction(
        (key) => localStorage.getItem(key) !== null,
        key,
    );
    assert.equal(
        await page.evaluate((key) => localStorage.getItem(key), key),
        String(start),
    );
    await assertHomeActionUsable(page);
    await page.reload();
    await assertHomeActionUsable(page);

    await page.getByTestId("hosted-cta").click();
    await setupAction.waitFor();
    await page.getByTestId("hosted-setup-explanation").waitFor();
    assert.equal(
        await hero.count(),
        0,
        "Home dismissal must suppress hosted introduction, not sign-in",
    );
    await page.screenshot({
        path: join(output, "setup-dismissed-action-retained.png"),
    });
    await page.reload();
    await setupAction.waitFor();
    await page.getByTestId("hosted-setup-explanation").waitFor();
    assert.equal(await hero.count(), 0, "Saved cooldown must survive reload");

    await resumeAt(start + cooldown - 1);
    assert.equal(
        await hero.count(),
        0,
        "Must remain suppressed until the full 60 days",
    );
    await resumeAt(start + cooldown);
    await hero.waitFor();
    await page.screenshot({
        path: join(output, "setup-promotion-returned.png"),
    });
    await close.click();
    await hero.waitFor({ state: "detached" });
    await page.waitForFunction(
        ({ key, timestamp }) => localStorage.getItem(key) === String(timestamp),
        { key, timestamp: start + cooldown },
    );
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByTestId("nav-home").waitFor();
    assert.equal(
        await home.count(),
        0,
        "Hosted dismissal must also suppress Home",
    );
    await assertHomeActionUsable(page);
    await page.reload();
    await assertHomeActionUsable(page);

    // Navigation stays available after both promotional placements disappear.
    await page.getByTestId("nav-dashboard").click();
    // Web without a station shows the Dashboard's No Cloud card, whose
    // Outline action opens the existing setup owner.
    await page.getByTestId("dash-empty-no-cloud").waitFor();
    await page.getByTestId("dash-set-up-cloud").click();
    await setupAction.waitFor();
    assert.equal(await hero.count(), 0);
    await resumeAt(start + 2 * cooldown);
    await hero.waitFor();
    await page.evaluate((key) => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name, value) {
            if (name === key) throw new Error("Preference write unavailable");
            original.call(this, name, value);
        };
    }, key);
    await close.click();
    await hero.waitFor({ state: "detached" });
    assert.equal(
        await page.evaluate((key) => localStorage.getItem(key), key),
        String(start + cooldown),
    );
    await setupAction.waitFor();
    assert.deepEqual(errors, [], "No uncaught app errors");
    await context.close();

    // Independent fresh sessions cover both dismissal entry points and the
    // original setup × -> Back reproduction, including a narrow phone viewport.
    for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
        { width: 320, height: 740 },
    ]) {
        for (const scenario of [
            "plain-back",
            "dismiss-home",
            "dismiss-setup",
            "saved-dismissal",
            "read-failure",
        ]) {
            const fresh = await browser.newContext({
                viewport,
                serviceWorkers: "block",
            });
            try {
                await fresh.addInitScript(
                    ({ key, start, scenario }) => {
                        if (
                            (scenario === "saved-dismissal" ||
                                scenario === "read-failure") &&
                            sessionStorage.getItem("promotion-test-seeded") ===
                                null
                        ) {
                            localStorage.setItem(key, String(start));
                            sessionStorage.setItem(
                                "promotion-test-seeded",
                                "true",
                            );
                        }
                        if (scenario === "read-failure") {
                            const original = Storage.prototype.getItem;
                            Storage.prototype.getItem = function (name) {
                                if (name === key)
                                    throw new Error(
                                        "Preference read unavailable",
                                    );
                                return original.call(this, name);
                            };
                        }
                    },
                    { key, start, scenario },
                );
                const p = await fresh.newPage();
                const errors = [];
                p.on("pageerror", (error) => errors.push(error.message));
                await p.clock.setFixedTime(start);
                await p.goto(new URL("/", BASE_URL).toString());
                await p.getByTestId("nav-home").waitFor();
                if (scenario === "read-failure") {
                    // Only hide Expo's development diagnostic overlay for the
                    // deliberately injected storage error, not application UI.
                    await p.addStyleTag({
                        content: "#error-toast { display: none !important; }",
                    });
                }
                if (scenario === "dismiss-home") {
                    await p.getByTestId("dismiss-hosted-promotion").click();
                } else if (
                    scenario === "dismiss-setup" ||
                    scenario === "plain-back"
                ) {
                    await p.getByTestId("home-hosted-promotion").waitFor();
                    await p.getByTestId("hosted-cta").click();
                    await p.getByTestId("signin-google").waitFor();
                    if (scenario === "dismiss-setup") {
                        await p
                            .getByTestId("hosted-setup-promotion")
                            .getByTestId("dismiss-hosted-promotion")
                            .click();
                    }
                    await p
                        .getByRole("button", { name: "Back", exact: true })
                        .click();
                }
                const plain = scenario !== "plain-back";
                await assertHomeActionUsable(p, { plain });
                if (
                    scenario === "dismiss-home" ||
                    scenario === "dismiss-setup"
                ) {
                    await p.waitForFunction(
                        ({ key, start }) =>
                            localStorage.getItem(key) === String(start),
                        { key, start },
                    );
                }
                await p.reload();
                if (scenario === "read-failure") {
                    await p.addStyleTag({
                        content: "#error-toast { display: none !important; }",
                    });
                }
                await assertHomeActionUsable(p, { plain });
                // Inspect the stored bytes even when the public read is failing.
                assert.equal(
                    await p.evaluate((key) => localStorage[key] ?? null, key),
                    plain ? String(start) : null,
                    "Fallback must not erase or replace the saved preference",
                );
                await p.screenshot({
                    path: join(
                        output,
                        `${viewport.width}-${scenario}-home-action.png`,
                    ),
                });
                assert.deepEqual(errors, [], "No uncaught app errors");
            } finally {
                await fresh.close();
            }
        }
    }

    for (const raw of [String(start), "Infinity", String(start + 1)]) {
        const fresh = await browser.newContext({
            viewport: { width: 390, height: 844 },
            serviceWorkers: "block",
        });
        await fresh.addInitScript(
            ({ key, raw }) => {
                localStorage.setItem(key, raw);
                window.promotionPaints = 0;
                new MutationObserver(() => {
                    if (
                        document.querySelector(
                            '[data-testid="hosted-setup-promotion"]',
                        )
                    )
                        window.promotionPaints++;
                }).observe(document, { subtree: true, childList: true });
            },
            { key, raw },
        );
        const p = await fresh.newPage();
        await p.clock.setFixedTime(start);
        await p.goto(new URL("/hosted-setup", BASE_URL).toString());
        await p.getByTestId("signin-google").waitFor();
        if (raw === String(start)) {
            assert.equal(
                await p.getByTestId("hosted-setup-promotion").count(),
                0,
            );
            assert.equal(
                await p.evaluate(() => window.promotionPaints),
                0,
                "Hydration must not flash a previously dismissed promo",
            );
        } else {
            await p.getByTestId("hosted-setup-promotion").waitFor();
        }
        await fresh.close();
    }
    console.log(
        `Hosted promotion verification passed: shared dismissal, persistence, 60-day boundary/resume, repeat dismissal, actionable Home after either dismissal/Back/reload/read failure at desktop/mobile/narrow widths, retained setup/navigation, failed-write suppression, invalid data and no hydration flash. Captures: ${output}`,
    );
} finally {
    await browser.close();
}
