import * as Linking from "expo-linking";
import React from "react";
import { useTranslation } from "react-i18next";
import { Platform, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { useModal } from "@/src/components/ModalStore";
import { useOpenLocalRyve } from "@/src/components/RyveCallToAction";
import { getRyveInstallUrl } from "@/src/components/ryveClaim";
import { Button } from "@/src/components/ui/Button";
import { GlassSurface } from "@/src/components/ui/GlassSurface";

function RyveLinkFailure() {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { closeModal } = useModal();
    const [pending, setPending] = React.useState(false);
    return (
        <View
            style={{
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                padding: 24,
            }}
        >
            <GlassSurface
                style={{
                    backgroundColor: skin.sharedSurface,
                    maxWidth: 360,
                    padding: 24,
                    gap: 16,
                }}
            >
                <Text
                    accessibilityRole="alert"
                    style={{
                        color: skin.text,
                        fontFamily: "JuraMedium",
                        fontSize: 16,
                    }}
                >
                    {t("RYVE_LINK_FAILURE_I18N.string")}
                </Text>
                <Button
                    label={t("TRY_AGAIN_I18N.string")}
                    loading={pending}
                    onPress={() => {
                        setPending(true);
                        void Linking.openURL(getRyveInstallUrl())
                            .then(closeModal)
                            .catch(() => {})
                            .finally(() => setPending(false));
                    }}
                />
                <Button
                    variant="secondary"
                    label={t("CLOSE_I18N.string")}
                    onPress={closeModal}
                />
            </GlassSurface>
        </View>
    );
}

/** Stable OAT action interface for ; delegates to the existing platform-aware claim owner. */
export function useRyveAction(): { readonly onOpenRyve: () => void } {
    const { openRyveClaimModal, hostedRyveClaim } = useConduitActions();
    const local = useOpenLocalRyve();
    const { openModal } = useModal();
    const onOpenRyve = React.useCallback(() => {
        if (Platform.OS === "android") local();
        else if (hostedRyveClaim) openRyveClaimModal(hostedRyveClaim);
        else
            void Linking.openURL(getRyveInstallUrl()).catch(() => {
                // Keep launch failures actionable without inventing a hosted identity.
                openModal(<RyveLinkFailure />);
            });
    }, [local, hostedRyveClaim, openRyveClaimModal, openModal]);
    return { onOpenRyve };
}
