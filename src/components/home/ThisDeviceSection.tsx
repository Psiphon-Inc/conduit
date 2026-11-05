import React from "react";

import { useRestartConsentPrompt } from "@/src/components/home/HomeRestartConfirmation";
import { useStationSettingsModel } from "@/src/components/home/StationSettings";
import { ThisDeviceCard } from "@/src/components/home/ThisDeviceCard";
import {
    isThisDeviceWaitingForPeers,
    resolveThisDeviceCapacity,
} from "@/src/components/home/homeStationModel";
import {
    useInproxyActivityStatsReady,
    useInproxyCurrentAnnouncingWorkers,
    useInproxyCurrentCommonConnectedClients,
    useInproxyCurrentPersonalConnectedClients,
    useInproxyStatus,
} from "@/src/inproxy/hooks";

export { resolveThisDeviceNotice } from "@/src/components/home/StationSettings";

/**
 * Android-only This Device card wired to the shared runtime owner through
 * `useStationSettingsModel` (the same model Settings › This Device renders):
 * live slider preview via `stage`, `release` on finger-up, and the restart
 * confirmation in a centred modal while Home is focused — shown only when the
 * owner asks (running with connected peers, or unknown).
 */
export function ThisDeviceSection({
    expanded,
    onToggle,
    focused,
    onOpenQuietHours,
    scrollRef,
    initialSettingsOpen = false,
    emphasis = null,
    onTurnOn,
}: {
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly focused: boolean;
    readonly onOpenQuietHours: () => void;
    readonly scrollRef: React.RefObject<any>;
    readonly initialSettingsOpen?: boolean;
    readonly emphasis?: "personal" | null;
    /** Passed only while the displayed station state is off. */
    readonly onTurnOn?: () => void;
}) {
    const model = useStationSettingsModel();
    const { data: status } = useInproxyStatus();
    const { data: statsReady } = useInproxyActivityStatsReady();
    const { data: publicConnected } = useInproxyCurrentCommonConnectedClients();
    const { data: personalConnected } =
        useInproxyCurrentPersonalConnectedClients();
    const { data: announcing } = useInproxyCurrentAnnouncingWorkers();
    const running = status === "RUNNING";
    useRestartConsentPrompt(focused);
    const capacity = resolveThisDeviceCapacity({
        running,
        publicConnected,
        personalConnected,
        configured: model.controls.baseline,
    });

    return (
        <ThisDeviceCard
            expanded={expanded}
            onToggle={onToggle}
            capacity={capacity}
            metricsPending={running && !statsReady}
            waitingForPeers={isThisDeviceWaitingForPeers({
                running,
                statsReady,
                connected: capacity.total.connected,
                announcing,
            })}
            controls={model.controls}
            quietHours={model.quietHours}
            onOpenQuietHours={onOpenQuietHours}
            notice={model.notice}
            onRetry={model.onRetry}
            scrollRef={scrollRef}
            initialSettingsOpen={initialSettingsOpen}
            emphasis={emphasis}
            onTurnOn={onTurnOn}
        />
    );
}
