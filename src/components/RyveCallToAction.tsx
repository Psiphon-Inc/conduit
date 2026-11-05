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
import {
    Platform,
    Text,
    type TextStyle,
    View,
    useWindowDimensions,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { QR_MIN_MODULE_PX, qrModuleCount } from "@/src/components/QRDisplay";
import { RevealableQR } from "@/src/components/RevealableQR";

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
 * The claim QR section of the Ryve claim modal (`RyveClaimModal`): “Scan
 * this QR code…” and the code behind the shared Reveal QR gate, for claiming
 * from another phone. `link` is the one link the modal's Open in Ryve opens
 * (`planRyveClaim`), so the button and QR never carry different identities;
 * a link with no legible QR at this width (`ryveClaimQRSize`: beyond QR
 * version 40, or modules under 2 px, e.g. a large bundle) shows a truthful
 * message instead of a QR: “Use Open in Ryve instead” when that button is
 * offered, otherwise (Android without Ryve) “Install Ryve on this phone to
 * claim it”, never pointing at a hidden control.
 */
export function RyveClaimQR({
    link,
    textStyle,
    openInRyveOffered,
    initiallyRevealed = false,
}: {
    readonly link: string;
    readonly textStyle: TextStyle;
    /** Whether the modal offers Open in Ryve next to this QR. */
    readonly openInRyveOffered: boolean;
    /** Shows the code from the start (it can still be hidden by tapping it). */
    readonly initiallyRevealed?: boolean;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    const qrSize = React.useMemo(
        () => ryveClaimQRSize(link, win.width),
        [link, win.width],
    );
    const encodable = qrSize !== null;
    return (
        <View style={{ gap: 12 }}>
            <Text
                testID={encodable ? undefined : "ryve-claim-qr-too-long"}
                style={textStyle}
            >
                {t(
                    encodable
                        ? "SCAN_THIS_FROM_RYVE_APP_I18N.string"
                        : openInRyveOffered
                          ? "RYVE_QR_TOO_LONG_I18N.string"
                          : "RYVE_QR_TOO_LONG_NOT_INSTALLED_I18N.string",
                )}
            </Text>
            {encodable ? (
                <View style={{ alignItems: "center" }}>
                    <RevealableQR
                        data={link}
                        size={qrSize}
                        initiallyRevealed={initiallyRevealed}
                        testID="ryve-claim-qr"
                        qrAccessibilityLabel={t(
                            "RYVE_QR_ACCESSIBILITY_I18N.string",
                        )}
                        qrAccessibilityHint={t(
                            "HIDE_QR_ACCESSIBILITY_HINT_I18N.string",
                        )}
                        appearance={{
                            controlColor: skin.home.text,
                            focusColor: skin.accent,
                            quietZone: CLAIM_QR_QUIET_ZONE,
                            placeholder: "compact",
                        }}
                    />
                </View>
            ) : null}
        </View>
    );
}
