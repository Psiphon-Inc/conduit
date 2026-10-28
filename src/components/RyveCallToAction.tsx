/*
 * Copyright (c) 2025, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import React from "react";
import { useTranslation } from "react-i18next";
import { Text, View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useModal } from "@/src/components/ModalStore";
import { RevealableQR } from "@/src/components/RevealableQR";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { RyveCloseButton } from "@/src/components/ryve/RyveHandoffModals";
import { Button } from "@/src/components/ui/Button";

/** Panel content width at 16px screen margins and 24px padding, capped for scanning. */
function claimQRSize(windowWidth: number): number {
    return Math.max(160, Math.min(240, Math.floor(windowWidth - 80)));
}

/**
 * Web/iOS claim handoff (no reliable install detection): the centred glass
 * panel “Claim rewards in Ryve” with the hosted station's claim. Open in Ryve
 * opens the same deep link the QR encodes (it works when the browser can
 * hand the link to an installed Ryve; a refusal shows an inline notice);
 * “Scan this QR code…” behind the shared Reveal QR gate covers a desktop
 * browser with Ryve on a phone; Get Ryve ↗ opens the Ryve site. `link` is
 * built once by the Ryve owner (`useRyveHandoff`), so the button and QR can
 * never carry different identities.
 */
export function RyveClaimModalContent({
    link,
    source = null,
    openLink,
    openStore,
}: {
    readonly link: string;
    readonly source?: ModalSourceRect | null;
    /** Opens `link`; rejects when the platform refuses it. */
    readonly openLink: (url: string) => Promise<void>;
    readonly openStore: () => Promise<void>;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { closeModal } = useModal();
    const win = useWindowDimensions();
    const [notice, setNotice] = React.useState<string | null>(null);
    const textColor = skin.home.text;
    const title = t("CLAIM_REWARDS_IN_RYVE_I18N.string");

    return (
        <MorphModalPanel
            source={source}
            onDismissed={closeModal}
            accessibilityLabel={title}
            testID="ryve-claim"
            actions={() => (
                <View style={{ gap: 10, paddingTop: 8 }}>
                    <Button
                        testID="ryve-claim-open"
                        label={t("OPEN_IN_RYVE_I18N.string")}
                        onPress={() => {
                            setNotice(null);
                            void openLink(link).catch(() =>
                                setNotice(t("RYVE_LINK_FAILURE_I18N.string")),
                            );
                        }}
                    />
                    <Button
                        testID="ryve-claim-get"
                        variant="secondary"
                        label={t("GET_RYVE_EXTERNAL_I18N.string")}
                        onPress={() => {
                            setNotice(null);
                            void openStore().catch(() =>
                                setNotice(t("RYVE_STORE_FAILURE_I18N.string")),
                            );
                        }}
                    />
                </View>
            )}
        >
            {(close) => (
                <View style={{ gap: 12 }}>
                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "flex-start",
                            gap: 10,
                        }}
                    >
                        <Text
                            accessibilityRole="header"
                            style={{
                                flex: 1,
                                fontFamily: "JuraBold",
                                fontSize: 22,
                                lineHeight: 28,
                                color: textColor,
                            }}
                        >
                            {title}
                        </Text>
                        <RyveCloseButton
                            testID="ryve-claim-close"
                            color={textColor}
                            onPress={close}
                        />
                    </View>
                    <Text
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 15,
                            lineHeight: 22,
                            color: textColor,
                        }}
                    >
                        {t("SCAN_THIS_FROM_RYVE_APP_I18N.string")}
                    </Text>
                    <View style={{ alignItems: "center" }}>
                        <RevealableQR
                            data={link}
                            size={claimQRSize(win.width)}
                            testID="ryve-claim-qr"
                            qrAccessibilityLabel={t(
                                "RYVE_QR_ACCESSIBILITY_I18N.string",
                            )}
                            qrAccessibilityHint={t(
                                "HIDE_QR_ACCESSIBILITY_HINT_I18N.string",
                            )}
                            appearance={{
                                controlColor: textColor,
                                focusColor: skin.accent,
                                quietZone: 12,
                                placeholder: "compact",
                            }}
                        />
                    </View>
                    {notice ? (
                        <Text
                            testID="ryve-claim-notice"
                            accessibilityRole="alert"
                            style={{
                                fontFamily: "JuraMedium",
                                fontSize: 14,
                                lineHeight: 20,
                                color: skin.home.errorText,
                            }}
                        >
                            {notice}
                        </Text>
                    ) : null}
                </View>
            )}
        </MorphModalPanel>
    );
}
