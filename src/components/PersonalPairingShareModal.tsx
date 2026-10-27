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
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Share, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { normalizeLanguageCode } from "@/src/common/localeUtils";
import { isValidNickname, normalizeNickname } from "@/src/common/precis";
import { EditableConduitAlias } from "@/src/components/EditableConduitAlias";
import { Icon } from "@/src/components/Icon";
import { useModal } from "@/src/components/ModalStore";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { useToast } from "@/src/components/ui/Toast";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { ASYNCSTORAGE_PAIRING_LANGUAGE_KEY } from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import { buildPairingShareOutput } from "@/src/pairing/token";
import { playSound } from "@/src/sound";

interface LanguageOption {
    code: string;
    label: string;
}

const LANGUAGE_OPTIONS: LanguageOption[] = [
    { code: "fa", label: "فارسی" },
    { code: "ar", label: "العربية" },
    { code: "en", label: "English" },
    { code: "tr", label: "Türkçe" },
    { code: "de", label: "Deutsch" },
    { code: "es", label: "Español" },
    { code: "fr", label: "Français" },
    { code: "hi", label: "हिन्दी" },
    { code: "id", label: "Bahasa Indonesia" },
    { code: "pt-BR", label: "Português (Brasil)" },
    { code: "pt-PT", label: "Português (Portugal)" },
    { code: "sw", label: "Kiswahili" },
    { code: "ur", label: "اردو" },
    { code: "vi", label: "Tiếng Việt" },
];

/**
 * Centred Personal Pairing modal (Figma `1164:2`) opened from Home's PP button
 * and Settings. `personalCompartmentId` must be the acknowledged identity
 * (Android native readback / hosted selection); `null` while applying or
 * unavailable disables Copy and Share. Link reset is not offered here.
 * The language picker expands inline so no second app modal is stacked.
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
    const { t, i18n } = useTranslation();
    const { data: storedConduitName } = useConduitName();
    const { closeModal } = useModal();
    const { showToast } = useToast();

    const [selectedLanguage, setSelectedLanguageState] = React.useState("en");
    const [languagesOpen, setLanguagesOpen] = React.useState(false);
    const [notice, setNotice] = React.useState<string | null>(null);

    const normalizedName = normalizeNickname(storedConduitName ?? "");
    const hasValidName =
        normalizedName.length > 0 && isValidNickname(normalizedName);
    const canSharePairingLink = hasValidName && personalCompartmentId != null;

    React.useEffect(() => {
        void AsyncStorage.getItem(ASYNCSTORAGE_PAIRING_LANGUAGE_KEY).then(
            (stored) => {
                const validCodes = LANGUAGE_OPTIONS.map((o) => o.code);
                if (stored && validCodes.includes(stored)) {
                    setSelectedLanguageState(stored);
                } else {
                    setSelectedLanguageState(
                        normalizeLanguageCode(i18n.language, validCodes),
                    );
                }
            },
        );
    }, [i18n.language]);

    const shareMessageCopy = i18n.getFixedT(selectedLanguage)(
        "PERSONAL_PAIRING_SHARE_MESSAGE_I18N.string",
    );
    const selectedLanguageLabel =
        LANGUAGE_OPTIONS.find((option) => option.code === selectedLanguage)
            ?.label ?? "English";

    function shareOutput() {
        if (!personalCompartmentId) {
            setNotice(t("PERSONAL_PAIRING_NOT_READY_I18N.string"));
            return null;
        }
        const pairingName = normalizeNickname(storedConduitName ?? "");
        if (!pairingName || !isValidNickname(pairingName)) {
            setNotice(t("PERSONAL_PAIRING_INVALID_NAME_I18N.string"));
            return null;
        }
        return buildPairingShareOutput(
            personalCompartmentId,
            pairingName,
            wrapperBaseUrl,
        );
    }

    async function copyPairingLink(): Promise<void> {
        const output = shareOutput();
        if (!output) return;
        await Clipboard.setStringAsync(output.wrapperUrl ?? output.deepLink);
        playSound("copyToClipboard");
        setNotice(null);
        showToast(t("PAIRING_LINK_COPIED_I18N.string"));
    }

    async function sharePairingLink(): Promise<void> {
        const output = shareOutput();
        if (!output) return;
        const shareLink = output.wrapperUrl ?? output.deepLink;
        try {
            // The system sheet opens over this modal and returns to it.
            await Share.share({
                message: `${shareMessageCopy}\n\n${shareLink}`,
            });
            setNotice(null);
        } catch {
            await Clipboard.setStringAsync(output.rawToken);
            playSound("copyToClipboard");
            setNotice(t("SHARE_UNAVAILABLE_TOKEN_COPIED_I18N.string"));
        }
    }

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
                            disabled={!canSharePairingLink}
                            onPress={() => void copyPairingLink()}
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
                            disabled={!canSharePairingLink}
                            label={t("SHARE_LINK_I18N.string")}
                            onPress={() => void sharePairingLink()}
                        />
                    </View>
                    {notice ? (
                        <Text
                            accessibilityRole="alert"
                            style={[textStyle, { textAlign: "center" }]}
                        >
                            {notice}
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
                            <Icon
                                name="close"
                                color={skin.home.text}
                                size={24}
                            />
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
                            {hasValidName ? (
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
                                    {normalizedName}
                                </Text>
                            ) : null}
                        </View>
                        {!hasValidName ? (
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
                                accessibilityLabel={`${t("SHARE_IN_I18N.string")}: ${selectedLanguageLabel}`}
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
                                    {selectedLanguageLabel}
                                </Text>
                                <Icon
                                    name="chevron-down"
                                    color={skin.home.text}
                                    size={12}
                                />
                            </OutlineControl>
                        </View>
                        {languagesOpen ? (
                            <View
                                accessibilityRole="radiogroup"
                                style={{
                                    borderRadius: 12,
                                    backgroundColor: skin.home.tileSurface,
                                    paddingVertical: 4,
                                }}
                            >
                                {LANGUAGE_OPTIONS.map((option) => {
                                    const selected =
                                        option.code === selectedLanguage;
                                    return (
                                        <Pressable
                                            key={option.code}
                                            testID={`pairing-language-${option.code}`}
                                            accessibilityRole="radio"
                                            accessibilityState={{
                                                checked: selected,
                                            }}
                                            aria-checked={selected}
                                            onPress={() => {
                                                setSelectedLanguageState(
                                                    option.code,
                                                );
                                                setLanguagesOpen(false);
                                                void AsyncStorage.setItem(
                                                    ASYNCSTORAGE_PAIRING_LANGUAGE_KEY,
                                                    option.code,
                                                );
                                            }}
                                            style={{
                                                minHeight: 44,
                                                paddingHorizontal: 14,
                                                flexDirection: "row",
                                                alignItems: "center",
                                                justifyContent: "space-between",
                                            }}
                                        >
                                            <Text
                                                style={[
                                                    textStyle,
                                                    selected
                                                        ? {
                                                              fontFamily:
                                                                  "JuraBold",
                                                          }
                                                        : null,
                                                ]}
                                            >
                                                {option.label}
                                            </Text>
                                            {selected ? (
                                                <Icon
                                                    name="check"
                                                    color={skin.home.text}
                                                    size={16}
                                                />
                                            ) : null}
                                        </Pressable>
                                    );
                                })}
                            </View>
                        ) : null}
                    </View>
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
                    minHeight: compact ? 44 : 46,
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
                    minHeight: 46,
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
