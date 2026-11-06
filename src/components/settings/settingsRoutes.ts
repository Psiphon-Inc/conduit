import type { Href } from "expo-router";

import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import type { HostedExperienceState } from "@/src/hosted/experience/types";

/** Settings and its pushed sub-pages; tab-root switches replace, rows push. */
export const SETTINGS_HREF = "/(app)/settings" as Href;
export const STATION_NAME_HREF = "/(app)/station-name" as Href;
export const APPEARANCE_HREF = "/(app)/appearance" as Href;
export const ACCOUNT_HREF = "/(app)/account" as Href;
/** Cloud setup (sign-in, then a plan); Settings only links to it. */
export const HOSTED_SETUP_HREF = "/(app)/hosted-setup" as Href;
/**
 * The Dashboard tab with its Cloud view selected (remembered like a tap on
 * the station selector; `useDashboardPreferences`).
 */
export const DASHBOARD_CLOUD_HREF =
    "/(app)/hosted-dashboard?station=cloud" as Href;

/**
 * Settings › General › Conduit Cloud: signed in with an active plan, the
 * Dashboard's Cloud view; signed out, or without a plan, Cloud setup.
 */
export function conduitCloudSettingsHref(
    state: Pick<
        HostedExperienceState,
        "authPhase" | "session" | "entitlementSnapshot"
    >,
): Href {
    const planActive =
        state.authPhase === "authenticated" &&
        state.session != null &&
        isEntitlementAllowed(state.entitlementSnapshot);
    return planActive ? DASHBOARD_CLOUD_HREF : HOSTED_SETUP_HREF;
}

/**
 * Where Conduit Cloud leads right now. During startup the session (and,
 * once signed in, the first entitlement snapshot) may still be loading:
 * that is `resolving`, never “no plan”, so a subscriber is not sent to
 * setup only to be bounced Home once the plan resolves.
 */
export type ConduitCloudSettingsTarget =
    | { readonly kind: "resolving" }
    | { readonly kind: "ready"; readonly href: Href };

export function resolveConduitCloudSettingsTarget({
    state,
    initialSessionResolved,
    snapshotBootstrapPending,
}: {
    readonly state: Parameters<typeof conduitCloudSettingsHref>[0];
    readonly initialSessionResolved: boolean;
    readonly snapshotBootstrapPending: boolean;
}): ConduitCloudSettingsTarget {
    if (!initialSessionResolved || snapshotBootstrapPending)
        return { kind: "resolving" };
    return { kind: "ready", href: conduitCloudSettingsHref(state) };
}

/**
 * How long a tap on Conduit Cloud waits for `resolving` to end before it
 * opens setup anyway (setup shows its own loading and offline states).
 */
export const CONDUIT_CLOUD_RESOLVE_TIMEOUT_MS = 10_000;
/** Owned by the Personal Pairing page/reset; Settings only links to it. */
export const PERSONAL_PAIRING_HREF = "/(app)/personal-pairing" as Href;
/**
 * Daily Quiet hours page (`src/components/quietHours/`). Home and
 * Settings both push it; `from=home` labels its back row “Home”.
 */
export const QUIET_HOURS_HREF = "/(app)/quiet-hours" as Href;
export const QUIET_HOURS_FROM_HOME_HREF =
    "/(app)/quiet-hours?from=home" as Href;
/**
 * Settings › Support › Welcome screens on native: the first-launch pages in
 * replay mode, ending back on Settings — see `useReplayWelcomeScreens`
 * (`src/components/onboarding/useSettingsReplays.ts`). Web has no welcome
 * screens; its Support group opens Learn more instead (`ConduitSettings.web`).
 */
export const WELCOME_SCREENS_REPLAY_HREF =
    "/(app)/onboarding?replay=1&returnTo=settings" as Href;
/** Home, as Settings › Support › Home tour returns to it. */
export const HOME_HREF = "/(app)" as Href;
