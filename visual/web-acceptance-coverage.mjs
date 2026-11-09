// How much of the web acceptance a run covered and whether it passed,
// decided from the units of work planned and the units that actually
// COMPLETED, before any report is written (`verify-web-acceptance.mjs`),
// and re-decided by the gate from the report's facts, bound to the gate's
// own invocation (`verifyGateAcceptanceReport`).
//
// A unit is one audit the sweep runs (a screen at a width and skin, hover
// in a skin, the modals at a width and skin, …; `planWebAcceptanceUnits`).
// It completes only when its audit returns normally AND recorded at least
// one validation check of its own (`unitChecks`); an audit that throws, is
// skipped, never starts or returns having checked nothing leaves it
// incomplete. The coded row recorded for a failed unit is not a validation
// check. Labels alone are not execution evidence.
//
// Coverage is "full" only when every possible unit was planned and
// completed, at least one check was recorded, verifiers were requested
// without a subset, and every verifier executed and exited 0. Anything else
// is "partial", with coded reasons. Passing is separate: a scoped run can
// pass, but an incomplete planned unit, a failed check, or a planned
// verifier that did not run or exited non-zero always fails. The one
// waivable case is `verify-hosted-auth.web.mjs` that EXECUTED and exited 3
// (its offline fallback verified, the real auth SDK not) with an explicit
// `--accept-unverified`: it passes as partial coverage, never full, and is
// not a real auth SDK or OAuth result. An exit 1 (a FINDING) is never
// waivable.

/** The sections of the sweep, in run order. */
export const WEB_ACCEPTANCE_SECTIONS = Object.freeze([
    "screens",
    "hover",
    "pointer-focus",
    "motion",
    "modals",
    "resize",
    "history",
]);

/** The only verifier whose executed exit 3 may be waived. */
export const WAIVABLE_VERIFIER = "verify-hosted-auth.web.mjs";
/** The exit code of an executed hosted-auth run that verified only its fallback. */
export const UNVERIFIED_EXIT = 3;

/**
 * The unit ids of a sweep plan, in run order: `screens:<id>:<width>:<skin>`,
 * `hover:<skin>`, `pointer-focus:<skin>`, `motion:<skin>`,
 * `modals:<width>:<skin>`, `resize:<id>`, `history:<width>`.
 */
export function planWebAcceptanceUnits({
    screenIds,
    resizeScreenIds,
    widths,
    skins,
    sections,
}) {
    const units = [];
    if (sections.includes("screens"))
        for (const id of screenIds)
            for (const width of widths)
                for (const skin of skins)
                    units.push(`screens:${id}:${width}:${skin}`);
    for (const skin of skins) {
        if (sections.includes("hover")) units.push(`hover:${skin}`);
        if (sections.includes("pointer-focus"))
            units.push(`pointer-focus:${skin}`);
        if (sections.includes("motion")) units.push(`motion:${skin}`);
        if (sections.includes("modals"))
            for (const width of widths) units.push(`modals:${width}:${skin}`);
    }
    if (sections.includes("resize"))
        for (const id of resizeScreenIds) units.push(`resize:${id}`);
    if (sections.includes("history"))
        for (const width of widths) units.push(`history:${width}`);
    return units;
}

function verifierState(script, result, acceptedUnverified) {
    if (!result) return "missing";
    if (!result.executed) return "not-run";
    if (result.exitCode === 0) return "passed";
    if (script === WAIVABLE_VERIFIER && result.exitCode === UNVERIFIED_EXIT)
        return acceptedUnverified.includes(script)
            ? "unverified-waived"
            : "unverified";
    return "failed";
}

/**
 * Classifies a run. Input:
 * - `sweep`: `{ allUnits, plannedUnits, completedUnits, unitChecks,
 *   checks, failedChecks }` (`planWebAcceptanceUnits` of the full and of
 *   this run's plan, the units whose audit returned normally, the
 *   validation checks each unit recorded as `[{ unit, checks }]`, and the
 *   validation checks and failed rows recorded);
 * - `verifiers`: null when not requested, else `{ all, planned, results }`
 *   (every verifier script, the scripts this run planned, and one result
 *   `{ script, executed, exitCode }` per script started or skipped);
 * - `acceptedUnverified`: scripts named by `--accept-unverified`;
 * - `treeChanged`: the served tree changed during the run.
 * Returns `{ coverage: "full" | "partial", passed, partialReasons,
 * failureReasons, verifiers: [{ script, state }] }`; every reason is a
 * fixed code, optionally `:<unit or script>`.
 */
