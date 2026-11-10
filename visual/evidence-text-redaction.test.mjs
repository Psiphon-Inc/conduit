// `node --test visual/evidence-text-redaction.test.mjs`: what verifier
// evidence keeps of text: coded errors and verifier results, URLs without
// query or fragment, credential-shaped text (the app's grammar,
// `credential-grammar.mjs`, no "public" exceptions) removed, field-specific
// trusted keys and schema keys only as listed, and every report written
// through the redacting writers. Synthetic values only.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
    classifyEvidenceError,
    describeVerifierSummary,
    isHostedAuthRejectionClass,
    redactEvidenceText,
    redactEvidenceValue,
    summarizeVerifierOutput,
    writeEvidenceJson,
    writeEvidenceText,
} from "./evidence-text-redaction.mjs";

// Valid by the app's parsers, invented here.
const LETTER_CODE = "qzxwvutrnmlkjhgf";
const SEGMENTED_CODE = "Qv7k-Zr2m-Lp9x-Wt4n";
const COMPARTMENT_ID = "Zq+9/Synthetic+Compartment/Id+Value0000000A";
const PRIVATE = [LETTER_CODE, SEGMENTED_CODE, COMPARTMENT_ID];

test("URLs lose userinfo, query and fragment; credential path segments go too; encoded URLs keep the scheme only", () => {
    const text = redactEvidenceText(
        `GET https://user:pw@x.example.invalid/settings?state=s3cr3t#frag, https://x.example.invalid/pair/${SEGMENTED_CODE} and https%3A%2F%2Fy.example.invalid%2Fpair%2Fp4ss`,
    );
    for (const secret of ["user:pw", "s3cr3t", "frag", "p4ss", SEGMENTED_CODE])
        assert.equal(text.includes(secret), false, secret);
    assert.match(
        text,
        /https:\/\/\[redacted\]@x\.example\.invalid\/settings\?\[redacted\]#\[redacted\]/,
    );
    assert.match(text, /https:\/\/x\.example\.invalid\/pair\/\[redacted\]/);
    assert.match(text, /https:\/\/\[redacted\]$/);
    assert.equal(
        redactEvidenceText("landed on http://localhost:8191/settings"),
        "landed on http://localhost:8191/settings",
    );
});

test("app-scheme links lose their body, raw or encoded, to the end of the line", () => {
    for (const link of [
        "ryve://claim/synthetic body with spaces",
        "psiphon+conduit://pair/x",
        "conduit%3A%2F%2Fpair%2Fsynthetic",
        "network.ryve.app://(app)/conduits?claim=synthetic",
    ]) {
        const text = redactEvidenceText(`open ${link}\nnext line`);
        assert.equal(text.includes("synthetic"), false, link);
        assert.equal(text.includes("pair/x"), false, link);
        assert.match(text, /\nnext line$/);
    }
});

test("short, letter-only, numeric-segmented, segmented and escaped codes are removed; identifiers of 16+ too; short text is kept", () => {
    for (const code of [
        LETTER_CODE,
        SEGMENTED_CODE,
        COMPARTMENT_ID,
        encodeURIComponent(COMPARTMENT_ID),
        "38c512e64486ef5e", // a 16-hex account-hint shape
        "SyntheticCode0Abcdefghijklmnopqrstuvwxyz12",
        "123456-234567-345678", // review r7: numeric segments
        "home-card-this-device", // identifier-shaped, also a valid code
    ])
        assert.equal(redactEvidenceText(`x ${code} y`), "x [redacted] y", code);
    for (const kept of [
        "focus on nav-home (accent)",
        "sequence nav-home → nav-dashboard → nav-settings → nav-ryve",
        "“Turn your device into an Internet Freedom beacon!” Lc 72.5<75",
    ])
        assert.equal(redactEvidenceText(kept), kept, kept);
});

test("report values: strict by default; only listed trusted keys and schema keys are kept", () => {
    const report = {
        state: "web-home-390-current",
        lc: 71.2,
        ok: true,
        nothing: null,
        surfaceException: "light-glass-card",
        [LETTER_CODE]: [SEGMENTED_CODE, { text: `copied ${COMPARTMENT_ID}` }],
        "home-card-cloud-toggle": true,
        "dash-window-48h-toggle": false,
    };
    assert.deepEqual(redactEvidenceValue(report), {
        state: "[redacted]",
        lc: 71.2,
        ok: true,
        nothing: null,
        surfaceException: "[redacted]",
        "[redacted]": ["[redacted]", { text: "copied [redacted]" }],
        "[redacted 2]": true,
        "[redacted 3]": false,
    });
    const trusted = redactEvidenceValue(
        {
            state: "web-home-390-current",
            check: ["Tab after mouse home-card-this-device paints the ring"],
            evidence: "acceptance/focus-obscured-home-390-current-3.png",
            detail: "focus on home-card-this-device",
            sneaky: { state: `psiphon://pair/${LETTER_CODE}` },
        },
        { trustedKeys: ["state", "check", "evidence"] },
    );
    assert.deepEqual(trusted, {
        state: "web-home-390-current",
        check: ["Tab after mouse home-card-this-device paints the ring"],
        evidence: "acceptance/focus-obscured-home-390-current-3.png",
        detail: "focus on [redacted]",
        // A trusted key still never keeps a link or an escape.
        sneaky: { state: "psiphon://[redacted]" },
    });
});

