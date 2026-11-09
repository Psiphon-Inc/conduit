// Pins the web gate's verifier scheduling, coded child logs and the child
// verifier environment (`verifier-pool.mjs`), including a real child
// process loading a guard preload from an awkward path:
//   node --test visual/verifier-pool.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
    MAX_CAPTURED_BYTES,
    PIPE_CLOSE_GRACE_MS,
    nodeOptionsImporting,
    runChildCoded,
    runNodeScript,
    runPool,
    scheduleLongestFirst,
    verifierChildEnvironment,
} from "./verifier-pool.mjs";

test("longest first: previous timings beat hints; unknown verifiers go early; ties alphabetical", () => {
    const hints = { "a.mjs": 10, "b.mjs": 300, "c.mjs": 10 };
    assert.deepEqual(
        scheduleLongestFirst(["a.mjs", "b.mjs", "c.mjs", "new.mjs"], {}, hints),
        ["new.mjs", "b.mjs", "a.mjs", "c.mjs"],
    );
    assert.deepEqual(
        scheduleLongestFirst(
            ["a.mjs", "b.mjs", "c.mjs"],
            { "a.mjs": 900 },
            hints,
        ),
        ["a.mjs", "b.mjs", "c.mjs"],
    );
});

test("the pool never exceeds its limit and returns results in input order", async () => {
    let running = 0;
    let peak = 0;
    const delays = [30, 5, 20, 1, 15, 2];
    const results = await runPool(delays, 3, async (delay, index) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, delay));
        running--;
        return index;
    });
    assert.equal(peak, 3);
    assert.deepEqual(results, [0, 1, 2, 3, 4, 5]);
});

test("concurrency 1 runs tasks strictly one after another, in order", async () => {
    const events = [];
    await runPool(["x", "y", "z"], 1, async (name) => {
        events.push(`start ${name}`);
        await new Promise((resolve) => setTimeout(resolve, 2));
        events.push(`end ${name}`);
    });
    assert.deepEqual(events, [
        "start x",
        "end x",
        "start y",
        "end y",
        "start z",
        "end z",
    ]);
});

