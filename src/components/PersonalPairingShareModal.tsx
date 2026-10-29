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
import { Icon } from "@/src/components/Icon";
import { useModal } from "@/src/components/ModalStore";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { PairingLanguageList } from "@/src/components/pairing/PairingLanguageList";
import { PairingQR, pairingQRSize } from "@/src/components/pairing/PairingQR";
import { usePairingShare } from "@/src/components/pairing/usePairingShare";
import { CloseGlyph } from "@/src/components/ui/CloseGlyph";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

/**
 * Centred Personal Pairing modal (Figma `1164:2`) opened from Home's PP button
 * and Settings. `personalCompartmentId` must be the acknowledged identity
 * (Android native readback / active hosted conduit); `null` while applying or
 * unavailable disables Copy and Share. Copy/Share/language come from the
 * shared `usePairingShare` owner, also used by the Personal Pairing page.
 * Link reset is only offered on that page, never here. The language
 * picker expands inline so no second app modal is stacked. The link's QR sits
 * behind the shared “Reveal QR” gate (`PairingQR`), disabled with Copy/Share.
 * It follows the name/language rows so those keep their place; the actions
 * stay pinned and the content scrolls above 80% height.
 */
export function PersonalPairingShareModal({
    personalCompartmentId,
    wrapperBaseUrl,
    source = null,
}: {
    personalCompartmentId: string | null;
    wrapperBaseUrl?: string | null;
    source?: ModalSourceRect | null;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const { closeModal } = useModal();
    const pairing = usePairingShare({ personalCompartmentId, wrapperBaseUrl });
    const [languagesOpen, setLanguagesOpen] = React.useState(false);
    const win = useWindowDimensions();
    // Panel: 16px screen margin each side, 24px padding each side.
    const qrSize = pairingQRSize(win.width - 80, 200);

    const textStyle = {
        fontFamily: "JuraMedium",
        fontSize: 14,
        lineHeight: 18,
        letterSpacing: 0.28,
        color: skin.home.text,
    } as const;

    return (
        <MorphModalPanel
            source={source}
            onDismissed={closeModal}
            accessibilityLabel={t("PERSONAL_PAIRING_TITLE_I18N.string")}
            testID="pairing-modal"
            actions={() => (
                <>
                    <View style={{ flexDirection: "row", gap: 10 }}>
                        <OutlineControl
                            testID="pairing-modal-copy"
                            accessibilityLabel={t("PAIRING_COPY_I18N.string")}
                            disabled={!pairing.canShare}
                            onPress={() => void pairing.copy()}
                        >
                            <Icon
                                name="copy"
                                color={skin.home.text}
                                size={16}
                            />
                            <Text
                                style={[textStyle, { fontFamily: "JuraBold" }]}
                            >
                                {t("PAIRING_COPY_I18N.string")}
                            </Text>
                        </OutlineControl>
                        <PrimaryShareButton
                            disabled={!pairing.canShare}
                            label={t("SHARE_LINK_I18N.string")}
                            onPress={() => void pairing.share()}
                        />
                    </View>
                    {pairing.notice ? (
                        <Text
                            accessibilityRole="alert"
                            style={[textStyle, { textAlign: "center" }]}
                        >
                            {pairing.notice}
                        </Text>
                    ) : null}
                </>
            )}
        >
            {(close) => (
                <>
                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                        }}
                    >
                        <Text
                            accessibilityRole="header"
                            style={{
                                flex: 1,
                                fontFamily: "JuraBold",
                                fontSize: 18,
                                lineHeight: 23,
                                letterSpacing: 0.54,
                                color: skin.home.text,
                            }}
                        >
                            {t("PERSONAL_PAIRING_TITLE_I18N.string")}
                        </Text>
                        <Pressable
                            testID="pairing-modal-close"
                            accessibilityRole="button"
                            accessibilityLabel={t(
                                "CLOSE_PERSONAL_PAIRING_ACCESSIBILITY_I18N.string",
                            )}
                            onPress={close}
                            style={{
                                width: 44,
                                height: 44,
                                margin: -10,
                                alignItems: "center",
                                justifyContent: "center",
                            }}
                        >
                            <CloseGlyph testID="pairing-modal-close-glyph" />
                        </Pressable>
                    </View>
                    <Text
                        style={[
                            textStyle,
                            { fontFamily: "JuraRegular", lineHeight: 18 },
                        ]}
                    >
                        {t("PERSONAL_PAIRING_DESCRIPTION_I18N.string")}
                    </Text>
                    <View style={{ gap: 12 }}>
                        <View
                            style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 12,
                            }}
                        >
                            <Text style={textStyle}>
                                {t("PAIRING_SHARING_FROM_I18N.string")}
                            </Text>
                            {pairing.hasValidName ? (
                                <Text
                                    testID="pairing-modal-name"
                                    numberOfLines={1}
                                    style={[
                                        textStyle,
                                        {
                                            fontFamily: "JuraBold",
                                            flexShrink: 1,
                                        },
                                    ]}
                                >
                                    {pairing.name}
                                </Text>
                            ) : null}
                        </View>
                        {!pairing.hasValidName ? (
                            <View style={{ gap: 4 }}>
                                <EditableConduitAlias
                                    fallbackName={t(
                                        "DEFAULT_CONDUIT_NAME_I18N.string",
                                    )}
                                    fontSize={16}
                                />
                                <Text
                                    accessibilityRole="alert"
                                    style={[
                                        textStyle,
                                        { color: skin.home.errorText },
                                    ]}
                                >
                                    {t("STATION_NAME_REQUIRED_I18N.string")}
                                </Text>
                            </View>
                        ) : null}
                        <View
                            style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 12,
                            }}
                        >
                            <Text style={textStyle}>
                                {t("SHARE_IN_I18N.string")}
                            </Text>
                            <OutlineControl
                                testID="pairing-modal-language"
                                accessibilityLabel={`${t("SHARE_IN_I18N.string")}: ${pairing.selectedLanguageLabel}`}
                                expanded={languagesOpen}
                                onPress={() => setLanguagesOpen((v) => !v)}
                                compact
                            >
                                <Text
                                    style={[
                                        textStyle,
                                        { fontFamily: "JuraBold" },
                                    ]}
                                >
                                    {pairing.selectedLanguageLabel}
                                </Text>
                                <Icon
                                    name="chevron-down"
                                    color={skin.home.text}
                                    size={12}
                                />
                            </OutlineControl>
                        </View>
                        {languagesOpen ? (
                            <PairingLanguageList
                                selected={pairing.selectedLanguage}
                                onSelect={(code) => {
                                    pairing.selectLanguage(code);
                                    setLanguagesOpen(false);
                                }}
                            />
                        ) : null}
                    </View>
                    <PairingQR
                        link={pairing.link}
                        size={qrSize}
                        testID="pairing-modal"
                        onRevealed={pairing.markQRRevealed}
                    />
                    {personalCompartmentId == null ? (
                        <Text
                            testID="pairing-modal-unavailable"
                            accessibilityRole="alert"
                            style={textStyle}
                        >
                            {t("PERSONAL_PAIRING_NOT_READY_I18N.string")}
                        </Text>
                    ) : null}
                </>
            )}
        </MorphModalPanel>
    );
}

