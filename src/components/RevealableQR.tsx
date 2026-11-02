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
import { Pressable, Text, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { QRDisplay } from "@/src/components/QRDisplay";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { palette } from "@/src/styles";

/**
 * Optional look for the reveal gate. Omitted, the gate renders exactly as the
 * Ryve claim QR always has (accent control in a bordered same-size square, QR
 * edge to edge, no focus ring).
 */
export interface RevealableQRAppearance {
    /** Reveal control border and label colour. */
    readonly controlColor: string;
    /** Web keyboard focus ring colour; also gives the control a 44px target. */
    readonly focusColor?: string;
    /** White margin around the code so it scans on dark surfaces. */
    readonly quietZone?: number;
    /**
     * `square` (default, Ryve) reserves the code's footprint while hidden;
     * `compact` shows only the Reveal QR control, so a hidden code does not
     * push the rest of a page down.
     */
    readonly placeholder?: "square" | "compact";
}

/**
 * The “Reveal QR” gate shared by the Ryve claim QR and Personal Pairing: the
 * code is hidden by default behind a “Reveal QR” control (in a same-size
 * square unless `compact`), and tapping the revealed code hides it again.
 * `disabled` keeps the code hidden and the control inert. The revealed state
 * is local: callers remount (React `key`) to collapse it when the encoded
 * content changes identity. `onRevealedChange` reports every change of the
 * code's visibility (touch, keyboard or screen reader alike): `true` when it
 * becomes visible (including on mount when `initiallyRevealed`), `false`
 * when it is hidden again or `disabled` hides it.
 */
export function RevealableQR({
    data,
    size,
    initiallyRevealed = false,
    disabled = false,
    testID,
    qrAccessibilityLabel,
    qrAccessibilityHint,
    appearance,
    onRevealedChange,
}: {
    readonly data: string;
    readonly size: number;
    readonly initiallyRevealed?: boolean;
    readonly disabled?: boolean;
    /** Prefix: `<testID>-reveal` (control) and `<testID>-code` (revealed QR). */
    readonly testID?: string;
    /** Accessible name of the revealed code (never the encoded text). */
    readonly qrAccessibilityLabel?: string;
    readonly qrAccessibilityHint?: string;
    readonly appearance?: RevealableQRAppearance;
    readonly onRevealedChange?: (revealed: boolean) => void;
}) {
    const [revealed, setRevealed] = React.useState(initiallyRevealed);
    const visible = revealed && !disabled;
    const onRevealedChangeRef = React.useRef(onRevealedChange);
    onRevealedChangeRef.current = onRevealedChange;
    const reported = React.useRef(false);
    React.useEffect(() => {
        if (reported.current === visible) return;
        reported.current = visible;
        onRevealedChangeRef.current?.(visible);
    }, [visible]);

    if (visible)
        return (
            <RevealedCode
                data={data}
                size={size}
                testID={testID ? `${testID}-code` : undefined}
                accessibilityLabel={qrAccessibilityLabel}
                accessibilityHint={qrAccessibilityHint}
                appearance={appearance}
                onHide={() => setRevealed(false)}
            />
        );

    return (
        <HiddenCode
            size={size}
            disabled={disabled}
            testID={testID}
            appearance={appearance}
            onReveal={() => setRevealed(true)}
        />
    );
}

/**
 * Each state owns its focus/hover tracking: the pressed control unmounts
 * without a blur, so shared state would leave a stale focus ring.
 */
function RevealedCode({
    data,
    size,
    testID,
    accessibilityLabel,
    accessibilityHint,
    appearance,
    onHide,
}: {
    readonly data: string;
    readonly size: number;
    readonly testID?: string;
    readonly accessibilityLabel?: string;
    readonly accessibilityHint?: string;
    readonly appearance?: RevealableQRAppearance;
    readonly onHide: () => void;
}) {
    const focusColor = appearance?.focusColor;
    const {
        focusStyle,
        hovered: _hovered,
        ...interaction
    } = useControlInteraction(focusColor ?? "transparent");
    const quietZone = appearance?.quietZone ?? 0;
    return (
        <Pressable
            testID={testID}
            accessibilityRole={accessibilityLabel ? "button" : undefined}
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={accessibilityHint}
            {...(focusColor ? interaction : null)}
            onPress={onHide}
            style={focusColor ? [{ borderRadius: 12 }, focusStyle] : null}
        >
            {quietZone > 0 ? (
                <View
                    style={{
                        padding: quietZone,
                        borderRadius: 12,
                        backgroundColor: palette.white,
                    }}
                >
                    <QRDisplay data={data} size={size - quietZone * 2} />
                </View>
            ) : (
                <QRDisplay data={data} size={size} />
            )}
        </Pressable>
    );
}

function HiddenCode({
    size,
    disabled,
    testID,
    appearance,
    onReveal,
}: {
    readonly size: number;
    readonly disabled: boolean;
    readonly testID?: string;
    readonly appearance?: RevealableQRAppearance;
    readonly onReveal: () => void;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const controlColor = appearance?.controlColor ?? skin.accent;
    const focusColor = appearance?.focusColor;
    const {
        focusStyle,
        hovered: _hovered,
        ...interaction
    } = useControlInteraction(focusColor ?? "transparent");
    const compact = appearance?.placeholder === "compact";
    return (
        <View
            testID={testID}
            style={
                compact
                    ? { alignItems: "center" }
                    : {
                          width: size,
                          height: size,
                          justifyContent: "center",
                          alignItems: "center",
                          borderRadius: 15,
                          overflow: "hidden",
                          borderWidth: 1,
                      }
            }
        >
            <Pressable
                testID={testID ? `${testID}-reveal` : undefined}
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                aria-disabled={disabled}
                disabled={disabled}
                {...(focusColor ? interaction : null)}
                onPress={() => {
                    if (!disabled) onReveal();
                }}
                style={[
                    {
                        paddingVertical: 12,
                        paddingHorizontal: 24,
                        borderColor: controlColor,
                        borderWidth: 1,
                        borderRadius: 12,
                    },
                    focusColor
                        ? {
                              minHeight: 44,
                              justifyContent: "center",
                              borderStyle: disabled ? "dashed" : "solid",
                          }
                        : null,
                    focusColor ? focusStyle : null,
                ]}
            >
                <View
                    style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 8,
                    }}
                >
                    <RevealQRGlyph
                        color={controlColor}
                        testID={testID ? `${testID}-reveal-icon` : undefined}
                    />
                    <Text
                        style={[
                            ss.bodyFont,
                            {
                                color: controlColor,
                                fontSize: 14,
                            },
                        ]}
                    >
                        {t("REVEAL_QR_I18N.string")}
                    </Text>
                </View>
            </Pressable>
        </View>
    );
}