test("a child's log keeps its exit code and coded results only, never raw output or result text", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verifier-pool-"));
    try {
        const logPath = join(dir, "child.log");
        const run = await runNodeScript({
            argv: [
                "-e",
                [
                    "console.log('PASS: synthetic check at http://127.0.0.1:1/x?code=qzxwvutrnmlkjhgf');",
                    "console.log('page console: raw-private-console-text');",
                    "const e = new TypeError('raw-private-error-message'); console.error(e.stack);",
                    "process.exit(3)",
                ].join(" "),
            ],
            cwd: dir,
            env: { PATH: process.env.PATH },
            logPath,
        });
        assert.equal(run.status, 3);
        assert.equal(run.verdicts.PASS, 1);
        assert.equal(run.failure, "TypeError");
        const log = readFileSync(logPath, "utf8");
        assert.match(log, /^exit 3\nresults PASS 1\nfailure TypeError\n/);
        for (const raw of [
            "synthetic check",
            "qzxwvutrnmlkjhgf",
            "raw-private-console-text",
            "raw-private-error-message",
        ]) {
            assert.equal(log.includes(raw), false, raw);
            assert.equal(JSON.stringify(run).includes(raw), false, raw);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

describe("child verifier environment and the guard preload (NODE_OPTIONS)", () => {
    // A preload path with spaces, both quote kinds, #, ?, % and non-ASCII:
    // it must reach Node as one --import option. (A backslash cannot be
    // imported as ESM at all: refused, see below.)
    const scratch = mkdtempSync(join(tmpdir(), "verifier-env-"));
    after(() => rmSync(scratch, { recursive: true, force: true }));
    const awkward = join(scratch, `guard dir "dq" 'sq' #h ?q %20 é漢 ;$(x)`);
    mkdirSync(awkward);
    const preload = join(awkward, "synthetic preload.mjs");
    writeFileSync(
        preload,
        'globalThis.syntheticPreloaded = true; process.stdout.write("PRELOADED\\n");\n',
    );

    test("nodeOptionsImporting gives one --import=<file URL> option with nothing to split or unquote", () => {
        const value = nodeOptionsImporting(preload);
        assert.match(value, /^--import=file:\/\/\S+$/);
        assert.equal(/["\\\s]/.test(value.slice("--import=".length)), false);
        assert.equal(fileURLToPath(value.slice("--import=".length)), preload);
        assert.throws(() => nodeOptionsImporting("relative/preload.mjs"));
        assert.throws(() =>
            nodeOptionsImporting(join(scratch, "back\\slash.mjs")),
        );
    });

    test("a real child process loads the awkward preload exactly once and gets only the allowlisted environment", () => {
        const env = verifierChildEnvironment(
            {
                PATH: process.env.PATH,
                HOME: scratch,
                TMPDIR: scratch,
                LANG: "en_US.UTF-8",
                NODE_OPTIONS: "--require=/nonexistent/synthetic-inherited.cjs",
                SYNTHETIC_SECRET_TOKEN: "synthetic-secret-value",
                CONDUIT_WEB_URL: "http://127.0.0.1:1",
                EMPTY_ONE: "",
            },
            preload,
        );
        assert.deepEqual(Object.keys(env).sort(), [
            "CONDUIT_WEB_URL",
            "HOME",
            "LANG",
            "NODE_OPTIONS",
            "PATH",
            "TMPDIR",
        ]);
        const run = spawnSync(
            process.execPath,
            [
                "-e",
                "console.log(JSON.stringify({ preloaded: globalThis.syntheticPreloaded === true, keys: Object.keys(process.env).sort(), nodeOptions: process.env.NODE_OPTIONS }))",
            ],
            { cwd: scratch, encoding: "utf8", env },
        );
        assert.equal(run.status, 0, run.stderr);
        const [first, second] = run.stdout.trim().split("\n");
        assert.equal(first, "PRELOADED");
        const seen = JSON.parse(second);
        assert.equal(seen.preloaded, true);
        assert.equal(seen.nodeOptions, nodeOptionsImporting(preload));
        assert.equal(seen.keys.includes("SYNTHETIC_SECRET_TOKEN"), false);
        assert.equal(run.stdout.includes("synthetic-inherited"), false);
    });

    test("the old raw-path form fails for the same path (why the file URL is needed)", () => {
        const run = spawnSync(process.execPath, ["-e", "0"], {
            cwd: scratch,
            encoding: "utf8",
            env: {
                PATH: process.env.PATH,
                NODE_OPTIONS: `--import=${preload}`,
            },
        });
        assert.notEqual(run.status, 0);
    });
});

describe("coded child processes (builds and the sweep under the gate)", () => {
    const CANARY = "SyntheticCanaryQv7kZr2mLp9xWt4n";

    test("output is discarded (counted only) and a crash with a canary message leaks nothing", async () => {
        const result = await runChildCoded({
            command: process.execPath,
            args: [
                "-e",
                `console.log("${CANARY}"); console.error("${CANARY}"); throw new Error("${CANARY}");`,
            ],
            cwd: tmpdir(),
            env: { PATH: process.env.PATH },
        });
        assert.equal(result.status, 1);
        assert.equal(result.survivors, false);
        assert.ok(result.outputBytes > CANARY.length * 3);
        assert.equal(JSON.stringify(result).includes(CANARY), false);
    });

    test("a background process left in the child's group is detected and killed", async () => {
        const result = await runChildCoded({
            command: process.execPath,
            args: [
                "-e",
                'require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" }).unref();',
            ],
            cwd: tmpdir(),
            env: { PATH: process.env.PATH },
        });
        assert.equal(result.status, 0);
        assert.equal(result.survivors, true);
        assert.equal(result.clean, false);
    });

    test("review r8 repro: a same-group worker holding the INHERITED pipes is seen at the leader's exit and killed before it acts", async () => {
        const dir = mkdtempSync(join(tmpdir(), "inherited-pipes-"));
        try {
            const marker = join(dir, "worker-acted");
            const background = `setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(marker)}, "synthetic"), 300);`;
            const result = await runChildCoded({
                command: process.execPath,
                args: [
                    "-e",
                    `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(background)}], { stdio: "inherit", env: process.env }).unref();`,
                ],
                cwd: dir,
                env: { PATH: process.env.PATH },
            });
            assert.equal(result.status, 0);
            assert.equal(result.survivors, true);
            assert.equal(result.clean, false);
            await new Promise((resolve) => setTimeout(resolve, 500));
            assert.equal(existsSync(marker), false, "killed before it acted");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test("review r8 repro: a DETACHED process holding the pipes makes the run return within the grace period as pipesHeld", async () => {
        const dir = mkdtempSync(join(tmpdir(), "detached-pipes-"));
        const pidFile = join(dir, "holder.pid");
        try {
            const holder = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 5000);`;
            const started = Date.now();
            const result = await runChildCoded({
                command: process.execPath,
                args: [
                    "-e",
                    `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(holder)}], { detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref();`,
                ],
                cwd: dir,
                env: { PATH: process.env.PATH },
            });
            const elapsed = Date.now() - started;
            assert.equal(result.status, 0);
            assert.equal(
                result.survivors,
                false,
                "not in the group: the host's boundary, not this check",
            );
            assert.equal(result.pipesHeld, true);
            assert.equal(result.clean, false);
            assert.ok(
                elapsed < PIPE_CLOSE_GRACE_MS + 1500,
                `bounded (${elapsed} ms)`,
            );
        } finally {
            // Clean up our own synthetic holder.
            if (existsSync(pidFile))
                try {
                    process.kill(
                        Number(readFileSync(pidFile, "utf8")),
                        "SIGKILL",
                    );
                } catch {
                    // Already gone.
                }
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test("a clean child is clean; a verifier whose pipes are held is reported failed (exit unknown)", async () => {
        const clean = await runChildCoded({
            command: process.execPath,
            args: ["-e", "0"],
            cwd: tmpdir(),
            env: { PATH: process.env.PATH },
        });
        assert.deepEqual(
            [
                clean.status,
                clean.survivors,
                clean.groupUnprovable,
                clean.pipesHeld,
                clean.clean,
            ],
            [0, false, false, false, true],
        );
        const dir = mkdtempSync(join(tmpdir(), "verifier-pipes-"));
        const pidFile = join(dir, "holder.pid");
        try {
            const holder = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 5000);`;
            const run = await runNodeScript({
                argv: [
                    "-e",
                    `console.log("PASS: synthetic"); require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(holder)}], { detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref();`,
                ],
                cwd: dir,
                env: { PATH: process.env.PATH },
                logPath: join(dir, "held.log"),
            });
            assert.equal(run.status, null);
            assert.equal(run.failure, "PipesHeld");
        } finally {
            if (existsSync(pidFile))
                try {
                    process.kill(
                        Number(readFileSync(pidFile, "utf8")),
                        "SIGKILL",
                    );
                } catch {
                    // Already gone.
                }
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test("verifier output kept in memory is bounded; the excess is counted and marked", async () => {
        const dir = mkdtempSync(join(tmpdir(), "verifier-pool-bound-"));
        try {
            const run = await runNodeScript({
                argv: [
                    "-e",
                    `process.stdout.write("x".repeat(${MAX_CAPTURED_BYTES + 1024}) + "\\nPASS: late\\n")`,
                ],
                cwd: dir,
                env: { PATH: process.env.PATH },
                logPath: join(dir, "bound.log"),
            });
            assert.equal(run.truncated, true);
            assert.equal(
                run.verdicts.PASS,
                0,
                "lines past the bound are not read",
            );
            assert.match(
                readFileSync(join(dir, "bound.log"), "utf8"),
                /output truncated/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("review r9 repro: the verifier pool runs each verifier in its own supervised group and fails every supervision fault", () => {
    const poolRun = async (code) => {
        const dir = mkdtempSync(join(tmpdir(), "pool-caller-"));
        const run = await runNodeScript({
            argv: ["-e", code],
            cwd: dir,
            env: { PATH: process.env.PATH },
            logPath: join(dir, "verifier.log"),
        });
        return {
            dir,
            run,
            log: readFileSync(join(dir, "verifier.log"), "utf8"),
        };
    };

    for (const [name, stdio] of [
        ["inherited pipes", '"inherit"'],
        ["ignored stdio", '"ignore"'],
    ])
        test(`a same-group worker with ${name} is a survivor: no exit status, coded failure, killed before it acts`, async () => {
            const markerDir = mkdtempSync(join(tmpdir(), "pool-marker-"));
            const marker = join(markerDir, "worker-acted");
            const worker = `setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(marker)}, "synthetic"), 300);`;
            try {
                const { dir, run, log } = await poolRun(
                    `console.log("PASS: synthetic"); require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(worker)}], { stdio: ${stdio}, env: process.env }).unref();`,
                );
                assert.equal(run.status, null);
                assert.equal(run.failure, "ProcessGroupSurvivor");
                assert.match(
                    log,
                    /^exit null\nresults PASS 1\nfailure ProcessGroupSurvivor\n/,
                );
                await new Promise((resolve) => setTimeout(resolve, 500));
                assert.equal(
                    existsSync(marker),
                    false,
                    "killed before it acted",
                );
                rmSync(dir, { recursive: true, force: true });
            } finally {
                rmSync(markerDir, { recursive: true, force: true });
            }
        });

    test("a group that cannot be proven empty (probe error other than ESRCH) fails the verifier", async () => {
        const original = process.kill;
        process.kill = (pid, signal) => {
            if (pid < 0 && signal === 0)
                throw Object.assign(new Error("synthetic"), { code: "EPERM" });
            return original.call(process, pid, signal);
        };
        try {
            const { dir, run } = await poolRun(
                'console.log("PASS: synthetic");',
            );
            assert.deepEqual(
                [run.status, run.failure],
                [null, "ProcessGroupUnprovable"],
            );
            rmSync(dir, { recursive: true, force: true });
        } finally {
            process.kill = original;
        }
    });

    test("with a clean lifecycle, exit codes are kept: hosted-auth exit 3 and a coded FINDING exit 1", async () => {
        const unverified = await poolRun(
            'console.log("UNVERIFIED: synthetic"); process.exitCode = 3;',
        );
        assert.deepEqual(
            [unverified.run.status, unverified.run.failure],
            [3, null],
        );
        const finding = await poolRun(
            'console.log("FINDING: 1 unhandled rejection(s) (synthetic): ClerkRuntimeError:failed_to_load_clerk_js"); process.exitCode = 1;',
        );
        assert.equal(finding.run.status, 1);
        assert.deepEqual(finding.run.codes, [
            "ClerkRuntimeError:failed_to_load_clerk_js",
        ]);
        for (const { dir } of [unverified, finding])
            rmSync(dir, { recursive: true, force: true });
    });
});
