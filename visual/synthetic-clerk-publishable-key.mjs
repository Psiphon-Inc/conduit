// Synthetic auth SDK (Clerk) publishable key for verifier exports: a
// development key whose frontend API is a reserved, never-resolving host
// (`clerk.example.invalid`), built and validated with the SDK's own key
// parser. With it the app configures its auth SDK, and the verifier network
// guard refuses the SDK's script and API, which is the SDK-unavailable
// fallback the hosted-auth verifier checks. Not a credential.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** The reserved host the synthetic key names; never resolves (RFC 2606). */
export const SYNTHETIC_CLERK_FRONTEND_API = "clerk.example.invalid";

/**
 * `pk_test_<base64("<frontendApi>$")>`, checked with `@clerk/shared/keys`:
 * it must parse as a development key whose frontend API is exactly
 * `frontendApi` (no stray bytes such as a trailing NUL).
 */
export function buildSyntheticClerkPublishableKey(
    frontendApi = SYNTHETIC_CLERK_FRONTEND_API,
) {
    if (!/^[a-z0-9.-]+\.invalid$/.test(frontendApi))
        throw new Error(
            `Synthetic auth SDK key: the frontend API must be a reserved .invalid host, got ${frontendApi}`,
        );
    const key = `pk_test_${Buffer.from(`${frontendApi}$`, "utf8").toString("base64")}`;
    const {
        isPublishableKey,
        parsePublishableKey,
    } = require("@clerk/shared/keys");
    const parsed = parsePublishableKey(key);
    if (
        !isPublishableKey(key) ||
        parsed?.instanceType !== "development" ||
        parsed?.frontendApi !== frontendApi
    )
        throw new Error(
            "Synthetic auth SDK key: the auth SDK does not parse it as a development key for the reserved host",
        );
    return key;
}
