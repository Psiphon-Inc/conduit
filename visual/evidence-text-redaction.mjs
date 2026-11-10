// What verifier evidence may keep of text. Structural rules first:
// - errors are coded (`classifyEvidenceError`): a known name or refusal
//   code, never a message, stack or property;
// - a child process's output is reduced to coded results
//   (`summarizeVerifierOutput`): its exit, how many result lines of each
//   verdict, allowlisted finding codes and a coded failure kind; never the
//   text after a verdict;
// - URLs lose userinfo, query and fragment; app-scheme links lose
//   everything after the scheme (`redactEvidenceText`).
// Every other string a report keeps goes through `redactEvidenceText`,
// whose credential grammar comes from the app's parsers
// (`credential-grammar.mjs`) and has no "public word" exceptions. The only
// exceptions are field-specific and owned by code: object keys from the
// fixed `EVIDENCE_SCHEMA_KEYS` list, and the values of the keys a writer
// names in `trustedKeys` (fields the tooling builds from its own constants,
// never from page text). Every report and log a verifier writes goes
// through `writeEvidenceJson` or `writeEvidenceText`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { findPrivateTextKind } from "./credential-grammar.mjs";

/**
 * Free text with credential-shaped content removed (see the file comment
 * and `credential-grammar.mjs`):
 * - app-scheme links, raw or percent-encoded: `scheme://[redacted]` to the
 *   end of the line;
 * - percent-encoded http(s)/ws(s) URLs: `scheme://[redacted]`;
 * - URLs: no userinfo, `?[redacted]` / `#[redacted]` for any query or
 *   fragment; path segments are kept unless credential-shaped;
 * - any other run of URL-ish characters that is credential-shaped, raw or
 *   escaped, becomes `[redacted]` (every run of 16+ URL-safe characters,
 *   identifiers included).
 */
export function redactEvidenceText(text) {
    return String(text ?? "")
        .replace(
            /\b((?:ryve|conduit|psiphon)[a-z0-9+.-]*)(?::\/\/|:\\\/\\\/|%3a%2f%2f|%253a%252f%252f)[^\r\n]*/gi,
            "$1://[redacted]",
        )
        .replace(
            /\b(https?|wss?)(?:%3a%2f%2f|%253a%252f%252f|:\\\/\\\/)[^\s"'<>]*/gi,
            "$1://[redacted]",
        )
        .replace(
            /\b(https?|wss?):\/\/([^\s/?#"'<>]*)([^\s?#"'<>]*)(\?[^\s#"'<>]*)?(#[^\s"'<>]*)?/gi,
            (_match, scheme, authority, path, query, fragment) =>
                `${scheme}://${
                    authority.includes("@")
                        ? `[redacted]@${authority.slice(authority.lastIndexOf("@") + 1)}`
                        : authority
                }${path}${query ? "?[redacted]" : ""}${fragment ? "#[redacted]" : ""}`,
        )
        .replace(/[A-Za-z0-9_\-+/=%\\]+/g, redactUrlishRun);
}

/**
 * One run of URL-ish characters: wholly `[redacted]` when it is escaped
 * (`%`, `\`) and private once unescaped, or holds a standard base64 run of
 * 43+; otherwise only its URL-safe runs of 16+ go, so paths keep their
 * short segments (`/pair/[redacted]`).
 */
function redactUrlishRun(run) {
    if (/[%\\]/.test(run)) return findPrivateTextKind(run) ? "[redacted]" : run;
    if (/[A-Za-z0-9+/]{43}/.test(run)) return "[redacted]";
    return run.replace(/[A-Za-z0-9_-]{16,}/g, "[redacted]");
}

/**
 * Object keys of 16+ characters that reports use as schema (the tooling's
 * own field names and APCA exception names). Any other key that is
 * credential-shaped is redacted like a value (keys can come from the page,
 * e.g. objects keyed by test ID).
 */
export const EVIDENCE_SCHEMA_KEYS = Object.freeze([
    "acceptedUnverified",
    "backdropException",
    "changedDuringRun",
    "outgoingOpacityAt0ms",
    "surfaceException",
    "uncommittedAtStart",
    "light-sub-page-backdrop",
    "light-glass-card",
]);

/**
 * `value` with every string through `redactEvidenceText`, except the
 * values of `trustedKeys` (field-specific: the caller's code builds them
 * from its own constants), which are only checked for links and escapes.
 * Object keys are kept when they are in `EVIDENCE_SCHEMA_KEYS` or not
 * credential-shaped; other keys become `[redacted]`, `[redacted 2]`, ….
 */
export function redactEvidenceValue(value, { trustedKeys = [] } = {}) {
    const visit = (item, trusted) => {
        if (typeof item === "string")
            return trusted && !hasLinkOrEscape(item)
                ? item
                : redactEvidenceText(item);
        if (Array.isArray(item))
            return item.map((entry) => visit(entry, trusted));
        if (item && typeof item === "object" && !(item instanceof Date)) {
            const out = {};
            let redactedKeys = 0;
            for (const [key, entry] of Object.entries(item)) {
                let name = key;
                if (
                    !EVIDENCE_SCHEMA_KEYS.includes(key) &&
                    findPrivateTextKind(key)
                ) {
                    redactedKeys += 1;
                    name =
                        redactedKeys === 1
                            ? "[redacted]"
                            : `[redacted ${redactedKeys}]`;
                }
                out[name] = visit(entry, trustedKeys.includes(key));
            }
            return out;
        }
        return item;
    };
    return visit(value, false);
}

/** Whether a trusted value still holds a link or an escape (then it is redacted anyway). */
function hasLinkOrEscape(text) {
    return /:\/\/|%[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4}|\\\//.test(text);
}

/**
 * Writes `value` as JSON evidence (2-space indent) after
 * `redactEvidenceValue` (`options.trustedKeys`: see there).
 */
export function writeEvidenceJson(path, value, options) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
        path,
        `${JSON.stringify(redactEvidenceValue(value, options), null, 2)}\n`,
    );
}

/** Writes free-text evidence (logs) after `redactEvidenceText`. */
export function writeEvidenceText(path, text) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, redactEvidenceText(text));
}

