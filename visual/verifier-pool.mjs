import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

import {
    describeVerifierSummary,
    summarizeVerifierOutput,
} from "./evidence-text-redaction.mjs";

/**
 * The `NODE_OPTIONS` value that preloads `modulePath` (absolute) into a
 * child Node process: `--import=<file URL>`. A file URL percent-encodes
 * spaces, double quotes, `#`, `?`, `%` and non-ASCII characters, so Node's
 * NODE_OPTIONS splitting (on spaces, with `"` and `\` escapes; no shell is
 * involved) sees exactly one option and the ESM loader gets the exact path.
 * A path with a backslash cannot be imported as ESM at all (the loader
 * refuses an encoded `\`), so it is refused here.
 */
export function nodeOptionsImporting(modulePath) {
    if (!isAbsolute(modulePath) || modulePath.includes("\\"))
        throw new Error(
            "nodeOptionsImporting: the module path must be absolute, without backslashes",
        );
    const href = pathToFileURL(modulePath).href;
    if (/[\s"\\]/.test(href))
        throw new Error(
            "nodeOptionsImporting: the module path cannot be represented",
        );
    return `--import=${href}`;
}

/** Variables a child verifier inherits from its parent (nothing else). */
export const VERIFIER_ENVIRONMENT_ALLOWLIST = Object.freeze([
    "PATH",
    "HOME",
    "TMPDIR",
    "LANG",
    "PLAYWRIGHT_BROWSERS_PATH",
    "CONDUIT_WEB_URL",
    "CONDUIT_GATE_RUN",
    "CONDUIT_APP_SOURCE_ROOT",
]);

/**
 * The environment of a child verifier: the non-empty
 * `VERIFIER_ENVIRONMENT_ALLOWLIST` variables of `parentEnv` (no
 * credentials, no inherited NODE_OPTIONS) and `NODE_OPTIONS` preloading
 * only `preloadPath` (the network guard).
 */
export function verifierChildEnvironment(parentEnv, preloadPath) {
    const env = {};
    for (const name of VERIFIER_ENVIRONMENT_ALLOWLIST)
        if (parentEnv[name]) env[name] = parentEnv[name];
    env.NODE_OPTIONS = nodeOptionsImporting(preloadPath);
    return env;
}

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

/** The most output kept in memory per child stream; the rest is counted only. */
export const MAX_CAPTURED_BYTES = 8 * 1024 * 1024;

/** Collects a stream up to `MAX_CAPTURED_BYTES`; returns `() => { text, bytes, truncated }`. */
function boundedCapture(stream, keep = true) {
    const chunks = [];
    let kept = 0;
    let bytes = 0;
    stream.on("data", (chunk) => {
        bytes += chunk.length;
        if (!keep || kept >= MAX_CAPTURED_BYTES) return;
        const part = chunk.subarray(0, MAX_CAPTURED_BYTES - kept);
        chunks.push(part);
        kept += part.length;
    });
    return () => ({
        text: Buffer.concat(chunks).toString("utf8"),
        bytes,
        truncated: bytes > kept,
    });
}

/** How long a child's pipes may stay open after it exits before they count as held. */
export const PIPE_CLOSE_GRACE_MS = 1000;

/**
 * Waits for `child` to finish, bounded. On the leader's `exit` (not
 * `close`, which a process holding its pipes can delay forever): with
 * `group`, any process still in its process group is a survivor and the
 * whole group gets SIGKILL; an error other than ESRCH from the group probe
 * means emptiness cannot be proven (`groupUnprovable`). Then the pipes get
 * `PIPE_CLOSE_GRACE_MS` to close; if something outside the group still
 * holds them, they are destroyed and `pipesHeld` is set. Resolves to
 * `{ status, signal, spawnFailed, survivors, groupUnprovable, pipesHeld }`.
 * Callers must treat any of the last four as a failed run whatever the exit
 * status (`isCleanRun`).
 */
/** Process groups of supervised children still running (killed if this process exits first). */
const runningGroups = new Set();
let killGroupsOnExit = false;

function superviseChild(child, { group }) {
    if (group && child.pid) {
        runningGroups.add(child.pid);
        if (!killGroupsOnExit) {
            killGroupsOnExit = true;
            // If this process exits (or crashes) while children run, their
            // own groups go with it: only groups this module started.
            process.once("exit", () => {
                for (const pid of runningGroups)
                    try {
                        process.kill(-pid, "SIGKILL");
                    } catch {
                        // Already gone.
                    }
            });
        }
    }
    return new Promise((resolve) => {
        const result = {
            status: null,
            signal: null,
            spawnFailed: false,
            survivors: false,
            groupUnprovable: false,
            pipesHeld: false,
        };
        let exited = false;
        let settled = false;
        let timer = null;
        const settle = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
        };
        child.on("error", () => {
            result.spawnFailed = true;
            if (!exited) settle();
        });
        child.on("exit", (code, signal) => {
            exited = true;
            result.status = code;
            result.signal = signal;
            runningGroups.delete(child.pid);
            if (group && child.pid)
                try {
                    process.kill(-child.pid, 0);
                    result.survivors = true;
                    try {
                        process.kill(-child.pid, "SIGKILL");
                    } catch {
                        // Gone meanwhile; the survivor is still reported.
                    }
                } catch (error) {
                    if (error?.code !== "ESRCH") result.groupUnprovable = true;
                }
            timer = setTimeout(() => {
                result.pipesHeld = true;
                child.stdout?.destroy();
                child.stderr?.destroy();
                settle();
            }, PIPE_CLOSE_GRACE_MS);
        });
        child.on("close", () => {
            if (exited) settle();
        });
    });
}

/**
 * Whether a supervised run ended cleanly: it spawned, nothing was left in
 * its process group, the group was provably empty and its pipes closed.
 * The exit status is judged separately by each caller.
 */
export function isCleanRun(result) {
    return (
        !result.spawnFailed &&
        !result.survivors &&
        !result.groupUnprovable &&
        !result.pipesHeld
    );
}

/**
 * Runs `command args` in its own process group with all output discarded
 * (only byte counts are kept: a build or sweep can print target-controlled
 * text), supervised by `superviseChild`. Resolves to `{ status, signal,
 * outputBytes, survivors, groupUnprovable, pipesHeld, spawnFailed, clean }`;
 * `clean` is true only for exit 0 with no survivor, a provably empty group
 * and closed pipes. Nothing is printed. A process that leaves the group
 * (setsid) and does not hold the pipes is not seen at all: containing those
 * is the host's job (a separate container per phase, removed before the
 * next one starts), never this check's.
 */
export async function runChildCoded({ command, args, cwd, env }) {
    const child = spawn(command, args, {
        cwd,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
    });
    const out = boundedCapture(child.stdout, false);
    const err = boundedCapture(child.stderr, false);
    const result = await superviseChild(child, { group: true });
    return {
        ...result,
        outputBytes: out().bytes + err().bytes,
        clean: result.status === 0 && isCleanRun(result),
    };
}

/**
 * Spawns `node <argv>` in its own process group with its stdout and stderr
 * captured in memory (supervised by `superviseChild`: a survivor in the
 * group, an unprovable group or held pipes make the run fail with a coded
 * failure and no exit status; bounded even when pipes are held) and,
 * when it exits, resolves to `{ status, verdicts, codes, failure }`
 * (each stream kept up to `MAX_CAPTURED_BYTES`; `truncated` when more came)
 * (`summarizeVerifierOutput`: verdict counts, allowlisted finding codes and
 * a coded failure kind). Only those are written to `logPath`; raw child
 * output (result text, page console text, error messages, stacks) is never
 * persisted or printed. Nothing goes to the parent's stdout, so parallel
 * children never interleave there.
 */
export async function runNodeScript({ argv, cwd, env, logPath }) {
    const child = spawn(process.execPath, argv, {
        cwd,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = boundedCapture(child.stdout);
    const stderr = boundedCapture(child.stderr);
    const run = await superviseChild(child, { group: true });
    const captured = [stdout(), stderr()];
    const summary = summarizeVerifierOutput(captured[0].text, captured[1].text);
    if (captured.some((stream) => stream.truncated)) summary.truncated = true;
    // Any supervision fault makes the result untrusted: no exit status is
    // kept (so the run fails), and the fault replaces the failure kind.
    const fault = run.spawnFailed
        ? "SpawnError"
        : run.survivors
          ? "ProcessGroupSurvivor"
          : run.groupUnprovable
            ? "ProcessGroupUnprovable"
            : run.pipesHeld
              ? "PipesHeld"
              : null;
    if (fault) summary.failure = fault;
    const status = fault ? null : (run.status ?? null);
    const lines = [
        `exit ${status}`,
        `results ${describeVerifierSummary(summary)}`,
        ...(summary.failure ? [`failure ${summary.failure}`] : []),
        ...(summary.truncated ? ["output truncated (counted only)"] : []),
        "(raw output is not kept: rerun this verifier on its own to see it)",
    ];
    await new Promise((resolve) =>
        createWriteStream(logPath).end(`${lines.join("\n")}\n`, resolve),
    );
    return { status, ...summary };
}