function OutlineControl({
    testID,
    accessibilityLabel,
    onPress,
    disabled = false,
    expanded,
    compact = false,
    children,
}: {
    readonly testID: string;
    readonly accessibilityLabel: string;
    readonly onPress: () => void;
    readonly disabled?: boolean;
    readonly expanded?: boolean;
    readonly compact?: boolean;
    readonly children: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ disabled, expanded }}
            aria-expanded={expanded}
            disabled={disabled}
            onPress={onPress}
            style={[
                {
                    // : Copy (and Share below) keep a 48 dp target.
                    minHeight: compact ? 44 : 48,
                    paddingHorizontal: compact ? 12 : 16,
                    borderRadius: compact ? 8 : 12,
                    borderWidth: 1,
                    borderStyle: disabled ? "dashed" : "solid",
                    borderColor: skin.home.outlineBorder,
                    backgroundColor: hovered
                        ? skin.home.tileSurface
                        : skin.home.outlineSurface,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                },
                focusStyle,
            ]}
        >
            {children}
        </Pressable>
    );
}

function PrimaryShareButton({
    label,
    onPress,
    disabled,
}: {
    readonly label: string;
    readonly onPress: () => void;
    readonly disabled: boolean;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID="pairing-modal-share"
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={[
                {
                    flex: 1,
                    minHeight: 48,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 16,
                    backgroundColor: disabled
                        ? skin.disabledPrimarySurface
                        : skin.home.actionPrimary,
                    borderWidth: disabled ? 1 : hovered ? 2 : 0,
                    borderStyle: disabled ? "dashed" : "solid",
                    borderColor: skin.home.outlineBorder,
                },
                focusStyle,
            ]}
        >
            <Text
                style={{
                    fontFamily: "JuraBold",
                    fontSize: 16,
                    color: disabled
                        ? skin.home.text
                        : skin.home.onActionPrimary,
                }}
            >
                {label}
            </Text>
        </Pressable>
    );
}
