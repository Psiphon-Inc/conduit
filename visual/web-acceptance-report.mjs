// The web acceptance report as saved and judged: the one serialization
// (`redactEvidenceValue` with `ACCEPTANCE_REPORT_TRUSTED_KEYS`) that the
// sweep writes, the matrix renders and the gate reads back. What is judged
// is what is saved: `writeAcceptanceReport` recomputes the verdict from the
// facts as serialized and as read back from disk (`classifySavedFacts`, the
// gate's own computation); a report whose saved facts would give another
// verdict fails as `report-serialization-mismatch`.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
    redactEvidenceValue,
    writeEvidenceJson,
} from "./evidence-text-redaction.mjs";
import { classifySavedFacts } from "./web-acceptance-coverage.mjs";

/**
 * Report fields the sweep builds from its own constants (screen ids, check
 * names, skins, inputs, fixed artifact names, unit ids, verifier scripts
 * and coded summaries, git state of the checkout, the gate's identity):
 * saved as they are (`redactEvidenceValue` `trustedKeys`). Everything else,
 * `detail` above all, is redacted strictly.
 */
export const ACCEPTANCE_REPORT_TRUSTED_KEYS = Object.freeze([
    "check",
    "screen",
    "skin",
    "input",
    "evidence",
    "result",
    "unit",
    "script",
    "mode",
    "state",
    "summary",
    "codes",
    "failure",
    "commit",
    "nonce",
    "uncommittedAtStart",
    "partialReasons",
    "failureReasons",
    "allUnits",
    "plannedUnits",
    "completedUnits",
    "acceptedUnverified",
    "unitChecks",
    "all",
    "planned",
]);

/**
 * One row per screen × width × skin with a ✓/✗ column per check (plus min
 * Lc and evidence), for the acceptance document; other rows stay flat.
 */
function screenGrid(rows, screenIds) {
    const ids = new Set(screenIds);
    const cells = rows.filter(
        (row) => ids.has(row.screen) && typeof row.width === "number",
    );
    const checks = [...new Set(cells.map((row) => row.check))];
    const lines = [
        `| Screen | Width | Skin | ${checks.join(" | ")} | Min Lc body/title/disabled | Evidence |`,
        `| ${["---", "---", "---", ...checks.map(() => ":-:"), "---", "---"].join(" | ")} |`,
    ];
    const keys = [
        ...new Set(
            cells.map((row) => `${row.screen}|${row.width}|${row.skin}`),
        ),
    ];
    for (const key of keys) {
        const [screen, width, skin] = key.split("|");
        const mine = cells.filter(
            (row) =>
                row.screen === screen &&
                String(row.width) === width &&
                row.skin === skin,
        );
        const marks = checks.map((name) => {
            const row = mine.find((entry) => entry.check === name);
            return row ? (row.result === "PASS" ? "✓" : "✗") : "–";
        });
        const apca = mine.find((row) => row.check.startsWith("APCA"));
        lines.push(
            `| ${screen} | ${width} | ${skin} | ${marks.join(" | ")} | ${apca?.minLc ?? "–"}/${apca?.minTitleLc ?? "–"}/${apca?.minDisabledLc ?? "–"} | ${mine[0]?.evidence ?? ""} |`,
        );
    }
    return { lines, others: rows.filter((row) => !cells.includes(row)) };
}

/**
 * matrix.md from the report as read back from report.json, so it holds
 * nothing report.json does not; `screenIds` are the screens of the grid.
 */
