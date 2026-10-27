import React from "react";

import { useModal } from "@/src/components/ModalStore";
import {
    HomeRestartConfirmation,
    needsRestartConsentUi,
} from "@/src/components/home/HomeRestartConfirmation";
import {
    ThisDeviceCard,
    type ThisDeviceNotice,
} from "@/src/components/home/ThisDeviceCard";
import {
    resolveQuietHoursSummary,
    resolveThisDeviceCapacity,
    sameRuntimeConfiguration,
} from "@/src/components/home/homeStationModel";
import { INPROXY_MIN_PERSONAL_CLIENTS } from "@/src/constants";
import { useInproxyContext } from "@/src/inproxy/context";
import {
    useInproxyActivityStatsReady,
    useInproxyCurrentCommonConnectedClients,
    useInproxyCurrentPersonalConnectedClients,
    useInproxyStatus,
} from "@/src/inproxy/hooks";
import type { RuntimeSettingsSnapshot } from "@/src/inproxy/runtimeSettings";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";

/** Inline This Device notice derived from the shared owner, never from requested values. */
export function resolveThisDeviceNotice(
    state: RuntimeSettingsSnapshot,
): ThisDeviceNotice {
    if (state.error === "load-failed") return "load-failed";
    if (state.error === "invalid") return "invalid";
    if (state.error) return "apply-failed";
    // Start-during-write race: storage holds newer values than the running station.
    if (
        state.station === "RUNNING" &&
        state.persisted !== null &&
        !sameRuntimeConfiguration(state.persisted, state.baseline)
    )
        return "next-start";
    return null;
}

/**
 * Android-only This Device card wired to the shared runtime owner: live
 * slider preview via `stage`, `release` on finger-up, and the existing restart
 * confirmation in a centred modal while Home is focused.
 */
export function ThisDeviceSection({
    expanded,
    onToggle,
    focused,
    onOpenQuietHours,
    scrollRef,
    initialSettingsOpen = false,
}: {
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly focused: boolean;
    readonly onOpenQuietHours: () => void;
    readonly scrollRef: React.RefObject<any>;
    readonly initialSettingsOpen?: boolean;
}) {
    const { owner, state } = useInproxyRuntimeSettings();
    const { inproxyParameters, isPersonalPairingReady } = useInproxyContext();
    const { data: status } = useInproxyStatus();
    const { data: statsReady } = useInproxyActivityStatsReady();
    const { data: publicConnected } = useInproxyCurrentCommonConnectedClients();
    const { data: personalConnected } =
        useInproxyCurrentPersonalConnectedClients();
    const { openModal } = useModal();
    const running = status === "RUNNING";

    const consent = needsRestartConsentUi(state);
    const consentOpen = React.useRef(false);
    React.useEffect(() => {
        if (!consent) {
            consentOpen.current = false;
            return;
        }
        if (!focused || consentOpen.current) return;
        consentOpen.current = true;
        openModal(<HomeRestartConfirmation owner={owner} />, {
            dismissible: false,
            initialFocusTestID: "runtime-settings-cancel",
        });
    }, [consent, focused, openModal, owner]);

    const notice = resolveThisDeviceNotice(state);
    return (
        <ThisDeviceCard
            expanded={expanded}
            onToggle={onToggle}
            capacity={resolveThisDeviceCapacity({
                running,
                publicConnected,
                personalConnected,
                configured: state.baseline,
            })}
            metricsPending={running && !statsReady}
            controls={{
                baseline: state.baseline,
                desired: state.desired,
                personalMin: inproxyParameters.personalCompartmentId
                    ? INPROXY_MIN_PERSONAL_CLIENTS
                    : 0,
                disabled:
                    !state.ready ||
                    state.phase === "applying" ||
                    state.error === "load-failed" ||
                    !isPersonalPairingReady,
                onStage: (patch) => owner.stage(patch),
                onRelease: (patch) => {
                    owner.release(patch);
                },
            }}
            quietHours={resolveQuietHoursSummary(state.baseline)}
            onOpenQuietHours={onOpenQuietHours}
            notice={notice}
            onRetry={
                notice === "load-failed"
                    ? () => owner.reload()
                    : notice === "apply-failed"
                      ? () => {
                            owner.release();
                        }
                      : undefined
            }
            scrollRef={scrollRef}
            initialSettingsOpen={initialSettingsOpen}
        />
    );
}
