// `node --test visual/web-acceptance-coverage.test.mjs`: the web acceptance
// run is classified from planned vs COMPLETED units of work before any
// report is written; the gate trusts a report only for its own invocation
// and recomputes the verdict; the sweep entrypoint refuses replays and
// unknown options and reports aborted work as failed and partial with coded
// diagnostics only. No browser runs: the entrypoint tests stop at refusals
// or at a browser launch that cannot start (an empty browsers folder and no
// network in the sandbox). Synthetic values and canaries only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
    WAIVABLE_VERIFIER,
    WEB_ACCEPTANCE_SECTIONS,
    classifyWebAcceptanceRun,
    planWebAcceptanceUnits,
    verifyGateAcceptanceReport,
} from "./web-acceptance-coverage.mjs";
import { writeAcceptanceReport } from "./web-acceptance-report.mjs";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "acceptance-coverage-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const CANARY = "SyntheticCanaryQv7kZr2mLp9xWt4n";

const PLAN = {
    screenIds: ["home", "settings"],
    resizeScreenIds: ["settings"],
    widths: [320, 1440],
    skins: ["current", "classic-dark"],
    sections: [...WEB_ACCEPTANCE_SECTIONS],
};
const ALL_UNITS = planWebAcceptanceUnits(PLAN);
const ALL = ["verify-home.mjs", WAIVABLE_VERIFIER, "verify-onboarding.mjs"];
const executed = (script, exitCode) => ({ script, executed: true, exitCode });
const allPassing = ALL.map((script) => executed(script, 0));
const unitChecks = (units, checks = 3) =>
    units.map((unit) => ({ unit, checks }));
const sweep = (overrides = {}) => ({
    allUnits: ALL_UNITS,
    plannedUnits: ALL_UNITS,
    completedUnits: ALL_UNITS,
    unitChecks: unitChecks(ALL_UNITS),
    checks: 120,
    failedChecks: 0,
    ...overrides,
});
const classify = (overrides = {}) =>
    classifyWebAcceptanceRun({
        sweep: sweep(overrides.sweep),
        verifiers: { all: ALL, planned: ALL, results: allPassing },
        ...overrides,
        ...(overrides.sweep ? { sweep: sweep(overrides.sweep) } : {}),
    });

describe("planWebAcceptanceUnits", () => {
    test("one unit per audit, in run order; a scope plans fewer", () => {
        assert.equal(ALL_UNITS.length, 2 * 2 * 2 + 2 * 3 + 2 * 2 + 1 + 2);
        assert.deepEqual(ALL_UNITS.slice(0, 2), [
            "screens:home:320:current",
            "screens:home:320:classic-dark",
        ]);
        assert.deepEqual(
            planWebAcceptanceUnits({ ...PLAN, sections: ["history"] }),
            ["history:320", "history:1440"],
        );
    });
});

