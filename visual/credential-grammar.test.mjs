// `node --test visual/credential-grammar.test.mjs`: the credential grammar
// of verifier evidence follows the app's parsers (read-only), recognises
// every valid format in raw and escaped forms with no "public word" or
// source-text exception, and states its limits. Generated values are
// synthetic (a seeded generator); no real code, account or region.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as grammar from "./credential-grammar.mjs";

const {
    MIN_BASE64_CREDENTIAL_LENGTH,
    MIN_URL_SAFE_CREDENTIAL_LENGTH,
    PRIVATE_TEXT_PREFILTER,
    PRODUCT_CREDENTIAL_FORMATS,
    findPrivateTextKind,
} = grammar;
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Deterministic generator (mulberry32) so failures reproduce. */
function generator(seed) {
    let state = seed >>> 0;
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (alphabet, length) =>
        Array.from(
            { length },
            () => alphabet[Math.floor(next() * alphabet.length)],
        ).join("");
    return { next, pick };
}
const URL_SAFE =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE64 =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const LOWER = "abcdefghijklmnopqrstuvwxyz";

describe("the grammar follows the app's parsers", () => {
    test("every product format's pattern is still in its parser's source", () => {
        for (const format of PRODUCT_CREDENTIAL_FORMATS) {
            const source = readFileSync(
                join(projectRoot, format.source),
                "utf8",
            );
            assert.ok(source.includes(format.parser), `${format.name}: parser`);
            assert.ok(
                source.includes(format.pattern),
                `${format.name}: pattern`,
            );
        }
        assert.equal(MIN_URL_SAFE_CREDENTIAL_LENGTH, 16);
        assert.equal(MIN_BASE64_CREDENTIAL_LENGTH, 43);
    });
});

describe("findPrivateTextKind", () => {
    test("generated desktop codes of every valid shape are private (letter-only, digit-only, segmented, 16–256)", () => {
        const { next, pick } = generator(20261109);
        for (let i = 0; i < 400; i += 1) {
            const length = 16 + Math.floor(next() * 241);
            const shape = i % 4;
            const code =
                shape === 0
                    ? pick(URL_SAFE, length)
                    : shape === 1
                      ? pick(LOWER, length)
                      : shape === 2
                        ? pick("0123456789", length)
                        : // Segments of 5+ random letters joined by - or _.
                          Array.from({ length: Math.ceil(length / 6) }, () =>
                              pick(LOWER + "0123456789", 5),
                          ).join(next() < 0.5 ? "-" : "_");
            assert.match(code, /^[A-Za-z0-9_-]{16,}$/);
            for (const text of [
                code,
                `Paste ${code} into Conduit`,
                `(${code}).`,
                encodeURIComponent(code),
            ])
                assert.equal(
                    findPrivateTextKind(text),
                    "credential-token",
                    text,
                );
        }
    });

    test("states, challenges, account hints and compartment IDs are private, raw or escaped", () => {
        const { pick } = generator(7);
        const compartment = `Zq+/${pick(BASE64, 39)}`;
        for (const value of [
            pick(URL_SAFE, 22), // state minimum
            pick(URL_SAFE, 43), // PKCE challenge
            pick("0123456789abcdef", 16), // account hint
            compartment,
            encodeURIComponent(compartment),
            encodeURIComponent(encodeURIComponent(compartment)),
            JSON.stringify(compartment).replaceAll("/", "\\/"),
            compartment.replaceAll("/", "\\u002F"),
        ])
            assert.equal(findPrivateTextKind(value), "credential-token", value);
    });

    test("app-scheme and handoff links are private, raw or encoded", () => {
        for (const [text, kind] of [
            ["psiphon://pair/x", "app-link"],
            ["network.ryve.app://(app)/conduits?claim=x", "app-link"],
            ["conduit%3A%2F%2Fopen", "app-link"],
            ["conduit%253A%252F%252Fopen", "app-link"],
            ["https://wrap.example.invalid/pair/x", "handoff-link"],
            ["http://127.0.0.1:49152/callback?code=x&state=y", "handoff-link"],
            [
                "https%3A%2F%2Fexample.invalid%2Fsignin%3Fstate%3Dx",
                "handoff-link",
            ],
        ])
            assert.equal(findPrivateTextKind(text), kind, text);
    });

    test("more escaping than three rounds is refused, not trusted", () => {
        let text = "psiphon://x";
        for (let i = 0; i < 5; i += 1) text = encodeURIComponent(text);
        assert.equal(findPrivateTextKind(text), "deeply-encoded");
    });

    test("no exceptions: numeric segments, source literals and identifier-shaped codes are private (review r7 repros)", () => {
        // A valid desktop code by DESKTOP_SIGN_IN_CODE_PATTERN, all digits
        // in segments (r7 kept it as "public numbers").
        const numericSegments = "123456-234567-345678";
        assert.match(numericSegments, /^[A-Za-z0-9_-]{16,256}$/);
        for (const text of [
            numericSegments,
            `code ${numericSegments}.`,
            "home-card-this-device", // identifier-shaped: also a valid code
            "Qv7kZr2mLp9xWt4n",
            "0123456789012345",
        ])
            assert.equal(findPrivateTextKind(text), "credential-token", text);
        // There is no vocabulary or allowlist to extend from source files.
        assert.equal(findPrivateTextKind.length, 1);
        for (const name of ["loadPublicVocabulary", "defaultPublicVocabulary"])
            assert.equal(name in grammar, false, name);
    });

    test("ordinary short text stays readable", () => {
        for (const text of [
            "Turn your device into an Internet Freedom beacon!",
            "nav-home → nav-dashboard → nav-settings",
            "modal-qr-shown",
            "rgb(26, 15, 48)",
            "",
        ])
            assert.equal(findPrivateTextKind(text), null, text);
    });

    test("stated limit: a code split by spaces is not recognised", () => {
        assert.equal(findPrivateTextKind("Qv7kZ r2mLp 9xWt4 nB8sY"), null);
    });
});

describe("PRIVATE_TEXT_PREFILTER", () => {
    test("every text the grammar flags passes the in-page prefilter (generated and edge cases)", () => {
        const { next, pick } = generator(99);
        const alphabet = `${URL_SAFE}+/=%\\:.~ ?&#é`;
        const flagged = [];
        for (let i = 0; i < 5000; i += 1) {
            const text = pick(alphabet, 1 + Math.floor(next() * 60));
            if (findPrivateTextKind(text)) flagged.push(text);
        }
        for (const text of [
            "psiphon://x",
            "a%2Fb",
            "\\u002F",
            "\\/",
            "qzxwvutrnmlkjhgf",
            `Zq+/${"A".repeat(39)}`,
            ...flagged,
        ])
            if (findPrivateTextKind(text))
                assert.match(text, PRIVATE_TEXT_PREFILTER, text);
        assert.ok(
            flagged.length > 100,
            "the generator exercises flagged texts",
        );
        assert.equal(
            PRIVATE_TEXT_PREFILTER.test("Share this with someone you trust."),
            false,
        );
    });
});
