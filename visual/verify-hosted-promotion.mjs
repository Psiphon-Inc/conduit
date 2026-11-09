import assert from "node:assert/strict";
import { join } from "node:path";

import { BASE_URL, PACKAGE_EVIDENCE_ROOT, ensureDir } from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

// Real app placements and local preference storage; no backend credentials or
// account mutations. Keep this separate from skin visual state.
//
// Web has no local station, so Conduit Cloud is its whole purpose: Home's
// Cloud card has no X, and a dismissal stored by an earlier version is ignored
// (and left untouched). Native's 60-day dismissal is covered by the unit tests
// and the Android Maestro flows.
const output = ensureDir(join(PACKAGE_EVIDENCE_ROOT, "hosted-promotion"));
const key = "hostedPromotionDismissedAt";
const start = Date.UTC(2026, 8, 14);

/** Home's Set up Conduit Cloud card: shown, no X, its action opens setup. */
async function assertHomePromotionUsable(page) {
    const card = page.getByTestId("home-hosted-promotion");
    await card.waitFor();
    assert.equal(
        await page.getByTestId("dismiss-hosted-promotion").count(),
        0,
        "Web's Cloud card has no X",
    );
    assert.equal(
        await page
            .getByRole("button", {
                name: "Dismiss Conduit Cloud promotion for 60 days",
            })
            .count(),
        0,
    );
    const action = card.getByTestId("hosted-cta");
    await action.waitFor();
    assert.equal(await action.getAttribute("role"), "button");
    assert.equal(await action.isEnabled(), true);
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
    // S3 sign in (Figma `1453:6029`) is never promotional: no hero and no
    // dismissal control.
    await page.getByTestId("hosted-setup-explanation").waitFor();
    assert.equal(await page.getByTestId("hosted-setup-promotion").count(), 0);
    assert.equal(
        await page
            .getByTestId("hosted-setup-sign-in")
            .getByTestId("dismiss-hosted-promotion")
            .count(),
        0,
    );
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await card.waitFor();
    await page.getByTestId("orb-primary").waitFor();
}

const browser = await launchGuardedChromium();
try {
    // Fresh sessions at desktop, mobile and narrow widths, with no stored
    // preference, a stored dismissal, a failing preference read, and invalid
    // or future data: web shows the card every time.
    for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
        { width: 320, height: 740 },
    ]) {
        for (const scenario of [
            "fresh",
            "saved-dismissal",
            "read-failure",
            "invalid-data",
            "future-data",
        ]) {
            const stored = {
                fresh: null,
                "saved-dismissal": String(start),
                "read-failure": String(start),
                "invalid-data": "Infinity",
                "future-data": String(start + 1),
            }[scenario];
            const fresh = await browser.newContext({
                viewport,
                serviceWorkers: "block",
            });
            try {
                await fresh.addInitScript(
                    ({ key, stored, scenario }) => {
                        if (
                            stored !== null &&
                            sessionStorage.getItem("promotion-test-seeded") ===
                                null
                        ) {
                            localStorage.setItem(key, stored);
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
                    { key, stored, scenario },
                );
                const p = await fresh.newPage();
                const errors = [];
                p.on("pageerror", (error) => errors.push(error.message));
                await p.clock.setFixedTime(start);
                const hideInjectedErrorToast = async () => {
                    // Only hide Expo's development diagnostic overlay for the
                    // deliberately injected storage error, not application UI.
                    if (scenario === "read-failure")
                        await p.addStyleTag({
                            content:
                                "#error-toast { display: none !important; }",
                        });
                };
                await p.goto(new URL("/", BASE_URL).toString());
                await p.getByTestId("nav-home").waitFor();
                await hideInjectedErrorToast();
                await assertHomePromotionUsable(p);
                await p.reload();
                await hideInjectedErrorToast();
                await assertHomePromotionUsable(p);
                // Inspect the stored bytes even when the public read is failing.
                assert.equal(
                    await p.evaluate((key) => localStorage[key] ?? null, key),
                    stored,
                    "Web must not write, erase or replace the saved preference",
                );
                await p.screenshot({
                    path: join(
                        output,
                        `${viewport.width}-${scenario}-home-promotion.png`,
                    ),
                });
                assert.deepEqual(errors, [], "No uncaught app errors");
            } finally {
                await fresh.close();
            }
        }
    }

    // Navigation keeps its own setup entry alongside the Home card.
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.clock.setFixedTime(start);
    await page.goto(new URL("/", BASE_URL).toString());
    await assertHomePromotionUsable(page);
    await page.getByTestId("nav-dashboard").click();
    // Web without a station shows the Dashboard's No Cloud card, whose
    // Outline action opens the existing setup owner.
    await page.getByTestId("dash-empty-no-cloud").waitFor();
    await page.getByTestId("dash-set-up-cloud").click();
    await page.getByTestId("signin-google").waitFor();
    assert.equal(await page.getByTestId("hosted-setup-promotion").count(), 0);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByTestId("dash-empty-no-cloud").waitFor();
    await page.getByTestId("nav-home").click();
    await assertHomePromotionUsable(page);
    assert.equal(
        await page.evaluate((key) => localStorage.getItem(key), key),
        null,
        "Web never stores a dismissal",
    );
    assert.deepEqual(errors, [], "No uncaught app errors");
    await context.close();

    console.log(
        `Hosted promotion verification passed: web Home shows the Set up Conduit Cloud card without an X at desktop/mobile/narrow widths with no, saved, unreadable, invalid or future preference, across reload and setup close; the stored preference is never written or erased; S3 setup never promotional; Dashboard setup entry retained. Captures: ${output}`,
    );
} finally {
    await browser.close();
}
