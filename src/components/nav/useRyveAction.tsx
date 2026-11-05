import { usePathname, useRootNavigationState, useRouter } from "expo-router";
import React from "react";

import { useConduitActions } from "@/src/components/ConduitActionsContext";
import {
    appStackRouteNames,
    isNavigationTabRoot,
    navigationTabForPath,
    planTabSwitch,
} from "@/src/components/nav/navigationPolicy";
import { useRyveHandoff } from "@/src/components/ryve/useRyveHandoff";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";

/**
 * The OAT button and Settings › Rewards share this one action: every tap
 * opens the Ryve claim modal (`useRyveHandoff`)
 * with the claim `planRyveClaim` builds (every eligible station as a claim
 * bundle by default; one station when the build sets
 * `EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=0`), leaving out stations Ryve on this
 * device reports claimed. `onClaimAgain` (Settings › Rewards) warns first
 * and then claims every station; `claimSummary` is what Settings › Rewards
 * shows. Pass the tapped control so the modal morphs out of it.
 */
export function useRyveAction(): ReturnType<typeof useRyveHandoff> {
    const { hostedRyveClaimsSource, ryveClaimStatus } = useConduitActions();
    const openSettings = useOpenSettingsTab();
    return useRyveHandoff({
        hostedClaims: hostedRyveClaimsSource,
        claimStatus: ryveClaimStatus,
        openSettings,
    });
}

/**
 * Switches to the Settings tab as the navigation does (`planTabSwitch`);
 * undefined while the Settings tab root is already showing.
 */
function useOpenSettingsTab(): (() => void) | undefined {
    const router = useRouter();
    const path = usePathname();
    const rootState = useRootNavigationState();
    const stack = appStackRouteNames(rootState);
    const latest = React.useRef(stack);
    React.useLayoutEffect(() => {
        latest.current = stack;
    });
    const open = React.useCallback(() => {
        for (const step of planTabSwitch(latest.current, "settings")) {
            if (step.type === "dismissAll") router.dismissAll();
            else if (step.type === "dismissTo") router.dismissTo("/(app)");
            else if (step.type === "replace") router.replace("/(app)");
            else router.push(SETTINGS_HREF);
        }
    }, [router]);
    const onSettings =
        isNavigationTabRoot(path) && navigationTabForPath(path) === "settings";
    return onSettings ? undefined : open;
}