export function classifyWebAcceptanceRun({
    sweep,
    verifiers,
    acceptedUnverified = [],
    treeChanged = false,
}) {
    const partialReasons = [];
    const failureReasons = [];
    const checked = new Map(
        (sweep.unitChecks ?? []).map(({ unit, checks }) => [unit, checks]),
    );
    const returned = new Set(sweep.completedUnits);
    const completed = new Set(
        sweep.completedUnits.filter((unit) => (checked.get(unit) ?? 0) >= 1),
    );
    if (sweep.allUnits.some((unit) => !sweep.plannedUnits.includes(unit)))
        partialReasons.push("sweep-subset");
    for (const unit of sweep.plannedUnits)
        if (!completed.has(unit)) {
            const reason = returned.has(unit)
                ? `empty:${unit}`
                : `incomplete:${unit}`;
            partialReasons.push(reason);
            failureReasons.push(reason);
        }
    if (sweep.checks === 0) {
        partialReasons.push("no-checks-executed");
        failureReasons.push("no-checks-executed");
    }
    if (sweep.failedChecks > 0) failureReasons.push("checks-failed");
    if (treeChanged) failureReasons.push("tree-changed");
    const states = [];
    if (!verifiers) partialReasons.push("verifiers-not-requested");
    else {
        if (verifiers.all.some((script) => !verifiers.planned.includes(script)))
            partialReasons.push("verifiers-subset");
        for (const script of verifiers.planned) {
            const state = verifierState(
                script,
                verifiers.results.find((result) => result.script === script),
                acceptedUnverified,
            );
            states.push({ script, state });
            if (state === "unverified-waived")
                partialReasons.push(`waived:${script}`);
            else if (state !== "passed") {
                partialReasons.push(`${state}:${script}`);
                failureReasons.push(`${state}:${script}`);
            }
        }
    }
    return {
        coverage: partialReasons.length ? "partial" : "full",
        passed: failureReasons.length === 0,
        partialReasons,
        failureReasons,
        verifiers: states,
    };
}

/**
 * The verdict recomputed from an acceptance report's saved `facts` (as read
 * back from report.json), or null when the facts are missing or malformed.
 * The sweep checks its own report with this after writing it, and the gate
 * through `verifyGateAcceptanceReport`, so what is saved is what is judged.
 */
export function classifySavedFacts(facts) {
    const strings = (list) =>
        Array.isArray(list) && list.every((item) => typeof item === "string");
    if (
        !facts ||
        !strings(facts.allUnits) ||
        !strings(facts.plannedUnits) ||
        !strings(facts.completedUnits) ||
        !Array.isArray(facts.unitChecks) ||
        !facts.unitChecks.every(
            (entry) =>
                typeof entry?.unit === "string" &&
                Number.isInteger(entry?.checks),
        ) ||
        !Number.isInteger(facts.checks) ||
        !Number.isInteger(facts.failedChecks) ||
        !strings(facts.acceptedUnverified) ||
        typeof facts.treeChanged !== "boolean" ||
        (facts.verifiers !== null &&
            (!strings(facts.verifiers?.all) ||
                !strings(facts.verifiers?.planned) ||
                !Array.isArray(facts.verifiers?.results)))
    )
        return null;
    return classifyWebAcceptanceRun({
        sweep: facts,
        verifiers: facts.verifiers,
        acceptedUnverified: facts.acceptedUnverified,
        treeChanged: facts.treeChanged,
    });
}

/**
 * The gate's verdict on an acceptance report: only a report written for
 * THIS gate invocation counts (`report.gate` must equal `{ run, nonce }`,
 * the nonce being fresh per invocation), and coverage and passing are
 * recomputed from the report's planned/completed facts
 * (`classifySavedFacts`) instead of trusting its stored verdict. Anything
 * missing, malformed or bound to another invocation is
 * `{ coverage: "none", passed: false, reason }`. Binding to the invocation
 * is not isolation: a process that can write the evidence folder could
 * forge facts, which is why the build runs in a separate container that
 * never sees it (README, "Running the gate").
 */
export function verifyGateAcceptanceReport(report, { run, nonce }) {
    const none = (reason) => ({ coverage: "none", passed: false, reason });
    if (!report || typeof report !== "object") return none("missing-report");
    if (report.gate?.run !== run || report.gate?.nonce !== nonce)
        return none("not-this-invocation");
    const verdict = classifySavedFacts(report.facts);
    if (!verdict) return none("malformed-report");
    return { ...verdict, reason: null };
}
