import type { Href } from "expo-router";

/**
 * Personal Pairing page opened from Home's global Personal Pairing card:
 * the page's back row then reads “‹ Home” (`PairingHeader`).
 */
export const PERSONAL_PAIRING_FROM_HOME_HREF =
    "/(app)/personal-pairing?from=home" as Href;
