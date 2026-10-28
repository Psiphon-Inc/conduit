import { Redirect } from "expo-router";

import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";

/**
 * Web has no local station, so Quiet hours (an Android station setting) is
 * not offered and no schedule is faked: a direct visit returns to Settings.
 */
export function QuietHoursScreen() {
    return <Redirect href={SETTINGS_HREF} />;
}
