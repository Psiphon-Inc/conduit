import assert from "node:assert/strict";

import {
    HOSTED_AUTH_REJECTION_CODES,
    KNOWN_ERROR_NAMES,
} from "./evidence-text-redaction.mjs";
import {
    assertLoopbackBaseUrl,
    launchGuardedChromium,
} from "./verifier-network-guard.mjs";

// Hosted sign-in (auth SDK) behaviour on the web. The browser runs behind
// the verifier network guard, so the real auth SDK (its script and API) and
// Google OAuth are never reached:
// - SDK unavailable (always run): with an export whose auth SDK key is set
//   but whose SDK cannot load (the synthetic key's reserved host is
//   refused), setup and Account show the bounded loading/retry state, keep
//   sign-in disabled, never show raw SDK diagnostics and raise no unhandled
//   rejection (any is printed as a coded FINDING and fails the run, exit 1:
//   never waivable as a coverage gap).
// - Real auth SDK scenarios (popup cancellation, retry, account entry,
//   popup-blocked message, script-load retry) run only when the SDK
//   actually loads from a loopback origin; otherwise the verifier prints
//   UNVERIFIED and exits with REAL_AUTH_SDK_UNVERIFIED_EXIT (3), which the
//   acceptance sweep reports as a coverage gap, not a pass.
// `--cancellation-only` (development servers) limits the real scenarios to
// cancellation as before. Never submits credentials.
const base = assertLoopbackBaseUrl(
    process.env.CONDUIT_WEB_URL ?? "http://localhost:8117",
).href;
const cancellationOnly = process.argv.includes("--cancellation-only");
/** Exit code: offline checks passed, the real auth SDK gate was not verified. */
export const REAL_AUTH_SDK_UNVERIFIED_EXIT = 3;
const browser = await launchGuardedChromium();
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
/** Whether the auth SDK loads at all (only from a loopback origin here). */
async function authSdkLoads() {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
        await page.goto(base);
        await page.waitForFunction(() => window.Clerk?.loaded, undefined, {
            timeout: 15000,
        });
        return true;
    } catch {
        return false;
    } finally {
        await context.close();
    }
}

/**
 * The auth SDK cannot load (refused by the network guard, as when its
 * script fails): setup and Account sign-in stay disabled behind the bounded
 * loading/retry state, a retry stays bounded, and no raw SDK diagnostic or
 * unhandled rejection appears.
 */
async function verifySdkUnavailableFallback() {
    const context = await browser.newContext();
    const page = await context.newPage();
    // Every unhandled rejection, across the retry's reload, as a coded
    // class only (`isHostedAuthRejectionClass`): the reason's name if it is
    // in `KNOWN_ERROR_NAMES`, else "unknown", and its auth SDK load code if
    // it is a known one, else "other"; never its message or a free name.
    await page.addInitScript(
        ({ names, codes }) => {
            window.addEventListener("unhandledrejection", (event) => {
                const reason = event.reason;
                const name = names.includes(reason?.name)
                    ? reason.name
                    : "unknown";
                const code = codes.includes(reason?.code)
                    ? reason.code
                    : "other";
                const seen = JSON.parse(
                    sessionStorage.getItem("verifierUnhandledRejections") ??
                        "[]",
                );
                seen.push(`${name}:${code}`);
                sessionStorage.setItem(
                    "verifierUnhandledRejections",
                    JSON.stringify(seen),
                );
            });
        },
        { names: KNOWN_ERROR_NAMES, codes: HOSTED_AUTH_REJECTION_CODES },
    );
    const rejectionClasses = () =>
        page.evaluate(() =>
            JSON.parse(
                sessionStorage.getItem("verifierUnhandledRejections") ?? "[]",
            ),
        );
    const assertNoUnhandledRejections = async (label) => {
        const classes = await rejectionClasses();
        if (classes.length)
            console.log(
                `FINDING: ${classes.length} unhandled rejection(s) while the auth SDK is unavailable (${label}): ${[...new Set(classes)].join(", ")}`,
            );
        assert.equal(
            classes.length,
            0,
            `${label}: no unhandled rejections while the auth SDK is unavailable`,
        );
    };
    try {
        await page.goto(base);
        await openSetup(page);
        assert.equal(
            await page.getByTestId("signin-google").isEnabled(),
            false,
            "sign-in must stay disabled while the SDK is unavailable",
        );
        await page.getByTestId("retry-signin-load").waitFor({ timeout: 30000 });
        assert.equal(
            await page
                .getByText("Clerk sign-in is not loaded", { exact: true })
                .count(),
            0,
        );
        await page.getByTestId("retry-signin-load").click();
        await page.getByTestId("retry-signin-load").waitFor({ timeout: 30000 });
        assert.equal(
            await page.getByTestId("signin-google").isEnabled(),
            false,
            "a retry without the SDK stays bounded and disabled",
        );
        await assertNoUnhandledRejections("setup");
        console.log(
            "PASS: SDK unavailable: bounded loading, retry control, sign-in disabled, no raw diagnostics, no unhandled rejections",
        );

        await page.goto(new URL("/settings", base).toString());
        await page.getByText("Account", { exact: true }).click();
        await page.getByTestId("account-signed-out").waitFor();
        await page.getByTestId("account-signin").click();
        await page.getByTestId("signin-google").waitFor();
        assert.equal(
            await page.getByTestId("signin-google").isEnabled(),
            false,
        );
        await page.getByTestId("retry-signin-load").waitFor({ timeout: 30000 });
        await assertNoUnhandledRejections("account");
        console.log(
            "PASS: SDK unavailable from Account: same bounded setup sign-in",
        );
    } finally {
        await context.close();
    }
}

try {
    await verifySdkUnavailableFallback();
    if (!(await authSdkLoads())) {
        console.log(
            "UNVERIFIED: real auth SDK scenarios (OAuth popup cancellation and retry, Account entry, popup-blocked message, script-load retry) need the auth SDK, which the verifier network guard refuses unless it is served from loopback; only the SDK-unavailable fallback was verified",
        );
        process.exitCode = REAL_AUTH_SDK_UNVERIFIED_EXIT;
    } else await runRealAuthSdkScenarios();
} finally {
    await browser.close();
}

/** The real auth SDK scenarios (need the SDK loaded from a loopback origin). */
async function runRealAuthSdkScenarios() {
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
}
