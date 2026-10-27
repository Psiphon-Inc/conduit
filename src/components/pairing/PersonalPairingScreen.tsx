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
import { Pressable, Text, View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { EditableConduitAlias } from "@/src/components/EditableConduitAlias";
import { AccountGroup } from "@/src/components/account/AccountRows";
import { AccountIcon } from "@/src/components/account/accountIcons";
import {
    PairingDangerButton,
    PairingHeader,
    PairingLinkIcon,
} from "@/src/components/pairing/PairingChrome";
import { PairingLanguageList } from "@/src/components/pairing/PairingLanguageList";
import { PairingQR, pairingQRSize } from "@/src/components/pairing/PairingQR";
import { usePairingResetConfirmation } from "@/src/components/pairing/PairingResetConfirm";
import { usePairingShare } from "@/src/components/pairing/usePairingShare";
import { Button } from "@/src/components/ui/Button";
import { useToast } from "@/src/components/ui/Toast";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import type {
    PersonalPairingResetAttempt,
    PersonalPairingResetScope,
} from "@/src/pairing/reset";
import { previewPairingLink } from "@/src/pairing/token";

/**
 * Personal Pairing sub-page (Figma `1440:8584`; flow `1406:21585` lane 2):
 * link + Copy and its QR behind the shared “Reveal QR” gate (`PairingQR`),
 * details (Sharing from, Send link in), Share link, and Reset link last. Data comes from the shared pairing owner: the acknowledged
 * `personalCompartmentId` (null disables Copy/Share/Reset) and `reset`,
 * which resolves only when the new link is acknowledged. The route adapter
 * is `PersonalPairingPage`; the visual lab passes fixtures.
 */
export function PersonalPairingScreen({
    personalCompartmentId,
    wrapperBaseUrl,
    canReset,
    resetScope,
    reset,
}: {
    readonly personalCompartmentId: string | null;
    readonly wrapperBaseUrl: string | null;
    readonly canReset: boolean;
    readonly resetScope: PersonalPairingResetScope;
    readonly reset: (attempt: PersonalPairingResetAttempt) => Promise<void>;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { showToast } = useToast();
    const pairing = usePairingShare({ personalCompartmentId, wrapperBaseUrl });
    const [languagesOpen, setLanguagesOpen] = React.useState(false);
    const [resetDone, setResetDone] = React.useState(false);
    const resetButton = React.useRef<View>(null);
    const win = useWindowDimensions();
    // Page padding 16 and link group padding 12, each side, in the 600 clamp.
    const qrSize = pairingQRSize(
        Math.min(win.width, APP_MAX_CONTENT_WIDTH) - 56,
        220,
    );
    const { confirmReset } = usePairingResetConfirmation({
        reset,
        scope: resetScope,
        onSucceeded: () => {
            setResetDone(true);
            showToast(t("PAIRING_RESET_DONE_TOAST_I18N.string"));
        },
    });

    const bodyText = {
        fontFamily: "JuraMedium",
        fontSize: 14,
        lineHeight: 20,
        color: skin.home.text,
    } as const;
    const rowLabel = {
        fontFamily: "JuraMedium",
        fontSize: 16,
        lineHeight: 24,
        color: skin.home.text,
    } as const;

    return (
        <View
            testID="pairing-page"
            style={{ gap: 8, paddingHorizontal: 16, paddingTop: 8 }}
        >
            <PairingHeader title={t("PERSONAL_PAIRING_TITLE_I18N.string")} />
            <View style={{ gap: 20 }}>
                <Text
                    testID={
                        resetDone
                            ? "pairing-page-reset-notice"
                            : "pairing-page-intro"
                    }
                    accessibilityLiveRegion={resetDone ? "polite" : undefined}
                    style={bodyText}
                >
                    {t(
                        resetDone
                            ? "PAIRING_PAGE_RESET_NOTICE_I18N.string"
                            : "PAIRING_PAGE_INTRO_I18N.string",
                    )}
                </Text>
                <AccountGroup
                    heading={t("PAIRING_YOUR_LINK_I18N.string")}
                    testID="pairing-page-link-group"
                >
                    <View
                        testID={
                            pairing.link
                                ? "pairing-page-link-ready"
                                : "pairing-page-link-unavailable"
                        }
                        style={{
                            minHeight: 72,
                            paddingVertical: 8,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 11,
                        }}
                    >
                        <View
                            style={{
                                width: 36,
                                height: 36,
                                borderRadius: 18,
                                alignItems: "center",
                                justifyContent: "center",
                            }}
                        >
                            <PairingLinkIcon size={20} color={skin.home.text} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                            <Text
                                testID="pairing-page-link"
                                numberOfLines={pairing.link ? 1 : undefined}
                                style={{ ...rowLabel, fontSize: 15 }}
                            >
                                {pairing.link
                                    ? previewPairingLink(pairing.link)
                                    : t(
                                          "PAIRING_LINK_NOT_READY_TITLE_I18N.string",
                                      )}
                            </Text>
                            <Text style={bodyText}>
                                {t(
                                    pairing.link
                                        ? "PAIRING_LINK_DESCRIPTION_I18N.string"
                                        : personalCompartmentId
                                          ? "PERSONAL_PAIRING_INVALID_NAME_I18N.string"
                                          : "PAIRING_LINK_NOT_READY_DESCRIPTION_I18N.string",
                                )}
                            </Text>
                        </View>
                        <CopyTextButton
                            label={t("PAIRING_COPY_I18N.string")}
                            accessibilityLabel={t(
                                "PAIRING_COPY_LINK_ACCESSIBILITY_I18N.string",
                            )}
                            disabled={!pairing.canShare}
                            onPress={() => void pairing.copy()}
                        />
                    </View>
                    <View
                        style={{
                            height: 1,
                            backgroundColor: skin.home.divider,
                        }}
                    />
                    <View style={{ paddingTop: 12, paddingBottom: 8 }}>
                        <PairingQR
                            link={pairing.link}
                            size={qrSize}
                            testID="pairing-page"
                            onRevealed={pairing.markQRRevealed}
                        />
                    </View>
                </AccountGroup>
                <AccountGroup
                    heading={t("PAIRING_DETAILS_I18N.string")}
                    testID="pairing-page-details"
                >
                    <View
                        style={{
                            minHeight: 56,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 11,
                        }}
                    >
                        <Text style={[rowLabel, { flex: 1 }]}>
                            {t("PAIRING_SHARING_FROM_I18N.string")}
                        </Text>
                        {pairing.hasValidName ? (
                            <Text
                                testID="pairing-page-name"
                                numberOfLines={1}
                                style={[bodyText, { flexShrink: 1 }]}
                            >
                                {pairing.name}
                            </Text>
                        ) : null}
                    </View>
                    {!pairing.hasValidName ? (
                        // Same inline fallback as the pairing modal: renaming
                        // otherwise stays in Settings (owns the name page).
                        <View style={{ gap: 4, paddingBottom: 12 }}>
                            <EditableConduitAlias
                                fallbackName={t(
                                    "DEFAULT_CONDUIT_NAME_I18N.string",
                                )}
                                fontSize={16}
                            />
                            <Text
                                accessibilityRole="alert"
                                style={[
                                    bodyText,
                                    { color: skin.home.errorText },
                                ]}
                            >
                                {t("STATION_NAME_REQUIRED_I18N.string")}
                            </Text>
                        </View>
                    ) : null}
                    <View
                        style={{
                            height: 1,
                            backgroundColor: skin.home.divider,
                        }}
                    />
                    <LanguageRow
                        label={t("PAIRING_SEND_LINK_IN_I18N.string")}
                        value={pairing.selectedLanguageLabel}
                        expanded={languagesOpen}
                        onPress={() => setLanguagesOpen((open) => !open)}
                    />
                    {languagesOpen ? (
                        <View style={{ paddingBottom: 8 }}>
                            <PairingLanguageList
                                selected={pairing.selectedLanguage}
                                onSelect={(code) => {
                                    pairing.selectLanguage(code);
                                    setLanguagesOpen(false);
                                }}
                            />
                        </View>
                    ) : null}
                </AccountGroup>
                <View style={{ gap: 20 }}>
                    <Button
                        testID="pairing-page-share"
                        label={t("SHARE_LINK_I18N.string")}
                        disabled={!pairing.canShare}
                        onPress={() => void pairing.share()}
                    />
                    {pairing.notice ? (
                        <Text
                            testID="pairing-page-notice"
                            accessibilityRole="alert"
                            style={[bodyText, { paddingHorizontal: 18 }]}
                        >
                            {pairing.notice}
                        </Text>
                    ) : null}
                    <PairingDangerButton
                        ref={resetButton}
                        testID="pairing-page-reset"
                        label={t("PAIRING_RESET_LINK_I18N.string")}
                        disabled={!canReset}
                        onPress={() => confirmReset(resetButton.current)}
                    />
                </View>
            </View>
        </View>
    );
}

function CopyTextButton({
    label,
    accessibilityLabel,
    disabled,
    onPress,
}: {
    readonly label: string;
    readonly accessibilityLabel: string;
    readonly disabled: boolean;
    readonly onPress: () => void;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID="pairing-page-copy"
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ disabled }}
            aria-disabled={disabled}
            disabled={disabled}
            onPress={() => {
                if (!disabled) onPress();
            }}
            style={({ pressed }) => [
                {
                    minHeight: 44,
                    minWidth: 52,
                    marginRight: -4,
                    paddingHorizontal: 8,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: disabled ? 1 : 0,
                    borderStyle: "dashed",
                    borderColor: skin.home.outlineBorder,
                    backgroundColor:
                        !disabled && pressed
                            ? skin.bottomNav.pressed
                            : !disabled && hovered
                              ? skin.bottomNav.hover
                              : "transparent",
                },
                focusStyle,
            ]}
        >
            <Text
                style={{
                    fontFamily: "JuraBold",
                    fontSize: 15,
                    lineHeight: 20,
                    color: skin.home.text,
                }}
            >
                {label}
            </Text>
        </Pressable>
    );
}

function LanguageRow({
    label,
    value,
    expanded,
    onPress,
}: {
    readonly label: string;
    readonly value: string;
    readonly expanded: boolean;
    readonly onPress: () => void;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID="pairing-page-language"
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${value}`}
            accessibilityState={{ expanded }}
            aria-expanded={expanded}
            onPress={onPress}
            style={({ pressed }) => [
                {
                    minHeight: 56,
                    marginHorizontal: -4,
                    paddingHorizontal: 4,
                    borderRadius: 16,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : "transparent",
                },
                focusStyle,
            ]}
        >
            <Text
                style={{
                    flex: 1,
                    fontFamily: "JuraMedium",
                    fontSize: 16,
                    lineHeight: 24,
                    color: skin.home.text,
                }}
            >
                {label}
            </Text>
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    color: skin.home.text,
                }}
            >
                {value}
            </Text>
            <View
                style={{
                    transform: [{ rotate: expanded ? "90deg" : "0deg" }],
                }}
            >
                <AccountIcon
                    name="chevron"
                    size={14.6336}
                    color={skin.home.secondaryText}
                />
            </View>
        </Pressable>
    );
}
