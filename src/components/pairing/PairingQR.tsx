/*
 * Copyright (c) 2026, Psiphon Inc.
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
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { canEncodeQRData } from "@/src/components/QRDisplay";
import { RevealableQR } from "@/src/components/RevealableQR";

/** White margin around the pairing code so it scans on the dark skin too. */
const PAIRING_QR_QUIET_ZONE = 12;

/**
 * Personal Pairing QR behind the shared “Reveal QR” gate (same pattern as the
 * Ryve claim QR), used by the Home modal and the Personal Pairing page.
 * `link` must be `usePairingShare().link`: the exact link Copy and Share use
 * (acknowledged ID only; the link does not vary with “Send link in”, only the
 * share message does). `null` (applying, unavailable, no valid name) keeps the
 * code hidden and the reveal control disabled, as Copy/Share are. The gate is
 * keyed by the link, so a reset (or any change of link) collapses it and the
 * old code is never shown for the new link.
 *
 * Hidden, only the compact “Reveal QR” control shows (no reserved square),
 * so the page's Share/Reset and the modal keep their pre-QR layout.
 *
 * `onRevealed` fires once each time the code becomes visible (: a
 * revealed QR counts as shared, see `usePairingShare().markQRRevealed`).
 * `RevealableQR` keeps its revealed state private, so the reveal is observed
 * from the gate's layout: only the revealed code is at least `size` tall
 * (the hidden gate is the compact control). Works for touch, keyboard and
 * screen-reader activation alike.
 *
 * Selectors: `<testID>-qr` (hidden gate), `<testID>-qr-reveal`,
 * `<testID>-qr-code` (revealed code), `<testID>-qr-too-long`.
 */
export function PairingQR({
    link,
    size,
    testID,
    onRevealed,
}: {
    readonly link: string | null;
    readonly size: number;
    readonly testID: string;
    readonly onRevealed?: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const encodable = React.useMemo(
        () => link == null || canEncodeQRData(link),
        [link],
    );
    const revealed = React.useRef(false);

    if (!encodable)
        return (
            <Text
                testID={`${testID}-qr-too-long`}
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    color: skin.home.text,
                    textAlign: "center",
                }}
            >
                {t("PAIRING_QR_TOO_LONG_I18N.string")}
            </Text>
        );

    return (
        <View
            style={{ alignItems: "center" }}
            onLayout={(event) => {
                const isRevealed =
                    link != null && event.nativeEvent.layout.height >= size;
                if (isRevealed && !revealed.current) onRevealed?.();
                revealed.current = isRevealed;
            }}
        >
            <RevealableQR
                key={link ?? "unavailable"}
                data={link ?? ""}
                size={size}
                disabled={link == null}
                testID={`${testID}-qr`}
                qrAccessibilityLabel={t("PAIRING_QR_ACCESSIBILITY_I18N.string")}
                qrAccessibilityHint={t(
                    "HIDE_QR_ACCESSIBILITY_HINT_I18N.string",
                )}
                appearance={{
                    controlColor: skin.home.text,
                    focusColor: skin.accent,
                    quietZone: PAIRING_QR_QUIET_ZONE,
                    // A hidden code must not push Share/Reset (page) or the
                    // modal's height; only the revealed code takes room.
                    placeholder: "compact",
                }}
            />
        </View>
    );
}

/** Code size for a content column `available` px wide, capped for scanning. */
export function pairingQRSize(available: number, max: number): number {
    return Math.max(120, Math.min(max, Math.floor(available)));
}
