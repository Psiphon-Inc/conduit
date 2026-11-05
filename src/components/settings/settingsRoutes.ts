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
 * Settings › Support › More Info on native: the first-launch pages in
 * replay mode, then the Home tour — see `useReplayOnboarding`
 * (`src/components/onboarding/useReplayOnboarding.ts`). Web keeps opening
 * Learn more (`LEARN_MORE_URL`, `ConduitSettings.web`).
 */
export const ONBOARDING_REPLAY_HREF = "/(app)/onboarding?replay=1" as Href;
