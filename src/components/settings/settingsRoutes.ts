import type { Href } from "expo-router";

/** Settings and its pushed sub-pages; tab-root switches replace, rows push. */
export const SETTINGS_HREF = "/(app)/settings" as Href;
export const STATION_NAME_HREF = "/(app)/station-name" as Href;
export const APPEARANCE_HREF = "/(app)/appearance" as Href;
export const ACCOUNT_HREF = "/(app)/account" as Href;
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
