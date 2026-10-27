import { Redirect } from "expo-router";

import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";

/**
 * Web has no local station, so Quiet hours (an Android station setting) is
 * not offered; a direct visit returns to Settings rather than a dead page.
 */
export function QuietHoursScreen() {
    return <Redirect href={SETTINGS_HREF} />;
}
