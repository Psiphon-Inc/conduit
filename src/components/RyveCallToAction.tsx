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
import { Platform, Text, View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useModal } from "@/src/components/ModalStore";
import { QR_MIN_MODULE_PX, qrModuleCount } from "@/src/components/QRDisplay";
import { RevealableQR } from "@/src/components/RevealableQR";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { RyveCloseButton } from "@/src/components/ryve/RyveHandoffModals";
import { Button } from "@/src/components/ui/Button";

/** White margin around the claim QR (px), inside its size. */
const CLAIM_QR_QUIET_ZONE = 12;
/** Claim QR size for ordinary codes (px, quiet zone included). */
const CLAIM_QR_BASE_SIZE = 240;
/** Module edge a dense code (claim bundle) grows towards, room permitting. */
const CLAIM_QR_TARGET_MODULE_PX = 3;

/**
 * Size (px, quiet zone included) of the claim QR for `link` in the claim
 * panel, or null when no legible code fits — the panel then shows the
 * too-long message instead.
 *
 * Ordinary codes (one station) keep 240 px. A denser code (a claim bundle,
 * up to QR version 40) grows towards 3 px modules, up to the panel's content
 * width (`MorphModalPanel`: 16 px screen margins, max width 400 on web / 360
 * native, 0.5 px border, 24 px padding). It is drawn only if its modules
 * stay at least `QR_MIN_MODULE_PX` (2 px, a heuristic) at that size; never
 * smaller. In practice 2–4
 * stations render on a 320 px phone, about 8 on 390 px, and a full
 * 16-station bundle never fits (beyond version 40 with names, or under 2 px
 * modules without).
 */
export function ryveClaimQRSize(
    link: string,
    windowWidth: number,
    platform: string = Platform.OS,
): number | null {
    const modules = qrModuleCount(link);
    if (modules === null) return null;
    const panelWidth = Math.min(
        windowWidth - 32,
        platform === "web" ? 400 : 360,
    );
    // 0.5 px border and 24 px padding on each side.
    const contentWidth = Math.floor(panelWidth - 49);
    const wanted = Math.max(
        CLAIM_QR_BASE_SIZE,
        modules * CLAIM_QR_TARGET_MODULE_PX + CLAIM_QR_QUIET_ZONE * 2,
    );
    const size = Math.max(160, Math.min(wanted, contentWidth));
    const modulePx = (size - CLAIM_QR_QUIET_ZONE * 2) / modules;
    return modulePx >= QR_MIN_MODULE_PX ? size : null;
}

/**
 * Web/iOS claim handoff (no reliable install detection): one centred glass
 * panel with the claim. Open in Ryve opens the deep link (it works when the
 * browser can hand the custom scheme to an installed Ryve; a refusal shows
 * an inline notice); “Scan this QR code…” behind the shared Reveal QR gate
 * covers a desktop browser with Ryve on a phone; Get Ryve ↗ opens the Ryve
 * site. `firstUse` (the first tap on this browser) titles it with the option C
 * explainer copy, so the explanation costs no extra step; later taps show
 * “Claim rewards in Ryve”. `link` is built once by the Ryve owner
 * (`planRyveClaim`), so the button and QR never carry different identities;
 * a link with no legible QR at this width (`ryveClaimQRSize`: beyond QR
 * version 40, or modules under 2 px, e.g. a large bundle) shows a truthful
 * message instead of a QR.
 */
export function RyveClaimModalContent({
    link,
    source = null,
    openLink,
    openStore,
    firstUse = false,
}: {
    readonly link: string;
    readonly firstUse?: boolean;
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
    const title = t(
        firstUse
            ? "RYVE_EXPLAINER_TITLE_I18N.string"
            : "CLAIM_REWARDS_IN_RYVE_I18N.string",
    );
    const qrSize = React.useMemo(
        () => ryveClaimQRSize(link, win.width),
        [link, win.width],
    );
    const encodable = qrSize !== null;
    const bodyStyle = {
        fontFamily: "JuraMedium",
        fontSize: 15,
        lineHeight: 22,
        color: textColor,
    } as const;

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
                    {firstUse ? (
                        <Text testID="ryve-claim-explainer" style={bodyStyle}>
                            {t("RYVE_EXPLAINER_BODY_I18N.string")}
                        </Text>
                    ) : null}
                    <Text
                        testID={
                            encodable ? undefined : "ryve-claim-qr-too-long"
                        }
                        style={bodyStyle}
                    >
                        {t(
                            encodable
                                ? "SCAN_THIS_FROM_RYVE_APP_I18N.string"
                                : "RYVE_QR_TOO_LONG_I18N.string",
                        )}
                    </Text>
                    {encodable ? (
                        <View style={{ alignItems: "center" }}>
                            <RevealableQR
                                data={link}
                                size={qrSize}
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
                                    quietZone: CLAIM_QR_QUIET_ZONE,
                                    placeholder: "compact",
                                }}
                            />
                        </View>
                    ) : null}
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