describe("classifyWebAcceptanceRun", () => {
    test("full only when every possible unit completed and every planned verifier executed with exit 0", () => {
        const run = classify();
        assert.equal(run.coverage, "full");
        assert.equal(run.passed, true);
        assert.deepEqual(run.partialReasons, []);
    });

    test("review r7 repro: one passing check with every label but no completed unit is partial and failed", () => {
        const run = classify({ sweep: { completedUnits: [], checks: 1 } });
        assert.equal(run.coverage, "partial");
        assert.equal(run.passed, false);
        assert.equal(
            run.failureReasons.filter((r) => r.startsWith("incomplete:"))
                .length,
            ALL_UNITS.length,
        );
    });

    test("an aborted unit (before load, root, APCA or keyboard: any throw) is incomplete: partial and failed", () => {
        const aborted = "screens:home:320:current";
        const run = classify({
            sweep: {
                completedUnits: ALL_UNITS.filter((u) => u !== aborted),
                failedChecks: 1,
            },
        });
        assert.equal(run.coverage, "partial");
        assert.equal(run.passed, false);
        assert.deepEqual(run.failureReasons, [
            `incomplete:${aborted}`,
            "checks-failed",
        ]);
    });

    test("review r8 repro: a unit whose audit returned without a check of its own is empty: partial and failed, even with every other unit checked", () => {
        const empty = ALL_UNITS[1];
        const run = classify({
            sweep: {
                unitChecks: ALL_UNITS.map((unit) => ({
                    unit,
                    checks: unit === empty ? 0 : 1,
                })),
            },
        });
        assert.deepEqual([run.coverage, run.passed], ["partial", false]);
        assert.deepEqual(run.failureReasons, [`empty:${empty}`]);
        // Missing per-unit counts are not trusted either.
        assert.equal(classify({ sweep: { unitChecks: [] } }).passed, false);
    });

    test("a scoped plan whose units all completed is partial but passes; no checks at all fails", () => {
        const planned = ALL_UNITS.filter((u) => u.startsWith("history:"));
        const run = classify({
            sweep: { plannedUnits: planned, completedUnits: planned },
        });
        assert.deepEqual([run.coverage, run.passed], ["partial", true]);
        assert.deepEqual(run.partialReasons, ["sweep-subset"]);
        assert.deepEqual(classify({ sweep: { checks: 0 } }).failureReasons, [
            "no-checks-executed",
        ]);
    });

    test("verifiers: not requested or a subset is partial; not-run, missing and exit 1 fail even with a waiver", () => {
        assert.deepEqual(classify({ verifiers: null }).partialReasons, [
            "verifiers-not-requested",
        ]);
        for (const [results, state] of [
            [
                allPassing.map((r) =>
                    r.script === WAIVABLE_VERIFIER
                        ? { script: r.script, executed: false, exitCode: null }
                        : r,
                ),
                "not-run",
            ],
            [
                allPassing.filter((r) => r.script !== WAIVABLE_VERIFIER),
                "missing",
            ],
            [
                allPassing.map((r) =>
                    r.script === WAIVABLE_VERIFIER ? executed(r.script, 1) : r,
                ),
                "failed",
            ],
        ]) {
            const run = classify({
                verifiers: { all: ALL, planned: ALL, results },
                acceptedUnverified: [WAIVABLE_VERIFIER],
            });
            assert.equal(run.passed, false, state);
            assert.deepEqual(run.failureReasons, [
                `${state}:${WAIVABLE_VERIFIER}`,
            ]);
        }
    });

    test("only an EXECUTED hosted-auth exit 3 with the waiver passes, as partial; exit 3 elsewhere fails", () => {
        const results = allPassing.map((r) =>
            r.script === WAIVABLE_VERIFIER ? executed(r.script, 3) : r,
        );
        const verifiers = { all: ALL, planned: ALL, results };
        assert.equal(classify({ verifiers }).passed, false);
        const waived = classify({
            verifiers,
            acceptedUnverified: [WAIVABLE_VERIFIER],
        });
        assert.deepEqual([waived.coverage, waived.passed], ["partial", true]);
        const other = classify({
            verifiers: {
                all: ALL,
                planned: ALL,
                results: allPassing.map((r) =>
                    r.script === "verify-home.mjs" ? executed(r.script, 3) : r,
                ),
            },
            acceptedUnverified: [WAIVABLE_VERIFIER, "verify-home.mjs"],
        });
        assert.deepEqual(other.failureReasons, ["failed:verify-home.mjs"]);
    });
});

