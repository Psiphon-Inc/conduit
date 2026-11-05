import * as Haptics from "expo-haptics";

/**
 * Press-and-hold needed to turn a LIVE station off, shared by the Home header
 * switch and the This Device orb so both fill their progress at the same pace.
 */
export const STATION_HOLD_MS = 1000;

/** The haptic both hold controls play when a hold turns the station off. */
export function playStationHoldCompleteHaptic(): void {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}
