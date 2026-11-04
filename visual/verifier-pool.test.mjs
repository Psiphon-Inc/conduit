// Pins the web gate's verifier scheduling (`verifier-pool.mjs`):
//   node --test visual/verifier-pool.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
    runNodeScript,
    runPool,
    scheduleLongestFirst,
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

test("a child's stdout then stderr land in its own log; the exit code is kept", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verifier-pool-"));
    const logPath = join(dir, "child.log");
    const run = await runNodeScript({
        argv: [
            "-e",
            "console.log('out line'); console.error('err line'); process.exit(3)",
        ],
        cwd: dir,
        env: process.env,
        logPath,
    });
    assert.equal(run.status, 3);
    assert.equal(run.stdout.trim(), "out line");
    assert.equal(run.stderr.trim(), "err line");
    assert.equal(readFileSync(logPath, "utf8"), "out line\n\nerr line\n");
    rmSync(dir, { recursive: true, force: true });
});