export function markdownMatrix(
    { rows, apca: apcaTable, verifiers, run },
    screenIds,
) {
    const grid = screenGrid(rows, screenIds);
    const lines = [
        `Coverage: ${run?.coverage === "full" ? "full" : "PARTIAL"}${run?.partialReasons?.length ? ` (${run.partialReasons.join(", ")})` : ""}; result: ${run?.passed ? "pass" : "FAIL"}${run?.failureReasons?.length ? ` (${run.failureReasons.join(", ")})` : ""}`,
        "",
        ...grid.lines,
        "",
    ];
    const failedCells = rows.filter(
        (row) => !grid.others.includes(row) && row.result !== "PASS",
    );
    if (failedCells.length) {
        lines.push("Failed screen checks:", "");
        for (const row of failedCells)
            lines.push(
                `- ${row.screen} ${row.width} ${row.skin} — ${row.check}: ${String(row.detail).slice(0, 300)}`,
            );
        lines.push("");
    }
    lines.push(
        "| Check | Screen | Width | Skin | Input | Result | Min Lc (body/title/disabled) | Evidence | Detail |",
    );
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const row of grid.others) {
        const lc =
            row.minLc != null || row.minTitleLc != null
                ? `${row.minLc ?? "–"}/${row.minTitleLc ?? "–"}/${row.minDisabledLc ?? "–"}`
                : "";
        lines.push(
            `| ${row.check} | ${row.screen} | ${row.width ?? ""} | ${row.skin ?? ""} | ${row.input} | ${row.result} | ${lc} | ${row.evidence ?? ""} | ${String(
                row.detail ?? "",
            )
                .replaceAll("|", "\\|")
                .slice(0, 220)} |`,
        );
    }
    lines.push(
        "",
        "| Screen | Width | Skin | Samples | Min body Lc | Min title Lc | Min disabled Lc | Margin | Failures |",
    );
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const row of apcaTable)
        lines.push(
            `| ${row.screen} | ${row.width} | ${row.skin} | ${row.samples} | ${row.body?.lc ?? "–"} | ${row.title?.lc ?? "–"} | ${row.disabled?.lc ?? "–"} | ${row.margin ?? "–"} | ${row.failures} |`,
        );
    if (verifiers.length) {
        lines.push(
            "",
            "| Verifier | Mode | State | Exit | Results | Seconds |",
            "| --- | --- | --- | --- | --- | --- |",
        );
        for (const v of verifiers)
            lines.push(
                `| ${v.script} | ${v.mode} | ${run?.verifiers?.find((s) => s.script === v.script)?.state ?? "–"} | ${v.exitCode} | ${v.summary ?? ""} | ${v.seconds} |`,
            );
    }
    return `${lines.join("\n")}\n`;
}

/** `run` marked failed and partial by `report-serialization-mismatch`. */
function serializationMismatch(run) {
    const reason = "report-serialization-mismatch";
    return {
        ...run,
        coverage: "partial",
        passed: false,
        partialReasons: [...run.partialReasons, reason],
        failureReasons: [...run.failureReasons, reason],
    };
}

/**
 * Writes `<output>/report.json` and `<output>/matrix.md` for `report`
 * (whose `run` is the verdict classified from its `facts`). Before
 * writing, the verdict from the facts as serialized must equal `run`;
 * after writing, so must the verdict from the facts read back from disk.
 * Otherwise `run` becomes a `report-serialization-mismatch` failure (and a
 * mismatch only visible after writing throws). The matrix is rendered from
 * the file read back. Returns `{ run, saved }`.
 */
export function writeAcceptanceReport({ output, report, screenIds }) {
    const options = { trustedKeys: ACCEPTANCE_REPORT_TRUSTED_KEYS };
    let { run } = report;
    const sameVerdict = (judged) =>
        judged !== null &&
        judged.coverage === run.coverage &&
        judged.passed === run.passed;
    const serialized = JSON.parse(
        JSON.stringify(redactEvidenceValue(report, options)),
    );
    if (!sameVerdict(classifySavedFacts(serialized.facts))) {
        run = serializationMismatch(run);
        report.run = run;
        report.coverage = run.coverage;
    }
    const path = join(output, "report.json");
    writeEvidenceJson(path, report, options);
    const saved = JSON.parse(readFileSync(path, "utf8"));
    if (
        !sameVerdict(classifySavedFacts(saved.facts)) &&
        !run.failureReasons.includes("report-serialization-mismatch")
    )
        throw new Error("report-serialization-mismatch");
    writeFileSync(join(output, "matrix.md"), markdownMatrix(saved, screenIds));
    return { run, saved };
}
