import { type View } from "react-native";

import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { useRyveHandoff } from "@/src/components/ryve/useRyveHandoff";

/**
 * The OAT button and Settings › Rewards share this one action (,
 * option C): first-tap explainer, then a direct handoff to Ryve's
 * Conduits screen with the claim `planRyveClaim` builds (every eligible
 * station as a claim bundle by default; one station when the build sets
 * `EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=0`).
 * Pass the tapped control so the modal morphs out of it.
 */
export function useRyveAction(): {
    readonly onOpenRyve: (sourceNode?: View | null) => void;
} {
    const { hostedRyveClaims } = useConduitActions();
    return useRyveHandoff({ hostedClaims: hostedRyveClaims });
}
