import * as Haptics from "expo-haptics";
import React from "react";
import { useTranslation } from "react-i18next";

import { useModal } from "@/src/components/ModalStore";
import { RestartConfirmation } from "@/src/components/RestartConfirmation";
import { MorphModalPanel } from "@/src/components/home/MorphModalPanel";
import type {
    InproxyRuntimeSettings,
    RuntimeSettingsSnapshot,
} from "@/src/inproxy/runtimeSettings";

/** The shared consent is visible while confirming or while a confirmed edit applies. */
export function needsRestartConsentUi(state: RuntimeSettingsSnapshot): boolean {
    return (
        state.phase === "confirming" ||
        (state.phase === "applying" && state.restartConfirmed)
    );
}

/**
 * Home's release-to-apply consent: the existing RestartConfirmation in a
 * centred, nondismissible ModalStore panel. Cancel restores the effective
 * values; Confirm restarts (stats reset). Pending work blocks both buttons.
 * Closes itself once the owner leaves the consent phases.
 */
export function HomeRestartConfirmation({
    owner,
}: {
    readonly owner: InproxyRuntimeSettings;
}) {
    const { t } = useTranslation();
    const { completeModal } = useModal();
    const state = React.useSyncExternalStore(
        owner.subscribe,
        owner.getSnapshot,
        owner.getSnapshot,
    );
    const visible = needsRestartConsentUi(state);
    const closeRef = React.useRef<(() => void) | null>(null);
    React.useEffect(() => {
        if (!visible) closeRef.current?.();
    }, [visible]);
    return (
        <MorphModalPanel
            dismissible={false}
            onDismissed={completeModal}
            accessibilityLabel={t("CONFIRM_CHANGES_I18N.string")}
            testID="home-restart-confirmation"
        >
            {(close) => {
                closeRef.current = close;
                return (
                    <RestartConfirmation
                        layout="dialog"
                        pending={state.phase === "applying"}
                        onConfirm={() => {
                            Haptics.impactAsync(
                                Haptics.ImpactFeedbackStyle.Medium,
                            );
                            owner.confirm();
                        }}
                        onCancel={() => owner.cancel()}
                    />
                );
            }}
        </MorphModalPanel>
    );
}