describe("verifyGateAcceptanceReport: only this invocation, verdict recomputed", () => {
    const identity = { run: "run-current", nonce: "a".repeat(32) };
    const facts = {
        allUnits: ALL_UNITS,
        plannedUnits: ALL_UNITS,
        completedUnits: ALL_UNITS,
        unitChecks: unitChecks(ALL_UNITS, 1),
        checks: 10,
        failedChecks: 0,
        verifiers: { all: ALL, planned: ALL, results: allPassing },
        acceptedUnverified: [],
        treeChanged: false,
    };

    test("an earlier full/pass report (another run or nonce), or none, counts as nothing", () => {
        for (const gate of [
            { run: "run-earlier", nonce: identity.nonce },
            { run: identity.run, nonce: "b".repeat(32) },
            undefined,
        ])
            assert.deepEqual(
                verifyGateAcceptanceReport(
                    { gate, facts, run: { coverage: "full", passed: true } },
                    identity,
                ),
                {
                    coverage: "none",
                    passed: false,
                    reason: "not-this-invocation",
                },
            );
        assert.equal(
            verifyGateAcceptanceReport(null, identity).reason,
            "missing-report",
        );
        assert.equal(
            verifyGateAcceptanceReport(
                { gate: identity, facts: { ...facts, checks: "10" } },
                identity,
            ).reason,
            "malformed-report",
        );
    });

    test("the stored verdict is ignored: facts with an incomplete unit fail even if the report claims full/pass", () => {
        const verdict = verifyGateAcceptanceReport(
            {
                gate: identity,
                run: { coverage: "full", passed: true },
                facts: { ...facts, completedUnits: ALL_UNITS.slice(1) },
            },
            identity,
        );
        assert.deepEqual(
            [verdict.coverage, verdict.passed],
            ["partial", false],
        );
        assert.equal(
            verifyGateAcceptanceReport({ gate: identity, facts }, identity)
                .coverage,
            "full",
        );
    });
});

describe("review r8 repro: the real writer, read back, gives the gate the same verdict as the matrix", () => {
    const identity = { run: "run-roundtrip", nonce: "d".repeat(32) };
    const SCRIPTS = ["verify-home.mjs", WAIVABLE_VERIFIER];
    const reportFor = ({
        completed = ALL_UNITS,
        checks = 1,
        results,
        waiver = [],
    }) => {
        const facts = {
            allUnits: ALL_UNITS,
            plannedUnits: ALL_UNITS,
            completedUnits: completed,
            unitChecks: ALL_UNITS.map((unit) => ({
                unit,
                checks: completed.includes(unit) ? checks : 0,
            })),
            checks: completed.length * checks,
            failedChecks: completed.length === ALL_UNITS.length ? 0 : 1,
            verifiers: { all: SCRIPTS, planned: SCRIPTS, results },
            acceptedUnverified: waiver,
            treeChanged: false,
        };
        const run = classifyWebAcceptanceRun({
            sweep: facts,
            verifiers: facts.verifiers,
            acceptedUnverified: waiver,
            treeChanged: false,
        });
        return {
            gate: identity,
            commit: "web-gate run run-roundtrip",
            coverage: run.coverage,
            run,
            facts,
            tree: { uncommittedAtStart: [], changedDuringRun: false },
            rows: [
                ...completed.map((unit) => ({
                    unit,
                    screen: unit.split(":")[1],
                    check: "synthetic check home-card-this-device",
                    input: "logic",
                    result: "PASS",
                    detail: "focus on home-card-this-device",
                })),
            ],
            apca: [],
            verifiers: results.map((r) => ({
                ...r,
                mode: "standalone",
                seconds: 1,
                summary: "PASS 1",
            })),
            findings: [],
        };
    };
    const roundtrip = (report) => {
        const output = mkdtempSync(join(scratch, "roundtrip-"));
        const { run } = writeAcceptanceReport({
            output,
            report,
            screenIds: ["home", "settings"],
        });
        const saved = JSON.parse(
            readFileSync(join(output, "report.json"), "utf8"),
        );
        const matrix = readFileSync(join(output, "matrix.md"), "utf8");
        return {
            run,
            saved,
            matrix,
            gate: verifyGateAcceptanceReport(saved, identity),
        };
    };
    const executedAll = (exitOf = () => 0) =>
        SCRIPTS.map((script) => ({
            script,
            executed: true,
            exitCode: exitOf(script),
        }));

    test("complete: full/pass in run, matrix and gate after serialization; every fact key survives", () => {
        const { run, saved, matrix, gate } = roundtrip(
            reportFor({ results: executedAll() }),
        );
        assert.deepEqual([run.coverage, run.passed], ["full", true]);
        assert.deepEqual(
            [gate.coverage, gate.passed, gate.reason],
            ["full", true, null],
        );
        assert.match(matrix, /^Coverage: full; result: pass/);
        assert.deepEqual(
            Object.keys(saved.facts).sort(),
            Object.keys(reportFor({ results: executedAll() }).facts).sort(),
        );
        // Untrusted text is still redacted; trusted, code-owned fields kept.
        assert.equal(saved.rows[0].detail, "focus on [redacted]");
        assert.equal(
            saved.rows[0].check,
            "synthetic check home-card-this-device",
        );
    });

    test("executed hosted-auth exit 3 with the waiver: partial/pass everywhere", () => {
        const { run, matrix, gate } = roundtrip(
            reportFor({
                results: executedAll((script) =>
                    script === WAIVABLE_VERIFIER ? 3 : 0,
                ),
                waiver: [WAIVABLE_VERIFIER],
            }),
        );
        assert.deepEqual([run.coverage, run.passed], ["partial", true]);
        assert.deepEqual([gate.coverage, gate.passed], ["partial", true]);
        assert.match(
            matrix,
            /^Coverage: PARTIAL \(waived:verify-hosted-auth\.web\.mjs\); result: pass/,
        );
    });

    test("incomplete: partial/fail everywhere", () => {
        const { run, matrix, gate } = roundtrip(
            reportFor({
                completed: ALL_UNITS.slice(1),
                results: executedAll(),
            }),
        );
        assert.deepEqual([run.coverage, run.passed], ["partial", false]);
        assert.deepEqual([gate.coverage, gate.passed], ["partial", false]);
        assert.match(matrix, /^Coverage: PARTIAL .*; result: FAIL/);
    });

    test("a fact key the writer would redact makes the run fail as report-serialization-mismatch (never a matrix pass the gate cannot read)", () => {
        const report = reportFor({ results: executedAll() });
        report.facts.syntheticUnlistedKey = true; // 21 characters: redacted as a key
        delete report.facts.acceptedUnverified;
        report.facts.acceptedUnverifiedX = []; // unlisted: redacted, so the facts are malformed
        const { run, matrix, gate } = roundtrip(report);
        assert.equal(run.passed, false);
        assert.ok(run.failureReasons.includes("report-serialization-mismatch"));
        assert.match(matrix, /result: FAIL/);
        assert.equal(gate.passed, false);
    });
});

