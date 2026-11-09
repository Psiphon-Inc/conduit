/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
// Drives the installed @clerk/shared `loadClerkJsScript` (the real package
// entry, patched by patches/@clerk+shared+3.47.8.patch) in a jsdom document
// with a fake clock, and prints one JSON report of what each scenario
// observed. scripts/clerk-load-script-regression.test.js asserts on it.
//
// Usage: node scripts/clerk-load-script-regression.mjs --variant=cjs|esm
//
// The report holds only codes, booleans and counts: never the synthetic key,
// script URLs or error messages. Exit 0 means the report is complete; exit 2
// means the harness itself failed and prints `{ "harnessError": <label> }`.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SYNTHETIC_FRONTEND_API = "clerk.auth-sdk-repro.invalid";
const SYNTHETIC_PAGE_URL = "https://hosted-auth.auth-sdk-repro.invalid/";
const SYNTHETIC_PUBLISHABLE_KEY = `pk_test_${Buffer.from(`${SYNTHETIC_FRONTEND_API}$`).toString("base64")}`;
const KNOWN_CLERK_CODES = new Set([
    "failed_to_load_clerk_js",
    "failed_to_load_clerk_js_timeout",
]);
// The SDK's default 15000 ms scriptLoadTimeout plus margin. loadScript's
// retry backoff totals at most 7750 ms.
const FAKE_TICK_MS = 20_000;
const FAKED_TIMER_APIS = ["setTimeout", "clearTimeout", "setInterval", "clearInterval"];
const realSetImmediate = globalThis.setImmediate;

// `clerkBefore`: "ready" sets a loaded window.Clerk before the call;
// "existing-script-fails" inserts a `script[data-clerk-js-script]` and fails it
// after the call. `onScriptAppended` handles each script the SDK appends.
const SCENARIOS = [
    { name: "initial-script-failure", clerkBefore: "absent", onScriptAppended: "error" },
    { name: "existing-script-failure", clerkBefore: "existing-script-fails", onScriptAppended: "error" },
    { name: "already-ready", clerkBefore: "ready", onScriptAppended: "error" },
    { name: "new-script-ready", clerkBefore: "absent", onScriptAppended: "ready-then-load" },
    // Clerk becomes ready while the script never fires load or error.
    { name: "ready-without-script-settling", clerkBefore: "absent", onScriptAppended: "ready-only" },
    { name: "never-load-timeout", clerkBefore: "absent", onScriptAppended: "nothing" },
];

class HarnessError extends Error {
    constructor(label) {
        super(`Clerk load-script harness failed: ${label}`);
        this.label = label;
    }
}

/** Public-code-only label for a rejection reason. */
function clerkCodeLabel(reason) {
    if (reason !== null && typeof reason === "object" && typeof reason.code === "string") {
        return KNOWN_CLERK_CODES.has(reason.code) ? reason.code : "unknown-code";
    }
    return reason instanceof Error ? "error-without-code" : "non-error";
}

function hostnameOf(url) {
    try {
        return new URL(url).hostname;
    } catch {
        return "";
    }
}

function createReadyClerk() {
    return { load: () => Promise.resolve() };
}

/** Lets Node run its promise-rejection processing on real event-loop turns. */
async function flushRealMacrotasks() {
    await new Promise((resolve) => realSetImmediate(resolve));
    await new Promise((resolve) => realSetImmediate(resolve));
}

// While a scenario runs it owns every rejection event; anything else is stray.
const rejectionRouter = { active: null, strayUnhandledCount: 0 };
process.on("unhandledRejection", (reason) => {
    if (rejectionRouter.active) rejectionRouter.active.unhandledCodes.push(clerkCodeLabel(reason));
    else rejectionRouter.strayUnhandledCount += 1;
});
process.on("rejectionHandled", () => {
    if (rejectionRouter.active) rejectionRouter.active.rejectionHandledCount += 1;
});
// Report a label instead of a stack, which could carry a script URL.
process.on("uncaughtException", (error) => {
    process.stdout.write(`${JSON.stringify({ harnessError: `uncaught:${clerkCodeLabel(error)}` })}\n`);
    process.exit(2);
});

/**
 * A fresh jsdom document exposed as the `window`/`document` globals the SDK
 * reads. Without `resources`/`runScripts` jsdom never fetches a script, so
 * only the harness dispatches script events. The silent virtual console
 * cannot print URLs; its errors are counted.
 */
function installDocument({ JSDOM, VirtualConsole }, counters) {
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", () => {
        counters.jsdomErrorCount += 1;
    });
    const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
        url: SYNTHETIC_PAGE_URL,
        virtualConsole,
    });
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    return dom.window;
}

