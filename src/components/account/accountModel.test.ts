import {
    accountMonogram,
    formatAccountDate,
    resolveAccountSubscription,
    settleAfterMinimum,
    signInMethodKey,
    signOutBodyKey,
} from "@/src/components/account/accountModel";

const NOW = Date.parse("2026-10-27T12:00:00Z");
const format = (date: Date) => formatAccountDate(date, "en-US");

describe("account subscription summary", () => {
    it("shows a renewal date only for an active entitlement with a future expiry", () => {
        expect(
            resolveAccountSubscription({
                status: "active",
                expiresAt: "2026-10-19T12:00:00Z",
                nowMs: Date.parse("2026-01-01T00:00:00Z"),
                formatDate: format,
            }),
        ).toEqual({
            linked: true,
            chip: { kind: "renews", date: "October 19, 2026" },
        });
        for (const expiresAt of [
            undefined,
            null,
            "",
            "not a date",
            "2026-01-01T00:00:00Z",
        ])
            expect(
                resolveAccountSubscription({
                    status: "active",
                    expiresAt,
                    nowMs: NOW,
                    formatDate: format,
                }),
            ).toEqual({ linked: true, chip: { kind: "active" } });
    });

    it("never promises renewal during grace or after cancellation", () => {
        expect(
            resolveAccountSubscription({
                status: "grace",
                expiresAt: "2027-01-01T00:00:00Z",
                nowMs: NOW,
                formatDate: format,
            }).chip,
        ).toEqual({ kind: "active" });
        expect(
            resolveAccountSubscription({
                status: "canceled_not_expired",
                expiresAt: "2026-11-02T12:00:00Z",
                nowMs: NOW,
                formatDate: format,
            }),
        ).toEqual({
            linked: true,
            chip: { kind: "ends", date: "November 2, 2026" },
        });
        expect(
            resolveAccountSubscription({
                status: "canceled_not_expired",
                expiresAt: null,
                nowMs: NOW,
                formatDate: format,
            }).chip,
        ).toEqual({ kind: "not-renewing" });
    });

    it("distinguishes expired from no subscription", () => {
        expect(
            resolveAccountSubscription({
                status: "expired",
                expiresAt: "2026-01-01T00:00:00Z",
                nowMs: NOW,
                formatDate: format,
            }),
        ).toEqual({ linked: false, chip: { kind: "expired" } });
        for (const status of ["inactive", null, undefined, "unknown"])
            expect(
                resolveAccountSubscription({
                    status,
                    expiresAt: "2027-01-01T00:00:00Z",
                    nowMs: NOW,
                    formatDate: format,
                }),
            ).toEqual({ linked: false, chip: null });
    });

    it("formats dates in the requested locale", () => {
        const date = new Date("2026-10-19T12:00:00Z");
        expect(formatAccountDate(date, "en-US")).toBe("October 19, 2026");
        expect(formatAccountDate(date, "de-DE")).toBe("19. Oktober 2026");
    });
});

describe("account identity presentation", () => {
    it("derives the avatar monogram from the email", () => {
        expect(accountMonogram("alex@example.com")).toBe("A");
        expect(accountMonogram("  émile@example.com")).toBe("É");
        expect(accountMonogram(null)).toBeNull();
        expect(accountMonogram("")).toBeNull();
    });

    it("maps the real sign-in method to copy and never claims Google otherwise", () => {
        expect(signInMethodKey("google")).toBe(
            "ACCOUNT_SIGNED_IN_WITH_GOOGLE_I18N.string",
        );
        expect(signInMethodKey("email")).toBe(
            "ACCOUNT_SIGNED_IN_WITH_EMAIL_I18N.string",
        );
        expect(signInMethodKey(null)).toBeNull();
        expect(signOutBodyKey("google")).toBe(
            "ACCOUNT_SIGN_OUT_CONFIRM_BODY_GOOGLE_I18N.string",
        );
        expect(signOutBodyKey("apple")).toBe(
            "ACCOUNT_SIGN_OUT_CONFIRM_BODY_APPLE_I18N.string",
        );
        expect(signOutBodyKey("email")).toBe(
            "ACCOUNT_SIGN_OUT_CONFIRM_BODY_I18N.string",
        );
    });
});

describe("minimum pending duration", () => {
    function clock() {
        let now = 0;
        const waits: number[] = [];
        return {
            now: () => now,
            advance: (ms: number) => (now += ms),
            waits,
            wait: async (ms: number) => {
                waits.push(ms);
                now += ms;
            },
        };
    }

    it("waits out the remainder after a fast success or failure", async () => {
        const fast = clock();
        await expect(
            settleAfterMinimum(
                async () => {
                    fast.advance(150);
                    return "done";
                },
                400,
                fast.now,
                fast.wait,
            ),
        ).resolves.toBe("done");
        expect(fast.waits).toEqual([250]);

        const failing = clock();
        await expect(
            settleAfterMinimum(
                async () => {
                    failing.advance(100);
                    throw new Error("offline");
                },
                400,
                failing.now,
                failing.wait,
            ),
        ).rejects.toThrow("offline");
        expect(failing.waits).toEqual([300]);
    });

    it("adds no delay when the action already took longer", async () => {
        const slow = clock();
        await settleAfterMinimum(
            async () => {
                slow.advance(900);
            },
            400,
            slow.now,
            slow.wait,
        );
        expect(slow.waits).toEqual([0]);
    });
});