describe("the sweep entrypoint", () => {
    const sweepRun = (args, env = {}) =>
        spawnSync(
            process.execPath,
            ["visual/verify-web-acceptance.mjs", ...args],
            {
                cwd: projectRoot,
                encoding: "utf8",
                timeout: 60000,
                env: {
                    PATH: process.env.PATH,
                    HOME: scratch,
                    TMPDIR: scratch,
                    CONDUIT_WEB_URL: "http://127.0.0.1:9",
                    ...env,
                },
            },
        );

    test("review r7 repro: --from-report is refused; an earlier full/pass report is neither read nor rewritten", () => {
        const evidence = join(scratch, "replay");
        mkdirSync(join(evidence, "acceptance"), { recursive: true });
        const old = JSON.stringify({
            commit: "synthetic-old-run",
            run: { coverage: "full", passed: true },
            rows: [],
            apca: [],
            verifiers: [],
        });
        writeFileSync(join(evidence, "acceptance", "report.json"), old);
        const run = sweepRun(["--verifiers", "--from-report"], {
            CONDUIT_EVIDENCE_ROOT: evidence,
            CONDUIT_GATE_RUN: "synthetic-new-run",
        });
        assert.notEqual(run.status, 0);
        assert.match(run.stderr, /unsupported option/);
        assert.deepEqual(readdirSync(join(evidence, "acceptance")), [
            "report.json",
        ]);
        assert.equal(
            readFileSync(join(evidence, "acceptance", "report.json"), "utf8"),
            old,
        );
    });

    test("under the gate an existing acceptance folder refuses the run; the uncaught error prints coded only", () => {
        const evidence = join(scratch, CANARY);
        mkdirSync(join(evidence, "acceptance"), { recursive: true });
        const run = sweepRun(["--sections=history"], {
            CONDUIT_EVIDENCE_ROOT: evidence,
            CONDUIT_GATE_RUN: "run-synthetic",
        });
        assert.equal(run.status, 1);
        assert.match(run.stderr, /^FAIL: uncaughtException Error\n$/);
        assert.equal(`${run.stdout}${run.stderr}`.includes(CANARY), false);
        assert.deepEqual(readdirSync(join(evidence, "acceptance")), []);
    });

    test("a sweep whose browser cannot start records every planned unit incomplete: partial, failed, exit 1, no raw message", () => {
        const evidence = join(scratch, "aborted");
        const browsers = join(scratch, `browsers-${CANARY}`);
        mkdirSync(browsers);
        const run = sweepRun(["--sections=history"], {
            CONDUIT_EVIDENCE_ROOT: evidence,
            CONDUIT_GATE_RUN: "run-aborted",
            CONDUIT_GATE_NONCE: "c".repeat(32),
            PLAYWRIGHT_BROWSERS_PATH: browsers,
        });
        assert.equal(run.status, 1, run.stderr);
        const report = JSON.parse(
            readFileSync(join(evidence, "acceptance", "report.json"), "utf8"),
        );
        assert.equal(report.coverage, "partial");
        assert.equal(report.run.passed, false);
        assert.deepEqual(report.facts.completedUnits, []);
        assert.equal(report.facts.plannedUnits.length, 4);
        assert.deepEqual(report.gate, {
            run: "run-aborted",
            nonce: "c".repeat(32),
        });
        assert.equal(
            verifyGateAcceptanceReport(report, report.gate).passed,
            false,
        );
        const everything = `${run.stdout}${run.stderr}${readFileSync(join(evidence, "acceptance", "report.json"), "utf8")}${readFileSync(join(evidence, "acceptance", "matrix.md"), "utf8")}`;
        assert.equal(everything.includes(CANARY), false);
        assert.match(
            readFileSync(join(evidence, "acceptance", "matrix.md"), "utf8"),
            /^Coverage: PARTIAL/,
        );
        assert.equal(existsSync(join(evidence, "acceptance")), true);
    });

    test("review r8 repro: the sweep and the parseArgs tools never echo an argument (key or value)", () => {
        const evidence = join(scratch, "echo");
        for (const args of [
            [`--${CANARY.toLowerCase()}`],
            [`--only=${CANARY}`],
            [`--sections=${CANARY}`],
            [`--verifiers`, `--only-verifiers=${CANARY}`],
            [CANARY],
        ]) {
            const run = sweepRun(args, { CONDUIT_EVIDENCE_ROOT: evidence });
            assert.equal(run.status, 1, args.join(" "));
            assert.equal(
                `${run.stdout}${run.stderr}`
                    .toLowerCase()
                    .includes(CANARY.toLowerCase()),
                false,
                args.join(" "),
            );
        }
        const capture = spawnSync(
            process.execPath,
            ["visual/capture.mjs", `--${CANARY.toLowerCase()}`],
            {
                cwd: projectRoot,
                encoding: "utf8",
                timeout: 60000,
                env: { PATH: process.env.PATH, HOME: scratch, TMPDIR: scratch },
            },
        );
        assert.notEqual(capture.status, 0);
        assert.equal(
            `${capture.stdout}${capture.stderr}`
                .toLowerCase()
                .includes(CANARY.toLowerCase()),
            false,
        );
    });

    test("unknown scopes and verifier options without --verifiers are refused before launching anything", () => {
        const evidence = join(scratch, "args");
        for (const args of [
            ["--sections=screens,bogus"],
            ["--sections="],
            ["--only=no-such-screen"],
            ["--only-verifiers=verify-home.mjs"],
            ["--accept-unverified=verify-hosted-auth.web.mjs"],
            ["--verifiers", "--accept-unverified=verify-home.mjs"],
            ["--verifiers", "--only-verifiers=verify-nope.mjs"],
            ["--auth-urls=http://127.0.0.1:1"],
        ]) {
            const run = sweepRun(args, { CONDUIT_EVIDENCE_ROOT: evidence });
            assert.notEqual(run.status, 0, args.join(" "));
            assert.match(
                run.stderr,
                /expected a comma list|need --verifiers|unsupported option/,
                args.join(" "),
            );
            assert.equal(run.stdout.includes("Verifiers:"), false);
        }
    });
});
