// Checks scripts/e2e-cloud.sh without a network, a device or a real APK: a
// stub `maestro` on PATH records its arguments and environment, and the
// script runs with --skip-build against a stub APK file.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repository = path.join(__dirname, "..");
const TEST_KEY = "test-cloud-key-not-a-secret";
const TEST_PROJECT = "proj_test";

// Every fixture directory, removed after each test.
const fixtureDirectories = [];

afterEach(() => {
    for (const directory of fixtureDirectories.splice(0)) {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

function createProject() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-cloud-test-"));
    fixtureDirectories.push(directory);
    const project = path.join(directory, "project");
    const bin = path.join(directory, "bin");
    const tmp = path.join(directory, "tmp");
    const calls = path.join(directory, "calls");
    fs.mkdirSync(path.join(project, "scripts"), { recursive: true });
    fs.mkdirSync(bin);
    fs.mkdirSync(tmp);
    fs.mkdirSync(calls);
    fs.copyFileSync(
        path.join(repository, "scripts", "e2e-cloud.sh"),
        path.join(project, "scripts", "e2e-cloud.sh"),
    );
    fs.chmodSync(path.join(project, "scripts", "e2e-cloud.sh"), 0o755);
    fs.cpSync(path.join(repository, "maestro"), path.join(project, "maestro"), {
        recursive: true,
    });
    fs.writeFileSync(path.join(project, "conduit-e2e-real.apk"), "stub apk");
    // The stub writes one JSON file per call: argv, environment and the
    // staged workspace (the last argument).
    const stub = path.join(bin, "maestro");
    fs.writeFileSync(
        stub,
        `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.E2E_CLOUD_TEST_CALLS;
const argv = process.argv.slice(2);
const workspace = argv[argv.length - 1];
let sections = [];
try {
    sections = fs.readdirSync(path.join(workspace, "tour", "sections")).sort();
} catch {}
fs.writeFileSync(
    path.join(dir, Date.now() + "-" + process.pid + ".json"),
    JSON.stringify({ argv, env: process.env, sections }),
);
if (process.env.E2E_CLOUD_TEST_FAIL_WITH) {
    console.log(process.env.E2E_CLOUD_TEST_FAIL_WITH);
    process.exit(1);
}
// Fail only the first call (the retry then succeeds).
if (
    process.env.E2E_CLOUD_TEST_FAIL_FIRST_WITH &&
    fs.readdirSync(dir).length === 1
) {
    console.log(process.env.E2E_CLOUD_TEST_FAIL_FIRST_WITH);
    process.exit(1);
}
console.log("stub maestro: upload finished");
`,
    );
    fs.chmodSync(stub, 0o755);
    return { project, bin, tmp, calls };
}

function run(fixture, args, env) {
    const result = spawnSync(
        "bash",
        [path.join(fixture.project, "scripts", "e2e-cloud.sh"), ...args],
        {
            cwd: fixture.project,
            encoding: "utf8",
            env: {
                PATH: `${fixture.bin}:${process.env.PATH}`,
                HOME: process.env.HOME,
                TMPDIR: fixture.tmp,
                E2E_CLOUD_TEST_CALLS: fixture.calls,
                ...env,
            },
        },
    );
    const calls = fs
        .readdirSync(fixture.calls)
        .map((name) =>
            JSON.parse(fs.readFileSync(path.join(fixture.calls, name), "utf8")),
        );
    return { ...result, output: result.stdout + result.stderr, calls };
}

describe("e2e-cloud.sh", () => {
    test("passes the key only as --api-key, never in the flows' environment", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
            MAESTRO_OTHER_TOKEN: "another-secret",
        });
        expect(result.status).toBe(0);
        expect(result.calls).toHaveLength(1);
        const [call] = result.calls;
        expect(call.argv[0]).toBe("cloud");
        expect(call.argv[call.argv.indexOf("--api-key") + 1]).toBe(TEST_KEY);
        expect(call.argv[call.argv.indexOf("--project-id") + 1]).toBe(
            TEST_PROJECT,
        );
        // Waits long enough for a queued release run (default 180 min).
        expect(call.argv[call.argv.indexOf("--timeout") + 1]).toBe("180");
        for (const name of [
            "MAESTRO_CLOUD_API_KEY",
            "CONDUIT_MAESTRO_CLOUD_API_KEY",
            "MAESTRO_CLOUD_PROJECT_ID",
            "CONDUIT_MAESTRO_CLOUD_PROJECT_ID",
            "MAESTRO_OTHER_TOKEN",
        ]) {
            expect(call.env).not.toHaveProperty(name);
        }
        expect(JSON.stringify(call.env)).not.toContain(TEST_KEY);
        // No `-e` value carries the key either.
        expect(
            call.argv.filter((_, i) => call.argv[i - 1] === "-e").join(" "),
        ).not.toContain(TEST_KEY);
        expect(result.output).not.toContain(TEST_KEY);
        expect(call.sections).toHaveLength(14);
    });

    test("prefers the CONDUIT_ key and removes both variables", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            CONDUIT_MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_API_KEY: "older-key",
            CONDUIT_MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
        });
        expect(result.status).toBe(0);
        const [call] = result.calls;
        expect(call.argv[call.argv.indexOf("--api-key") + 1]).toBe(TEST_KEY);
        expect(call.env).not.toHaveProperty("MAESTRO_CLOUD_API_KEY");
        expect(call.env).not.toHaveProperty("CONDUIT_MAESTRO_CLOUD_API_KEY");
    });

    test("does not leak the key under bash -x", () => {
        const fixture = createProject();
        const result = spawnSync(
            "bash",
            [
                "-x",
                path.join(fixture.project, "scripts", "e2e-cloud.sh"),
                "--android-real",
                "--skip-build",
            ],
            {
                cwd: fixture.project,
                encoding: "utf8",
                env: {
                    PATH: `${fixture.bin}:${process.env.PATH}`,
                    HOME: process.env.HOME,
                    TMPDIR: fixture.tmp,
                    E2E_CLOUD_TEST_CALLS: fixture.calls,
                    MAESTRO_CLOUD_API_KEY: TEST_KEY,
                    MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
                },
            },
        );
        expect(result.status).toBe(0);
        expect(result.stdout + result.stderr).not.toContain(TEST_KEY);
    });

    test("fails clearly without a key, before any upload", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
        });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("Missing Maestro Cloud API key");
        expect(result.calls).toHaveLength(0);
    });

    test("--help works without credentials", () => {
        const fixture = createProject();
        const result = run(fixture, ["--help"], {});
        expect(result.status).toBe(0);
        expect(result.stdout).toContain("Usage:");
        expect(result.calls).toHaveLength(0);
    });

    test("uploads only the tour sections the switches leave non-empty", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
            TOUR_SKIN: "classic-dark",
            TOUR_SKIP_PURCHASE: "1",
        });
        expect(result.status).toBe(0);
        expect(result.output).toContain("uploading 6 of 14 section flows");
        const [call] = result.calls;
        expect(call.sections).toHaveLength(6);
        expect(
            call.sections.every((name) => name.startsWith("classic-dark-")),
        ).toBe(true);
        expect(
            call.sections.some((name) => name.includes("cloud-active")),
        ).toBe(false);
        // The switches still reach the flows as `-e` values.
        expect(call.argv).toEqual(
            expect.arrayContaining([
                "TOUR_SKIN=classic-dark",
                "TOUR_SKIP_PURCHASE=1",
            ]),
        );
    });

    test("takes the Cloud wait from CONDUIT_CLOUD_WAIT_MINUTES", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
            CONDUIT_CLOUD_WAIT_MINUTES: "240",
        });
        expect(result.status).toBe(0);
        const [call] = result.calls;
        expect(call.argv[call.argv.indexOf("--timeout") + 1]).toBe("240");
    });

    test("rejects a wait that is not a positive number of minutes", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
            CONDUIT_CLOUD_WAIT_MINUTES: "3h",
        });
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("CONDUIT_CLOUD_WAIT_MINUTES");
        expect(result.calls).toHaveLength(0);
    });

    test("does not upload again after a wait timeout, and fails", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
            // Even with a status-fetch error earlier in the same output, a
            // wait timeout must not trigger a second upload.
            E2E_CLOUD_TEST_FAIL_WITH:
                "Failed to fetch the status of an upload x. Status code = 502\n" +
                "Waiting for flows to complete has timed out (180 minutes)",
        });
        expect(result.status).toBe(1);
        expect(result.calls).toHaveLength(1);
        expect(result.output).toContain("FAILED");
    });

    test("retries a transient status-fetch failure once", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
            E2E_CLOUD_TEST_FAIL_FIRST_WITH:
                "Failed to fetch the status of an upload x. Status code = 502",
        });
        expect(result.status).toBe(0);
        expect(result.calls).toHaveLength(2);
        expect(result.output).toContain("retrying");
        for (const call of result.calls) {
            expect(call.argv[call.argv.indexOf("--api-key") + 1]).toBe(
                TEST_KEY,
            );
            expect(call.argv[call.argv.indexOf("--timeout") + 1]).toBe("180");
        }
    }, 30000);

    test("caps the Cloud wait", () => {
        const fixture = createProject();
        const result = run(fixture, ["--android-real", "--skip-build"], {
            MAESTRO_CLOUD_API_KEY: TEST_KEY,
            MAESTRO_CLOUD_PROJECT_ID: TEST_PROJECT,
            CONDUIT_CLOUD_WAIT_MINUTES: "100000",
        });
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("at most 1440");
        expect(result.calls).toHaveLength(0);
    });
});
