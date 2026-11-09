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
// Regression test for patches/@clerk+shared+3.47.8.patch.
//
// In @clerk/shared 3.47.8, `loadClerkJsScript` drops the promise from
// `loadScript(...).catch(() => { throw ClerkRuntimeError("failed_to_load_clerk_js") })`
// and returns only the 15 s readiness wait. When the Clerk JS script fails to
// load (the web hosted-auth path; clerk-expo passes `Clerk: null` on web),
// that coded rejection is never observed: an unhandled rejection. The patch
// races the readiness wait against the script load so the failure rejects
// the returned promise. A real script load still waits for readiness, and a
// script that never settles still times out.
//
// The child script runs the installed package (both export conditions) in
// its own Node process. Process-wide unhandled rejections are observable
// there, and there are no module mocks.
//
// Upgrading @clerk/shared: the version assertion below fails on purpose. Keep
// these behavioral checks. Run them against the unpatched new version: if they
// pass, delete the patch and update the version pin (and the attempt count, if
// the SDK's retry changed); otherwise regenerate the patch for the new version.
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const PATCHED_SDK_VERSION = "3.47.8";
// loadScript retries until `iterations <= 5` is false: six script attempts.
const SCRIPT_ATTEMPTS = 6;
// Smallest total loadScript backoff: (125 + 250 + 500 + 1000 + 2000) ms
// with no jitter.
const MIN_RETRY_BACKOFF_MS = 3875;
const SCRIPT_LOAD_TIMEOUT_MS = 15000;
// The readiness poll runs every 100 ms; allow a few polls, far below the timeout.
const READINESS_POLL_BOUND_MS = 1000;

function runHarness(variant) {
    const result = spawnSync(
        process.execPath,
        [path.join(__dirname, "clerk-load-script-regression.mjs"), `--variant=${variant}`],
        // An empty environment keeps NODE_OPTIONS (for example an
        // --unhandled-rejections mode) from changing what is observed.
        { encoding: "utf8", env: {}, timeout: 30000 },
    );
    expect({ status: result.status, stdout: result.stdout }).toMatchObject({ status: 0 });
    const report = JSON.parse(result.stdout);
    return {
        report,
        scenario: (name) => report.scenarios.find((scenario) => scenario.name === name),
    };
}

const cleanScenario = {
    scriptHostIsSynthetic: true,
    unhandledCodes: [],
    rejectionHandledCount: 0,
    pendingFakeTimers: 0,
    jsdomErrorCount: 0,
};

describe.each(["cjs", "esm"])("installed @clerk/shared loadClerkJsScript (%s entry)", (variant) => {
    let harness;
    beforeAll(() => {
        harness = runHarness(variant);
    }, 60000);

    it("is the patched SDK version", () => {
        expect(harness.report).toMatchObject({
            variant,
            sdkVersion: PATCHED_SDK_VERSION,
            strayUnhandledCount: 0,
        });
    });

    it("rejects the returned promise when every script attempt fails, leaving no unhandled rejection", () => {
        const scenario = harness.scenario("initial-script-failure");
        expect(scenario).toMatchObject({
            ...cleanScenario,
            scriptAppendCount: SCRIPT_ATTEMPTS,
            returned: { status: "rejected", code: "failed_to_load_clerk_js" },
        });
        // After the real retry loop, before the readiness timeout.
        expect(scenario.returned.settledAtFakeMs).toBeGreaterThanOrEqual(MIN_RETRY_BACKOFF_MS);
        expect(scenario.returned.settledAtFakeMs).toBeLessThan(SCRIPT_LOAD_TIMEOUT_MS);
    });

    it("rejects the same way when an existing Clerk script fails first", () => {
        const scenario = harness.scenario("existing-script-failure");
        expect(scenario).toMatchObject({
            ...cleanScenario,
            scriptAppendCount: SCRIPT_ATTEMPTS,
            returned: { status: "rejected", code: "failed_to_load_clerk_js" },
        });
        expect(scenario.returned.settledAtFakeMs).toBeLessThan(SCRIPT_LOAD_TIMEOUT_MS);
    });

    it("resolves without a script when Clerk is already loaded", () => {
        expect(harness.scenario("already-ready")).toMatchObject({
            ...cleanScenario,
            scriptAppendCount: 0,
            returned: { status: "fulfilled", valueIsNull: true },
        });
    });

    it("resolves once a loaded script makes Clerk ready", () => {
        expect(harness.scenario("new-script-ready")).toMatchObject({
            ...cleanScenario,
            scriptAppendCount: 1,
            returned: { status: "fulfilled", valueIsNull: true },
        });
    });

    it("resolves on readiness even when the script never fires load or error", () => {
        const scenario = harness.scenario("ready-without-script-settling");
        expect(scenario).toMatchObject({
            ...cleanScenario,
            scriptAppendCount: 1,
            returned: { status: "fulfilled", valueIsNull: true },
        });
        // Found by the SDK's readiness poll, not by the script or the timeout.
        expect(scenario.returned.settledAtFakeMs).toBeLessThanOrEqual(READINESS_POLL_BOUND_MS);
    });

    it("still times out when the script never settles", () => {
        const scenario = harness.scenario("never-load-timeout");
        expect(scenario).toMatchObject({
            ...cleanScenario,
            scriptAppendCount: 1,
            returned: { status: "rejected", code: "failed_to_load_clerk_js_timeout" },
        });
        expect(scenario.returned.settledAtFakeMs).toBeGreaterThanOrEqual(SCRIPT_LOAD_TIMEOUT_MS);
    });
});
