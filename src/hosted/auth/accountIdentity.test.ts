import {
    readHostedAccountIdentity,
    resolveHostedAccountSignInMethod,
} from "@/src/hosted/auth/accountIdentity";

describe("hosted account identity", () => {
    it("reads the primary email and linked OAuth providers from the SDK user", () => {
        const identity = readHostedAccountIdentity({
            primaryEmailAddress: { emailAddress: " alex@example.com " },
            externalAccounts: [
                { provider: "oauth_apple", emailAddress: "relay@apple.test" },
                { provider: "google", emailAddress: "alex@example.com" },
                { provider: "github", emailAddress: "alex@github.test" },
                { provider: "google", emailAddress: "alex@example.com" },
            ],
        });
        expect(identity).toEqual({
            email: "alex@example.com",
            linkedProviders: ["apple", "google"],
        });
        expect(resolveHostedAccountSignInMethod(identity, "google")).toBe(
            "google",
        );
        expect(resolveHostedAccountSignInMethod(identity, null)).toBe("apple");
    });

    it("falls back to a linked account email and reports email-code users truthfully", () => {
        expect(
            readHostedAccountIdentity({
                primaryEmailAddress: null,
                externalAccounts: [
                    { provider: "google", emailAddress: "alex@example.com" },
                ],
            }),
        ).toEqual({ email: "alex@example.com", linkedProviders: ["google"] });

        const emailCode = readHostedAccountIdentity({
            primaryEmailAddress: { emailAddress: "e2e+clerk_test@example.com" },
            externalAccounts: [],
        });
        // The email-code flow reports "google" as its broker provider; the
        // SDK user has no linked Google account, so the page says email.
        expect(resolveHostedAccountSignInMethod(emailCode, "google")).toBe(
            "email",
        );
    });

    it("never invents an identity without an SDK user", () => {
        expect(readHostedAccountIdentity(null)).toBeNull();
        expect(readHostedAccountIdentity(undefined)).toBeNull();
        // The remembered provider alone is not proof (email-code sign-ins
        // record "google"), so without an SDK user the method is unknown.
        expect(resolveHostedAccountSignInMethod(null, "google")).toBeNull();
        expect(resolveHostedAccountSignInMethod(null, "apple")).toBeNull();
        expect(resolveHostedAccountSignInMethod(null, null)).toBeNull();
        const empty = readHostedAccountIdentity({ externalAccounts: [] });
        expect(empty).toEqual({ email: null, linkedProviders: [] });
        expect(resolveHostedAccountSignInMethod(empty, "google")).toBeNull();
    });

    it("trusts the remembered provider only when asked (release builds) and only without SDK proof", () => {
        const trust = { trustLastProvider: true };
        // No SDK user: release names the remembered provider, E2E does not.
        expect(resolveHostedAccountSignInMethod(null, "apple", trust)).toBe(
            "apple",
        );
        expect(resolveHostedAccountSignInMethod(null, "google", trust)).toBe(
            "google",
        );
        expect(
            resolveHostedAccountSignInMethod(null, "google", {
                trustLastProvider: false,
            }),
        ).toBeNull();
        expect(resolveHostedAccountSignInMethod(null, null, trust)).toBeNull();
        // An SDK user without email or linked account: same rule.
        const empty = { email: null, linkedProviders: [] };
        expect(resolveHostedAccountSignInMethod(empty, "apple", trust)).toBe(
            "apple",
        );
        // SDK proof always wins over the remembered provider.
        expect(
            resolveHostedAccountSignInMethod(
                { email: null, linkedProviders: ["apple"] },
                "google",
                trust,
            ),
        ).toBe("apple");
        expect(
            resolveHostedAccountSignInMethod(
                { email: "alex@example.com", linkedProviders: [] },
                "google",
                trust,
            ),
        ).toBe("email");
    });
});
