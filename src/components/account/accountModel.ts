import type { HostedAccountSignInMethod } from "@/src/hosted/auth/accountIdentity";

/** Loading states last at least this long so a fast result does not flash. */
export const ACCOUNT_MINIMUM_PENDING_MS = 400;

/**
 * Subscription chip from real entitlement data only. A renewal or end date is
 * shown only when the entitlement reports a valid future `expires_at`;
 * otherwise the chip states what is known without a date.
 */
export type AccountSubscriptionChip =
    | { readonly kind: "renews"; readonly date: string }
    | { readonly kind: "active" }
    | { readonly kind: "ends"; readonly date: string }
    | { readonly kind: "not-renewing" }
    | { readonly kind: "expired" };

export interface AccountSubscriptionSummary {
    /** `null`: no subscription (inactive or unknown status). */
    readonly chip: AccountSubscriptionChip | null;
    /** Active, grace or cancelled-but-not-ended: billing is linked to the account. */
    readonly linked: boolean;
}

/**
 * - `active` + future date → “Renews <date>”; without a usable date → “Active”.
 * - `grace` (payment being retried) → “Active”, never a renewal promise.
 * - `canceled_not_expired` + future date → “Expires <date>”; else “Not renewing”.
 * - `expired` → “Expired”; anything else → no subscription.
 */
export function resolveAccountSubscription({
    status,
    expiresAt,
    nowMs,
    formatDate,
}: {
    readonly status: string | null | undefined;
    readonly expiresAt: string | null | undefined;
    readonly nowMs: number;
    readonly formatDate: (date: Date) => string;
}): AccountSubscriptionSummary {
    const expiresMs = expiresAt ? Date.parse(expiresAt) : Number.NaN;
    const futureDate =
        Number.isFinite(expiresMs) && expiresMs > nowMs
            ? formatDate(new Date(expiresMs))
            : null;
    switch (status) {
        case "active":
            return {
                linked: true,
                chip: futureDate
                    ? { kind: "renews", date: futureDate }
                    : { kind: "active" },
            };
        case "grace":
            return { linked: true, chip: { kind: "active" } };
        case "canceled_not_expired":
            return {
                linked: true,
                chip: futureDate
                    ? { kind: "ends", date: futureDate }
                    : { kind: "not-renewing" },
            };
        case "expired":
            return { linked: false, chip: { kind: "expired" } };
        default:
            return { linked: false, chip: null };
    }
}

/** Long date in the device locale (`undefined` = runtime default), e.g. “October 19, 2026”. */
export function formatAccountDate(date: Date, locale?: string): string {
    return new Intl.DateTimeFormat(locale, {
        month: "long",
        day: "numeric",
        year: "numeric",
    }).format(date);
}

/** Avatar monogram: the email's first character, upper-cased. */
export function accountMonogram(email: string | null): string | null {
    const first = Array.from(email?.trim() ?? "")[0];
    return first ? first.toLocaleUpperCase() : null;
}

/** Translation key for the “Signed in with …” line; `null` when unknown. */
export function signInMethodKey(
    method: HostedAccountSignInMethod | null,
): string | null {
    switch (method) {
        case "google":
            return "ACCOUNT_SIGNED_IN_WITH_GOOGLE_I18N.string";
        case "apple":
            return "ACCOUNT_SIGNED_IN_WITH_APPLE_I18N.string";
        case "email":
            return "ACCOUNT_SIGNED_IN_WITH_EMAIL_I18N.string";
        default:
            return null;
    }
}

/** Sign out confirmation body naming the account type actually used. */
export function signOutBodyKey(
    method: HostedAccountSignInMethod | null,
): string {
    switch (method) {
        case "google":
            return "ACCOUNT_SIGN_OUT_CONFIRM_BODY_GOOGLE_I18N.string";
        case "apple":
            return "ACCOUNT_SIGN_OUT_CONFIRM_BODY_APPLE_I18N.string";
        default:
            return "ACCOUNT_SIGN_OUT_CONFIRM_BODY_I18N.string";
    }
}

/**
 * Runs `action`, then waits out the remainder of `minimumMs` whether it
 * resolved or rejected, so loading never flashes and failures surface after
 * the same minimum.
 */
export async function settleAfterMinimum<T>(
    action: () => Promise<T>,
    minimumMs: number,
    now: () => number = Date.now,
    wait: (ms: number) => Promise<void> = (ms) =>
        new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
    const started = now();
    const remaining = () => Math.max(0, minimumMs - (now() - started));
    try {
        const value = await action();
        await wait(remaining());
        return value;
    } catch (error) {
        await wait(remaining());
        throw error;
    }
}
