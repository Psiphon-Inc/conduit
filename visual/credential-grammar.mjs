// What verifier evidence treats as credential-shaped text, derived from the
// app's own parsers (read-only; `credential-grammar.test.mjs` pins each
// pattern against its source file so a product change fails the test).
//
// Structural measures come first and do not depend on this file: private
// regions are masked in screenshots and never sampled as text
// (`screenshot-privacy.mjs`, `measureTextApca`), errors are coded
// (`classifyEvidenceError`), the verifier pool keeps coded results only,
// artifact file names are fixed labels and ordinals, and URLs lose their
// query and fragment (`redactEvidenceText`). This grammar is the backstop
// for what still reaches pixels or free text.
//
// Rule (`findPrivateTextKind`), with NO exceptions for "public" words or
// source text: text is private when, raw or after up to three rounds of
// percent / `\uXXXX` / `\/` unescaping, it has
// - an app-scheme link (`psiphon://`, `conduit…://`, `…ryve…://`), or an
//   http(s) URL with `/pair/` or a `claim`, `code`, `state`,
//   `code_challenge` or `desktop_account` parameter;
// - a run of 16+ URL-safe characters `[A-Za-z0-9_-]`: every valid desktop
//   sign-in code (16–256, letters, digits, `-`, `_` in any mix, including
//   all-digit or all-letter and segmented ones), state, code challenge,
//   account hint and pairing/claim token has one;
// - a run of 43+ standard base64 characters `[A-Za-z0-9+/]` (the personal
//   compartment ID);
// - more escaping than three rounds remove.
// Consequence: an ordinary identifier of 16+ URL-safe characters (a test
// ID, a label) in free text is redacted too. Where evidence needs such an
// identifier, it must come from a field the tooling itself owns (see
// `redactEvidenceValue`'s `trustedKeys`), never from page text.
//
// Limits (stated, not hidden): a credential split by spaces or other
// separators, or drawn as separately laid-out boxes (flex items, images,
// canvas), or encoded any other way (HTML entities, base32) is not
// recognised; personal data that is not credential-shaped (emails, station
// names) is not covered. This is not data-loss prevention.
/**
 * The app's handoff credentials (`name`), the parser that defines each
 * (`source`, `parser`) and its exact grammar (`pattern`, copied from that
 * parser). `MIN_URL_SAFE_CREDENTIAL_LENGTH` and the base64 length below are
 * the smallest lengths across these.
 */
export const PRODUCT_CREDENTIAL_FORMATS = Object.freeze([
    {
        name: "desktop-sign-in-code",
        source: "src/hosted/desktop/desktopSignInCode.ts",
        parser: "DESKTOP_SIGN_IN_CODE_PATTERN",
        pattern: "/^[A-Za-z0-9_-]{16,256}$/",
    },
    {
        name: "desktop-sign-in-state",
        source: "src/hosted/desktop/desktopSignInRequest.ts",
        parser: "DesktopSignInStateSchema",
        pattern: "/^[A-Za-z0-9_-]{22,128}$/",
    },
    {
        name: "desktop-sign-in-code-challenge",
        source: "src/hosted/contracts.ts",
        parser: "DesktopSignInCodeChallengeSchema",
        pattern: "/^[A-Za-z0-9_-]{43}$/",
    },
    {
        name: "desktop-account-hint",
        source: "src/hosted/desktop/desktopAccountHandoff.ts",
        parser: "DesktopAccountHintSchema",
        pattern: "/^[0-9a-f]{16}$/",
    },
    {
        name: "personal-compartment-id",
        source: "src/pairing/compartmentId.ts",
        parser: "PersonalCompartmentIdSchema",
        pattern: "/^[A-Za-z0-9+/]{43}$/",
    },
    {
        name: "pairing-token",
        source: "src/pairing/token.ts",
        parser: "buildPairingShareOutput",
        pattern: "base64urlnopad.encode",
    },
    {
        name: "ryve-claim-link",
        source: "src/components/ryveClaim.ts",
        parser: "buildRyveClaimDeepLink",
        pattern: "base64url.encode",
    },
]);

/** The shortest URL-safe product credential (desktop sign-in code, account hint). */
export const MIN_URL_SAFE_CREDENTIAL_LENGTH = 16;
/** The shortest standard-base64 product credential (personal compartment ID). */
export const MIN_BASE64_CREDENTIAL_LENGTH = 43;

/**
 * A cheap test every text `findPrivateTextKind` can flag passes (a scheme
 * separator, an escape, or a long enough run); texts that fail it are
 * never private. The screenshot guard runs it in the page and classifies
 * only the texts that pass.
 */
export const PRIVATE_TEXT_PREFILTER =
    /:\/\/|%[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4}|\\\/|[A-Za-z0-9_-]{16}|[A-Za-z0-9+/]{43}/;

/**
 * The kind of private content in `text` (see the file comment), or null.
 * Kinds: "app-link", "handoff-link", "credential-token", "deeply-encoded".
 * No allowlist, vocabulary or "public" exception exists.
 */
export function findPrivateTextKind(text) {
    const unescape = (value) =>
        value
            .replace(/%([0-9A-Fa-f]{2})/g, (_match, hex) =>
                String.fromCharCode(Number.parseInt(hex, 16)),
            )
            .replace(/\\u([0-9A-Fa-f]{4})/g, (_match, hex) =>
                String.fromCharCode(Number.parseInt(hex, 16)),
            )
            .replace(/\\\//g, "/");
    let candidate = String(text ?? "");
    for (let round = 0; round <= 3; round += 1) {
        if (/\b(?:ryve|conduit|psiphon)[a-z0-9+.-]*:\/\//i.test(candidate))
            return "app-link";
        if (
            /\bhttps?:\/\/\S*(?:\/pair\/|[?&#;](?:claim|code|state|code_challenge|desktop_account)=)/i.test(
                candidate,
            )
        )
            return "handoff-link";
        if (/[A-Za-z0-9_-]{16}/.test(candidate)) return "credential-token";
        if (/[A-Za-z0-9+/]{43}/.test(candidate)) return "credential-token";
        const next = unescape(candidate);
        if (next === candidate) return null;
        candidate = next;
    }
    return "deeply-encoded";
}
