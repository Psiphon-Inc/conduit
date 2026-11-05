import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";

/**
 * Typical standalone durations (seconds) on a warm laptop, used to start the
 * slowest verifiers first when no earlier timings are available. Unknown
 * verifiers count as slow so new, unmeasured ones are not left to the end.
 */
export const VERIFIER_DURATION_HINTS = {
    "verify-pairing.mjs": 300,
    "verify-home.mjs": 270,
    "verify-ryve.mjs": 200,
    "verify-dashboard.mjs": 160,
    "verify-onboarding.mjs": 160,
    "verify-account.mjs": 160,
    "verify-settings.mjs": 80,
    "verify-quiet-hours.mjs": 70,
    "verify-cloud-setup.mjs": 65,
    "verify-ux-foundations.mjs": 60,
    "verify-hosted-auth.web.mjs": 45,
    "verify-navigation.mjs": 40,
    "verify-skins.mjs": 30,
    "verify-hosted-promotion.mjs": 30,
};
const UNKNOWN_DURATION = 600;

/**
 * Longest-first order for `names`: earlier measured seconds (`previous`,
 * e.g. the last report's verifier timings) win over the static hints. Ties
 * keep alphabetical order so the schedule is deterministic.
 */
export function scheduleLongestFirst(
    names,
    previous = {},
    hints = VERIFIER_DURATION_HINTS,
) {
    const expected = (name) =>
        previous[name] ?? hints[name] ?? UNKNOWN_DURATION;
    return [...names].sort(
        (a, b) => expected(b) - expected(a) || a.localeCompare(b),
    );
}

/**
 * Runs `tasks` (in the given order) with at most `concurrency` at a time;
 * `run(task)` returns a promise. Resolves to the results in input order.
 */
export async function runPool(tasks, concurrency, run) {
    const limit = Math.max(1, Math.floor(concurrency) || 1);
    const results = new Array(tasks.length);
    let next = 0;
    async function worker() {
        while (next < tasks.length) {
            const index = next++;
            results[index] = await run(tasks[index], index);
        }
    }
    await Promise.all(
        Array.from({ length: Math.min(limit, tasks.length) }, worker),
    );
    return results;
}

/**
 * Spawns `node <argv>` with its stdout and stderr captured in memory (for the
 * summary) and written, in that order, to `logPath` when it exits — the same
 * log layout as the sequential runner. Nothing is printed to the parent's
 * stdout, so parallel children never interleave there.
 */
export function runNodeScript({ argv, cwd, env, logPath }) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, argv, {
            cwd,
            env,
            stdio: ["ignore", "pipe", "pipe"],
        });
        const stdout = [];
        const stderr = [];
        child.stdout.on("data", (chunk) => stdout.push(chunk));
        child.stderr.on("data", (chunk) => stderr.push(chunk));
        let finished = false;
        const finish = (status, error) => {
            if (finished) return;
            finished = true;
            const out = Buffer.concat(stdout).toString("utf8");
            const err =
                Buffer.concat(stderr).toString("utf8") +
                (error ? `\n${error.stack ?? error.message}` : "");
            const log = createWriteStream(logPath);
            log.end(`${out}\n${err}`, () =>
                resolve({ status, stdout: out, stderr: err }),
            );
        };
        child.on("error", (error) => finish(null, error));
        child.on("close", (code, signal) =>
            finish(code ?? (signal ? null : 1)),
        );
    });
}
