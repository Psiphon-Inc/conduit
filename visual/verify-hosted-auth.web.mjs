import assert from "node:assert/strict";
import { chromium } from "playwright";

// Run cancellation in development mode with --cancellation-only. For all cases,
// use npm run web -- --port 8117 --no-dev so the upstream Clerk script-load
// diagnostic does not place Expo's development overlay over SDK retry controls.
// Uses real Clerk startup/OAuth requests, but never submits credentials.
const base = process.env.CONDUIT_WEB_URL ?? "http://localhost:8117";
const cancellationOnly = process.argv.includes("--cancellation-only");
const browser = await chromium.launch();
const gate = () => {
    let release;
    const promise = new Promise((resolve) => {
        release = resolve;
    });
    return { promise, release };
};
async function openSetup(page) {
    await page.getByTestId("hosted-cta").click();
    await page.getByTestId("signin-google").waitFor();
}
async function waitForEnabled(page) {
    await page.waitForFunction(() => {
        const button = document.querySelector('[data-testid="signin-google"]');
        return (
            button &&
            button.getAttribute("aria-disabled") !== "true" &&
            !button.disabled
        );
    });
}
try {
    for (const scenario of [
        { exit: "close", delayed: true },
        { exit: "close-button", delayed: true },
        { exit: "browser-back", delayed: true },
        { exit: "close-button", delayed: false },
        { exit: "browser-back", delayed: false },
    ]) {
        const { exit, delayed } = scenario;
        const context = await browser.newContext();
        const page = await context.newPage();
        let clientEventErrors = 0;
        page.on("console", (message) => {
            if (message.text().includes("[client-event-error]"))
                clientEventErrors += 1;
        });
        await page.addInitScript(() => {
            window.authUnhandledRejections = 0;
            window.addEventListener("unhandledrejection", () => {
                window.authUnhandledRejections += 1;
            });
        });
        const requestGate = gate();
        const reached = gate();
        let held = false;
        await page.route("**/v1/client/sign_ins**", async (route) => {
            if (delayed && !held && route.request().method() === "POST") {
                held = true;
                reached.release();
                await requestGate.promise;
            }
            await route.continue();
        });
        try {
            await page.goto(base);
            await page.waitForFunction(() => window.Clerk?.loaded);
            await openSetup(page);
            let popupCount = 0;
            page.on("popup", () => {
                popupCount += 1;
            });
            const opened = page.waitForEvent("popup");
            await page.getByTestId("signin-google").click();
            const popup = await opened;
            if (delayed) await reached.promise;
            else
                await popup.waitForURL(
                    (url) => url.hostname === "accounts.google.com",
                    { timeout: 30000 },
                );
            if (exit === "close") await popup.close();
            else if (exit === "close-button")
                // S3: the setup close × (accessible name “Close”).
                await page
                    .getByRole("button", { name: "Close", exact: true })
                    .click();
            else await page.goBack();
            // Assert recovery BEFORE the held startup request resolves.
            if (exit === "close") await waitForEnabled(page);
            else {
                await page.getByTestId("hosted-cta").waitFor();
                await openSetup(page);
                await waitForEnabled(page);
            }
            assert.equal(
                popup.isClosed(),
                true,
                `${exit}: popup must be closed`,
            );
            assert.equal(
                clientEventErrors,
                0,
                `${exit}: cancellation must not report client-event errors`,
            );
            if (exit === "close") requestGate.release();
            await page.waitForTimeout(2000);
            assert.equal(
                popupCount,
                1,
                `${exit}: late startup must not open another popup`,
            );
            assert.equal(
                await page.getByTestId("signin-google").isEnabled(),
                true,
            );
            const retryOpened = page.waitForEvent("popup");
            await page.getByTestId("signin-google").click();
            const retry = await retryOpened;
            await retry.waitForURL(
                (url) => url.hostname === "accounts.google.com",
                { timeout: 30000 },
            );
            // Back scenarios deliberately release the abandoned request while
            // its replacement is active: old work must not close or replace it.
            requestGate.release();
            await page.waitForTimeout(2000);
            assert.equal(retry.isClosed(), false);
            assert.equal(popupCount, 2);
            await retry.close();
            await waitForEnabled(page);
            assert.equal(
                popupCount,
                2,
                `${exit}: exactly one popup per explicit attempt`,
            );
            assert.equal(
                await page.evaluate(() => window.authUnhandledRejections),
                0,
            );
            assert.equal(
                clientEventErrors,
                0,
                `${exit}: retry/normal close must not report client-event errors`,
            );
            console.log(
                `PASS: ${delayed ? "delayed startup" : "active OAuth"} ${exit}, no reopening, retry and normal OAuth close`,
            );
        } finally {
            requestGate.release();
            await context.close();
        }
    }

    {
        // Account entry: web keeps the setup sign-in flow. A cancelled
        // OAuth attempt from Account returns to the unchanged signed-out page.
        const context = await browser.newContext();
        const page = await context.newPage();
        let clientEventErrors = 0;
        page.on("console", (message) => {
            if (message.text().includes("[client-event-error]"))
                clientEventErrors += 1;
        });
        try {
            await page.goto(new URL("/settings", base).toString());
            await page.waitForFunction(() => window.Clerk?.loaded);
            await page.getByText("Account", { exact: true }).click();
            await page.getByTestId("account-signed-out").waitFor();
            await page.getByTestId("account-signin").click();
            await page.getByTestId("signin-google").waitFor();
            await waitForEnabled(page);
            const opened = page.waitForEvent("popup");
            await page.getByTestId("signin-google").click();
            const popup = await opened;
            await popup.close();
            await waitForEnabled(page);
            await page
                .getByRole("button", { name: "Close", exact: true })
                .click();
            await page.getByTestId("account-signed-out").waitFor();
            await page
                .getByText("For Conduit Cloud and your subscription", {
                    exact: true,
                })
                .waitFor();
            assert.equal(await page.getByTestId("account-signout").count(), 0);
            assert.equal(
                clientEventErrors,
                0,
                "Account cancellation must not report client-event errors",
            );
            console.log(
                "PASS: Account sign-in uses the setup flow; cancel returns to signed-out Account",
            );
        } finally {
            await context.close();
        }
    }

    if (!cancellationOnly) {
        const blockedPopupContext = await browser.newContext();
        const blockedPopupPage = await blockedPopupContext.newPage();
        await blockedPopupPage.addInitScript(() => {
            window.open = () => null;
        });
        await blockedPopupPage.goto(base);
        await blockedPopupPage.waitForFunction(() => window.Clerk?.loaded);
        await openSetup(blockedPopupPage);
        await blockedPopupPage.getByTestId("signin-google").click();
        const blockedPopupMessage =
            "Sign-in popup was blocked. Allow pop-ups and try again.";
        await blockedPopupPage
            .getByText(blockedPopupMessage, { exact: true })
            .waitFor();
        assert.equal(
            await blockedPopupPage
                .getByText(blockedPopupMessage, { exact: true })
                .count(),
            1,
        );
        assert.equal(
            await blockedPopupPage
                .getByText("OAuth popup was blocked", { exact: true })
                .count(),
            0,
        );
        console.log(
            "PASS: auth userMessage rendered once, not raw SDK diagnostics",
        );
        await blockedPopupContext.close();

        const context = await browser.newContext();
        const page = await context.newPage();
        let blocked = true;
        await page.route("**/clerk.browser.js*", (route) =>
            blocked ? route.abort() : route.continue(),
        );
        await page.goto(base);
        await openSetup(page);
        assert.equal(
            await page.getByTestId("signin-google").isEnabled(),
            false,
            "early sign-in must be disabled",
        );
        await page.getByText("Loading sign-in...", { exact: true }).waitFor();
        await page.getByTestId("retry-signin-load").waitFor({ timeout: 20000 });
        assert.equal(
            await page.getByTestId("signin-google").isEnabled(),
            false,
        );
        assert.equal(
            await page
                .getByText("Clerk sign-in is not loaded", { exact: true })
                .count(),
            0,
        );
        blocked = false;
        await page.getByTestId("retry-signin-load").click();
        await page.waitForFunction(() => window.Clerk?.loaded, undefined, {
            timeout: 30000,
        });
        await waitForEnabled(page);
        assert.equal(await page.getByTestId("retry-signin-load").count(), 0);
        console.log(
            "PASS: SDK loading, bounded failure, reload retry and ready controls",
        );
        await context.close();
    }
} finally {
    await browser.close();
}