async function runScenario({ jsdom, FakeTimers }, loadClerkJsScript, scenario) {
    const counters = { jsdomErrorCount: 0 };
    const window = installDocument(jsdom, counters);
    if (scenario.clerkBefore === "ready") window.Clerk = createReadyClerk();
    let existingScript = null;
    if (scenario.clerkBefore === "existing-script-fails") {
        existingScript = window.document.createElement("script");
        existingScript.setAttribute("data-clerk-js-script", "");
        existingScript.src = `https://${SYNTHETIC_FRONTEND_API}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`;
        window.document.body.appendChild(existingScript);
    }

    const observed = { unhandledCodes: [], rejectionHandledCount: 0 };
    rejectionRouter.active = observed;
    let scriptAppendCount = 0;
    let scriptHostIsSynthetic = true;
    const observer = new window.MutationObserver((records) => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node.nodeName !== "SCRIPT" || !node.src) continue;
                scriptAppendCount += 1;
                scriptHostIsSynthetic &&= hostnameOf(node.src) === SYNTHETIC_FRONTEND_API;
                if (scenario.onScriptAppended === "error") {
                    node.dispatchEvent(new window.Event("error"));
                } else if (scenario.onScriptAppended === "ready-then-load") {
                    window.Clerk = createReadyClerk();
                    node.dispatchEvent(new window.Event("load"));
                } else if (scenario.onScriptAppended === "ready-only") {
                    window.Clerk = createReadyClerk();
                }
            }
        }
    });
    observer.observe(window.document.body, { childList: true });

    const clock = FakeTimers.withGlobal(globalThis).install({
        toFake: FAKED_TIMER_APIS,
        now: 0,
        loopLimit: 10_000,
    });
    let returned = { status: "pending" };
    let pendingFakeTimers = -1;
    try {
        // Handlers attach in the same step as the call, so the harness itself
        // never leaves the returned promise unhandled.
        loadClerkJsScript({ publishableKey: SYNTHETIC_PUBLISHABLE_KEY }).then(
            (value) => {
                returned = { status: "fulfilled", valueIsNull: value === null, settledAtFakeMs: clock.now };
            },
            (error) => {
                returned = { status: "rejected", code: clerkCodeLabel(error), settledAtFakeMs: clock.now };
            },
        );
        // The SDK attached its listener to the existing script synchronously.
        existingScript?.dispatchEvent(new window.Event("error"));
        await clock.tickAsync(FAKE_TICK_MS);
        await flushRealMacrotasks();
        pendingFakeTimers = clock.countTimers();
    } finally {
        observer.disconnect();
        clock.uninstall();
        await flushRealMacrotasks();
        rejectionRouter.active = null;
        delete window.Clerk;
        window.close();
    }
    return {
        name: scenario.name,
        scriptAppendCount,
        scriptHostIsSynthetic,
        returned,
        unhandledCodes: observed.unhandledCodes,
        rejectionHandledCount: observed.rejectionHandledCount,
        pendingFakeTimers,
        jsdomErrorCount: counters.jsdomErrorCount,
    };
}

async function main() {
    const variantMatch = /^--variant=(cjs|esm)$/.exec(process.argv[2] ?? "");
    if (!variantMatch || process.argv.length !== 3) throw new HarnessError("usage");
    const variant = variantMatch[1];
    if ([...process.execArgv, process.env.NODE_OPTIONS ?? ""].some((v) => v.includes("unhandled-rejections"))) {
        throw new HarnessError("unhandled-rejections-flag-set");
    }

    const repositoryRequire = createRequire(path.join(repository, "package.json"));
    const sdkPackageJsonPath = repositoryRequire.resolve("@clerk/shared/package.json");
    const sdkPackage = JSON.parse(fs.readFileSync(sdkPackageJsonPath, "utf8"));
    const jsdom = repositoryRequire("jsdom");
    const FakeTimers = repositoryRequire("@sinonjs/fake-timers");
    // A document must exist before the SDK modules evaluate.
    installDocument(jsdom, { jsdomErrorCount: 0 });

    let loadClerkJsScript;
    if (variant === "cjs") {
        // The `require` condition, as the web bundle reaches it through
        // @clerk/clerk-expo -> @clerk/clerk-react (CommonJS).
        loadClerkJsScript = repositoryRequire("@clerk/shared/loadClerkJsScript").loadClerkJsScript;
    } else {
        // The `import` condition: package.json exports["./*"].import.default.
        const pattern = sdkPackage.exports?.["./*"]?.import?.default;
        if (typeof pattern !== "string") throw new HarnessError("esm-export-missing");
        const entry = path.join(path.dirname(sdkPackageJsonPath), pattern.replace("*", "loadClerkJsScript"));
        loadClerkJsScript = (await import(pathToFileURL(entry).href)).loadClerkJsScript;
    }
    if (typeof loadClerkJsScript !== "function") throw new HarnessError(`${variant}-export-missing`);

    const scenarios = [];
    for (const scenario of SCENARIOS) {
        scenarios.push(await runScenario({ jsdom, FakeTimers }, loadClerkJsScript, scenario));
    }
    process.stdout.write(
        `${JSON.stringify({
            variant,
            sdkVersion: sdkPackage.version,
            scenarios,
            strayUnhandledCount: rejectionRouter.strayUnhandledCount,
        })}\n`,
    );
}

main().catch((error) => {
    process.stdout.write(
        `${JSON.stringify({ harnessError: error instanceof HarnessError ? error.label : clerkCodeLabel(error) })}\n`,
    );
    process.exitCode = 2;
});
