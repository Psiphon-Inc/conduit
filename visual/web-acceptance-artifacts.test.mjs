// `node --test visual/web-acceptance-artifacts.test.mjs`: the sweep's
// artifact names never carry page strings. The real `tabCycle` (extracted
// from the sweep's source, review r7's harness) names a focus stop hidden
// under the nav by its position, not by its test ID or label; and every
// PNG name template in the sweep interpolates only the sweep's own values
// (a spelling-based scan of today's source; it prevents nothing new); and
// an audit's rejection is recorded by `runUnit` as a coded row, the unit
// left incomplete. Synthetic values only; no browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "verify-web-acceptance.mjs"), "utf8");
const CANARY = "Qv7kZr2mLp9xWt4n";

test("review r7 repro: tabCycle names an obscured focus stop by position, never by its page ID", async () => {
    const cycle = source.slice(
        source.indexOf("async function tabCycle("),
        source.indexOf("\nasync function audit("),
    );
    const written = [];
    let stops = 0;
    const tabCycle = new Function(
        "snapshotRingPaint",
        "focusInfo",
        "output",
        "join",
        `${cycle}\nreturn tabCycle;`,
    )(
        async () => {},
        // Two stops under the nav with private-looking IDs, then the first again.
        async () => {
            stops += 1;
            return {
                id: stops <= 2 ? `${CANARY}-${stops}` : `${CANARY}-1`,
                underNav: true,
            };
        },
        "/synthetic-output",
        (...parts) => parts.join("/"),
    );
    const page = {
        evaluate: async () => {},
        mouse: { click: async () => {} },
        keyboard: { press: async () => {} },
        screenshot: async ({ path }) => written.push(path),
    };
    const sequence = await tabCycle(page, { tag: "home-390-current" }, 5);
    assert.deepEqual(written, [
        "/synthetic-output/focus-obscured-home-390-current-1.png",
        "/synthetic-output/focus-obscured-home-390-current-2.png",
    ]);
    for (const step of sequence)
        assert.equal(step.evidence.includes(CANARY), false);
});

test("every PNG name template in the sweep interpolates only the sweep's own values", () => {
    const allowed = new Set([
        "tag",
        "sequence.length + 1",
        "shot",
        "width",
        "skin",
        "screen.id",
        'route === "/" ? "home" : "settings"',
    ]);
    const templates = [...source.matchAll(/`([^`]*\.png)`/g)].map((m) => m[1]);
    assert.ok(templates.length >= 10);
    for (const template of templates)
        for (const [, expression] of template.matchAll(/\$\{([^}]*)\}/g))
            assert.ok(allowed.has(expression), `${template}: ${expression}`);
    // `shot` is built from the sweep's own target list.
    assert.match(
        source,
        /const shot = `pointer-focus-\$\{target\.id\}-\$\{width\}-\$\{skin\}`;/,
    );
});

/**
 * The sweep's real `record`, `check` and `runUnit` (and `extra` functions),
 * extracted from its source with their module state supplied here.
 */
async function unitHarness(
    extraSources = "",
    extraNames = [],
    extraValues = [],
) {
    const slice = (start, end) =>
        source.slice(
            source.indexOf(start),
            source.indexOf(end, source.indexOf(start)),
        );
    const recordSource = slice("function record(row) {", "\n/**");
    const checkSource = slice(
        "function check(base, name, ok, detail",
        "\nasync function newContext(",
    );
    const unitSource = slice(
        "async function runUnit(",
        "\nlet browser = null;",
    );
    const { classifyEvidenceError, redactEvidenceText } = await import(
        "./evidence-text-redaction.mjs"
    );
    const state = {
        rows: [],
        completedUnits: [],
        unitInProgress: { current: null },
    };
    const fns = new Function(
        "rows",
        "completedUnits",
        "unitInProgress",
        "classifyEvidenceError",
        "redactEvidenceText",
        ...extraNames,
        `${recordSource}\n${checkSource}\n${unitSource}\n${extraSources}\nreturn { check, runUnit${extraSources.includes("auditHover") ? ", auditHover" : ""} };`,
    )(
        state.rows,
        state.completedUnits,
        state.unitInProgress,
        classifyEvidenceError,
        redactEvidenceText,
        ...extraValues,
    );
    return { ...state, ...fns };
}

test("review r7 repro: an auditHover rejection carrying a canary goes through runUnit as a coded row; nothing raw, unit incomplete", async () => {
    const hoverSource = source.slice(
        source.indexOf("async function auditHover("),
        source.indexOf("/**\n * The paint a focus ring"),
    );
    const h = await unitHarness(
        hoverSource,
        ["newContext", "BASE_URL"],
        [
            async () => ({
                newPage: async () => ({
                    goto: async () => {
                        throw new Error(`synthetic Playwright error ${CANARY}`);
                    },
                }),
                close: async () => {},
            }),
            "http://127.0.0.1:9",
        ],
    );
    await h.runUnit("hover:current", () => h.auditHover({}, "current"));
    assert.deepEqual(h.completedUnits, []);
    assert.equal(h.rows.length, 1);
    assert.deepEqual(
        { ...h.rows[0] },
        {
            unit: "hover:current",
            screen: "hover",
            input: "run",
            check: "hover run (incomplete)",
            result: "FAIL",
            detail: "Error",
            unitRun: true,
        },
    );
    assert.equal(JSON.stringify(h.rows).includes(CANARY), false);
});

test("review r8 repro: a checked unit completes; an empty unit (returns, checks nothing) is a coded incomplete row; unit rows are not validation checks", async () => {
    const h = await unitHarness();
    await h.runUnit("screens:home:390:current", async () => {
        h.check({ screen: "home" }, "synthetic check", true, "");
    });
    await h.runUnit("hover:current", async () => {});
    assert.deepEqual(h.completedUnits, ["screens:home:390:current"]);
    assert.deepEqual(
        h.rows.map(({ unit, check, result, unitRun }) => ({
            unit,
            check,
            result,
            unitRun,
        })),
        [
            {
                unit: "screens:home:390:current",
                check: "synthetic check",
                result: "PASS",
                unitRun: undefined,
            },
            {
                unit: "hover:current",
                check: "hover run (incomplete)",
                result: "FAIL",
                unitRun: true,
            },
        ],
    );
    // A unit's check rows outside a unit carry no unit.
    h.check({ screen: "sweep" }, "outside", true, "");
    assert.equal(h.rows.at(-1).unit, null);
});
