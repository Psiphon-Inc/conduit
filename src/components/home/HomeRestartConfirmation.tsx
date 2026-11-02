import * as Haptics from "expo-haptics";
import React from "react";
import { useTranslation } from "react-i18next";

import { useModal } from "@/src/components/ModalStore";
import {
    RestartConfirmation,
    RestartConfirmationDialogActions,
} from "@/src/components/RestartConfirmation";
import { MorphModalPanel } from "@/src/components/home/MorphModalPanel";
import type {
    InproxyRuntimeSettings,
    RuntimeSettingsSnapshot,
} from "@/src/inproxy/runtimeSettings";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";

/** The shared consent is visible while confirming or while a confirmed edit applies. */
export function needsRestartConsentUi(state: RuntimeSettingsSnapshot): boolean {
    return (
        state.phase === "confirming" ||
        (state.phase === "applying" && state.restartConfirmed)
    );
}

/**
 * Opens `HomeRestartConfirmation` while the owner needs consent and the
 * calling screen is focused, so only the visible screen (Home, Settings or
 * Quiet hours) presents it. The owner only asks when a running station has
 * connected peers (or an unknown count/state); otherwise no modal appears.
 */
export function useRestartConsentPrompt(focused: boolean): void {
    const { owner, state } = useInproxyRuntimeSettings();
    const { openModal } = useModal();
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
}

/**
 * The shared release-to-apply consent (Home, Settings, Quiet hours): the existing RestartConfirmation in a
 * centred, nondismissible ModalStore panel, its buttons in the panel's pinned
 * `actions`. Cancel restores the effective values; Confirm restarts (stats
 * reset). Pending work blocks both buttons.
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
    const pending = state.phase === "applying";
    const onConfirm = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        owner.confirm();
    };
    const onCancel = () => owner.cancel();
    return (
        <MorphModalPanel
            dismissible={false}
            onDismissed={completeModal}
            accessibilityLabel={t("CONFIRM_CHANGES_I18N.string")}
            testID="home-restart-confirmation"
            actions={() => (
                <RestartConfirmationDialogActions
                    pending={pending}
                    onConfirm={onConfirm}
                    onCancel={onCancel}
                />
            )}
        >
            {(close) => {
                closeRef.current = close;
                return <RestartConfirmation layout="dialog" />;
            }}
        </MorphModalPanel>
    );
}
