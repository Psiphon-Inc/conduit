import { type View } from "react-native";

import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { useRyveHandoff } from "@/src/components/ryve/useRyveHandoff";

/**
 * The OAT button and Settings › Rewards share this one action (,
 * option C): first-tap explainer, then a direct handoff to Ryve's
 * Conduits screen with the one Conduit identity `selectRyveClaim` picks.
 * Pass the tapped control so the modal morphs out of it.
 */
export function useRyveAction(): {
    readonly onOpenRyve: (sourceNode?: View | null) => void;
} {
    const { hostedRyveClaim } = useConduitActions();
    return useRyveHandoff({ hostedClaim: hostedRyveClaim });
}