/** Error names evidence may keep; anything else is "UnknownError". */
export const KNOWN_ERROR_NAMES = Object.freeze([
    "AssertionError",
    "TimeoutError",
    "TypeError",
    "RangeError",
    "ReferenceError",
    "SyntaxError",
    "AbortError",
    "NotAllowedError",
    "SecurityError",
    "NetworkError",
    "InvalidStateError",
    "ChunkLoadError",
    "ScreenshotPrivacyError",
    "VerifierNetworkGuardError",
    "ClerkRuntimeError",
    "ClerkAPIResponseError",
    "Error",
]);

/**
 * A safe, coded description of an error for evidence: its name if it is a
 * known kind, the fixed refusal code of a `ScreenshotPrivacyError`, and
 * nothing from its message, stack or properties.
 */
export function classifyEvidenceError(error) {
    const name = error && typeof error === "object" ? error.name : undefined;
    const kind = KNOWN_ERROR_NAMES.includes(name) ? name : "UnknownError";
    if (kind === "ScreenshotPrivacyError" && typeof error.code === "string")
        return `${kind}(${/^[a-z-]{1,40}$/.test(error.code) ? error.code : "unknown"})`;
    return kind;
}

/** The verdicts a verifier prints at the start of a result line. */
export const VERDICTS = Object.freeze([
    "PASS",
    "UNVERIFIED",
    "FINDING",
    "FAIL",
    "SKIP",
]);

/**
 * Codes for an unhandled rejection the hosted-auth verifier classifies
 * (`<name>:<code>`): the reason's name from `KNOWN_ERROR_NAMES` (else
 * "unknown") and its auth SDK load code (else "other").
 */
export const HOSTED_AUTH_REJECTION_CODES = Object.freeze([
    "failed_to_load_clerk_js",
    "failed_to_load_clerk_js_timeout",
    "other",
]);

/** Whether `value` is an allowlisted `<name>:<code>` rejection class. */
export function isHostedAuthRejectionClass(value) {
    const [name, code, extra] = String(value).split(":");
    return (
        extra === undefined &&
        (name === "unknown" || KNOWN_ERROR_NAMES.includes(name)) &&
        HOSTED_AUTH_REJECTION_CODES.includes(code)
    );
}

/**
 * The `name` property Node prints for an uncaught error whose message does
 * not start with its name (a Playwright `locator.waitFor: Timeout …` ends
 * with `{ …, name: 'TimeoutError' }`): the last top-level (two-space)
 * `name: '…'` line, only if it is one of `KNOWN_ERROR_NAMES`; else null.
 */
function printedErrorNameProperty(stderr) {
    let name = null;
    for (const match of stderr.matchAll(/^ {2}name: '([A-Za-z]+)',?\r?$/gm))
        name = match[1];
    return KNOWN_ERROR_NAMES.includes(name) ? name : null;
}

/**
 * What the pool keeps of a child verifier's output, all coded: `verdicts`
 * (how many result lines of each of `VERDICTS`), `codes` (allowlisted
 * rejection classes named on FINDING lines, `isHostedAuthRejectionClass`)
 * and `failure` (the name of the first error on stderr, or else its
 * printed `name` property (`printedErrorNameProperty`), from
 * `KNOWN_ERROR_NAMES`, "UnknownError", or null without stderr). The text
 * after a verdict is never kept: it can quote URLs, test IDs or page text.
 */
export function summarizeVerifierOutput(stdout, stderr) {
    const verdicts = Object.fromEntries(
        VERDICTS.map((verdict) => [verdict, 0]),
    );
    const codes = new Set();
    for (const line of String(stdout).split("\n")) {
        const verdict = /^([A-Z]+):/.exec(line)?.[1];
        if (!VERDICTS.includes(verdict)) continue;
        verdicts[verdict] += 1;
        if (verdict === "FINDING")
            for (const token of line.split(/[\s,()]+/))
                if (isHostedAuthRejectionClass(token)) codes.add(token);
    }
    const errorName =
        /^([A-Z][A-Za-z]*Error)\b/m.exec(String(stderr))?.[1] ??
        printedErrorNameProperty(String(stderr));
    return {
        verdicts,
        codes: [...codes].sort(),
        failure: errorName
            ? classifyEvidenceError({ name: errorName })
            : String(stderr).trim()
              ? "UnknownError"
              : null,
    };
}

/** One coded line for a verifier summary: `PASS 3, FINDING 1 (codes …)`. */
export function describeVerifierSummary({ verdicts, codes }) {
    const counts = VERDICTS.filter((verdict) => verdicts?.[verdict])
        .map((verdict) => `${verdict} ${verdicts[verdict]}`)
        .join(", ");
    return `${counts || "no result lines"}${codes?.length ? ` (codes ${codes.join(", ")})` : ""}`;
}