test("the evidence writers persist redacted JSON and text only", () => {
    const dir = mkdtempSync(join(tmpdir(), "evidence-writers-"));
    try {
        writeEvidenceJson(join(dir, "a", "report.json"), {
            detail: "123456-234567-345678",
            failures: [`W6 shows ${LETTER_CODE}`],
            url: `http://127.0.0.1:49152/callback?code=${SEGMENTED_CODE}`,
        });
        writeEvidenceText(
            join(dir, "matrix.md"),
            `| row | ${COMPARTMENT_ID} | 123456-234567-345678 |\n`,
        );
        const written =
            readFileSync(join(dir, "a", "report.json"), "utf8") +
            readFileSync(join(dir, "matrix.md"), "utf8");
        for (const raw of [...PRIVATE, "123456-234567-345678"])
            assert.equal(written.includes(raw), false, raw);
        assert.match(written, /callback\?\[redacted\]/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("errors are described by a known name or refusal code only", () => {
    const leak = "raw-private-message";
    assert.equal(classifyEvidenceError(new TypeError(leak)), "TypeError");
    const custom = new Error(leak);
    custom.name = `Weird${leak}`;
    assert.equal(classifyEvidenceError(custom), "UnknownError");
    const letterName = new Error(leak);
    letterName.name = LETTER_CODE;
    assert.equal(classifyEvidenceError(letterName), "UnknownError");
    const refusal = Object.assign(new Error(leak), {
        name: "ScreenshotPrivacyError",
        code: "qr-visible",
    });
    assert.equal(
        classifyEvidenceError(refusal),
        "ScreenshotPrivacyError(qr-visible)",
    );
    assert.equal(classifyEvidenceError("string thrown"), "UnknownError");
});

test("verifier output: verdict counts, allowlisted finding codes and a failure name; never the text after a verdict", () => {
    const summary = summarizeVerifierOutput(
        [
            "noise ryve://x",
            `PASS: ok at http://127.0.0.1:1/p?q=${LETTER_CODE}`,
            `PASSED-LIKE: ${SEGMENTED_CODE}`,
            "UNVERIFIED: gap",
            `FINDING: 2 unhandled rejection(s) (setup): ClerkRuntimeError:failed_to_load_clerk_js, ${LETTER_CODE}:other, unknown:other`,
            `FAIL:${COMPARTMENT_ID}`,
        ].join("\n"),
        "AssertionError [ERR_ASSERTION]: raw-private-detail\n    at stack",
    );
    assert.deepEqual(summary, {
        verdicts: { PASS: 1, UNVERIFIED: 1, FINDING: 1, FAIL: 1, SKIP: 0 },
        codes: ["ClerkRuntimeError:failed_to_load_clerk_js", "unknown:other"],
        failure: "AssertionError",
    });
    const line = describeVerifierSummary(summary);
    assert.equal(
        line,
        "PASS 1, UNVERIFIED 1, FINDING 1, FAIL 1 (codes ClerkRuntimeError:failed_to_load_clerk_js, unknown:other)",
    );
    for (const raw of [...PRIVATE, "raw-private-detail", "127.0.0.1"])
        assert.equal(JSON.stringify(summary).includes(raw), false, raw);
    assert.equal(isHostedAuthRejectionClass(`${LETTER_CODE}:other`), false);
    assert.equal(isHostedAuthRejectionClass("TypeError:other:x"), false);
});

test("verifier output: an uncaught Playwright timeout is coded by its printed name property only", () => {
    // Node's report of an uncaught Playwright error: the message starts
    // with the API call, the name is an indented property at the end.
    const playwrightTimeout = (name) =>
        [
            "node:internal/modules/run_main:122",
            "    triggerUncaughtException(",
            "    ^",
            "",
            "locator.waitFor: Timeout 30000ms exceeded.",
            "Call log:",
            `  - waiting for getByTestId('synthetic-${LETTER_CODE}') to be visible`,
            "",
            "    at openSynthetic (/work/example/visual/verify-synthetic.mjs:44:45)",
            "    at async file:///work/example/visual/verify-synthetic.mjs:174:5 {",
            `  log: [ "  - waiting for getByTestId('synthetic-${LETTER_CODE}') to be visible" ],`,
            `  name: '${name}'`,
            "}",
            "",
            "Node.js v22.13.0",
        ].join("\n");
    const summary = summarizeVerifierOutput(
        "",
        playwrightTimeout("TimeoutError"),
    );
    assert.equal(summary.failure, "TimeoutError");
    for (const raw of [LETTER_CODE, "waitFor", "verify-synthetic", "30000"])
        assert.equal(JSON.stringify(summary).includes(raw), false, raw);
    // A name outside KNOWN_ERROR_NAMES is not taken from the property.
    assert.equal(
        summarizeVerifierOutput("", playwrightTimeout(`Weird${LETTER_CODE}`))
            .failure,
        "UnknownError",
    );
    // Only a top-level property line counts, not one quoted deeper.
    assert.equal(
        summarizeVerifierOutput(
            "",
            "locator.click: failed\n      name: 'TimeoutError'\n",
        ).failure,
        "UnknownError",
    );
    // A line-start error name still wins.
    assert.equal(
        summarizeVerifierOutput(
            "",
            `AssertionError [ERR_ASSERTION]: x\n  name: 'TimeoutError'\n`,
        ).failure,
        "AssertionError",
    );
});
