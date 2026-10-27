import type { Href } from "expo-router";

/** Settings and its pushed sub-pages; tab-root switches replace, rows push. */
export const SETTINGS_HREF = "/(app)/settings" as Href;
export const STATION_NAME_HREF = "/(app)/station-name" as Href;
export const APPEARANCE_HREF = "/(app)/appearance" as Href;
export const ACCOUNT_HREF = "/(app)/account" as Href;
/** Owned by (Personal Pairing page/reset); Settings only links to it. */
export const PERSONAL_PAIRING_HREF = "/(app)/personal-pairing" as Href;
/** Retained More Info behaviour on native until . */
export const MORE_INFO_HREF = "/(app)/onboarding" as Href;
