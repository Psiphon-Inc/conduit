import React from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { useDiagnosticsAction } from "@/src/components/settings/DiagnosticsConfirmModal";
import {
    SettingsGroup,
    SettingsRow,
    SettingsTitle,
} from "@/src/components/settings/SettingsRows";
import { SettingsBackdrop } from "@/src/components/settings/SettingsScreenFrame";
import { ToastProvider } from "@/src/components/ui/Toast";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import type { DiagnosticsSendResult } from "@/src/inproxy/types";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const SETTINGS_STATES_SCENARIO_ID = "settings-states";

type DiagnosticsOutcome = DiagnosticsSendResult | "hang";

function readOutcome(): DiagnosticsOutcome {
    const value = new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
    ).get("diagnostics");
    const outcomes: readonly DiagnosticsOutcome[] = [
        "sent",
        "queued",
        "failed",
        "unavailable",
        "hang",
    ];
    return outcomes.find((outcome) => outcome === value) ?? "sent";
}

/**
 * Visual-lab Settings (`/orb-lab?scenario=settings-states`): the Android
 * Settings composition the browser route cannot show (Send Diagnostic as an
 * action row, This Device › Station settings) with the real S12 confirm,
 * Loading and toast driven by a fixture result — nothing is uploaded.
 * `diagnostics=sent|queued|failed|unavailable|hang` picks the result, which
 * arrives after 1.2s (the native observation would take as long as upload).
 */
function SettingsLabContent() {
    const { t } = useTranslation();
    const outcome = React.useMemo(readOutcome, []);
    const send = React.useCallback(async (): Promise<DiagnosticsSendResult> => {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (outcome === "hang") await new Promise(() => {});
        return outcome === "hang" ? "failed" : outcome;
    }, [outcome]);
    const openDiagnostics = useDiagnosticsAction(send);
    const row = React.useRef<View>(null);
    return (
        <View style={{ flex: 1 }}>
            <SettingsBackdrop />
            <ScrollView
                contentContainerStyle={{
                    width: "100%",
                    maxWidth: APP_MAX_CONTENT_WIDTH,
                    alignSelf: "center",
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 96,
                    gap: 20,
                }}
            >
                <View testID="settings-lab" style={{ gap: 20 }}>
                    <SettingsTitle title={t("SETTINGS_I18N.string")} />
                    <SettingsGroup heading={t("HOME_THIS_DEVICE_I18N.string")}>
                        <SettingsRow
                            label={t("HOME_STATION_SETTINGS_I18N.string")}
                            secondary={t(
                                "SETTINGS_LOCAL_STATION_DESCRIPTION_I18N.string",
                            )}
                        />
                    </SettingsGroup>
                    <SettingsGroup heading={t("SETTINGS_SUPPORT_I18N.string")}>
                        <SettingsRow
                            icon="more-info"
                            label={t("MORE_INFO_I18N.string")}
                            chevron
                            onPress={() => {}}
                        />
                        <SettingsRow
                            ref={row}
                            testID="settings-diagnostic"
                            icon="send"
                            label={t("SEND_DIAGNOSTIC_I18N.string")}
                            divider
                            onPress={() => openDiagnostics(row.current)}
                        />
                    </SettingsGroup>
                </View>
            </ScrollView>
        </View>
    );
}

/** Full-window lab stage with the shared screenshot readiness marker. */
export function SettingsStatesLab({
    skinId,
    ready,
}: {
    readonly skinId: AppSkinId;
    readonly ready: boolean;
}) {
    return (
        <AppSkinPreview skinId={skinId}>
            <div
                data-visualready={ready ? "true" : "false"}
                data-visualstage="native"
                style={{
                    width: "100vw",
                    height: "100vh",
                    position: "relative",
                    overflow: "hidden",
                    display: "flex",
                }}
            >
                <NavigationClearanceProvider>
                    <ToastProvider>
                        <ModalProvider>
                            <SettingsLabContent key={skinId} />
                            <ModalHost />
                        </ModalProvider>
                    </ToastProvider>
                </NavigationClearanceProvider>
            </div>
        </AppSkinPreview>
    );
}