/**
 * Decorative QR glyph beside the “Reveal QR” label: Lucide `qr-code` on a
 * 24 viewBox (the Settings icon convention, `settingsIcons.tsx`), drawn at
 * 16px for the 14px label in the label's colour. Hidden from assistive
 * technology; the control's name stays the label text.
 */
function RevealQRGlyph({
    color,
    testID,
}: {
    readonly color: string;
    readonly testID?: string;
}) {
    const stroke = {
        stroke: color,
        strokeWidth: 2,
        strokeLinecap: "round" as const,
        strokeLinejoin: "round" as const,
        fill: "none",
    };
    return (
        <View
            testID={testID}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            aria-hidden
        >
            <Svg width={16} height={16} viewBox="0 0 24 24" aria-hidden>
                <Rect {...stroke} x={3} y={3} width={5} height={5} rx={1} />
                <Rect {...stroke} x={16} y={3} width={5} height={5} rx={1} />
                <Rect {...stroke} x={3} y={16} width={5} height={5} rx={1} />
                <Path {...stroke} d="M21 16h-3a2 2 0 0 0-2 2v3" />
                <Path {...stroke} d="M21 21v.01" />
                <Path {...stroke} d="M12 7v3a2 2 0 0 1-2 2H7" />
                <Path {...stroke} d="M3 12h.01" />
                <Path {...stroke} d="M12 3h.01" />
                <Path {...stroke} d="M12 16v.01" />
                <Path {...stroke} d="M16 12h1" />
                <Path {...stroke} d="M21 12v.01" />
                <Path {...stroke} d="M12 21v-1" />
            </Svg>
        </View>
    );
}
