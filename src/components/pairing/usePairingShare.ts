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
import { Share } from "react-native";

import { normalizeLanguageCode } from "@/src/common/localeUtils";
import { isValidNickname, normalizeNickname } from "@/src/common/precis";
import { useToast } from "@/src/components/ui/Toast";
import { ASYNCSTORAGE_PAIRING_LANGUAGE_KEY } from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import {
    type PairingShareOutput,
    buildPairingShareOutput,
} from "@/src/pairing/token";
import { markPersonalPairingLinkUsed } from "@/src/personalCompartmentId";
import { playSound } from "@/src/sound";

export interface PairingLanguageOption {
    readonly code: string;
    readonly label: string;
}

export const PAIRING_LANGUAGE_OPTIONS: readonly PairingLanguageOption[] = [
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

export interface PairingShare {
    /** Normalized station name, valid or not. */
    readonly name: string;
    readonly hasValidName: boolean;
    /** True when Copy/Share may run: acknowledged ID and a valid name. */
    readonly canShare: boolean;
    /** The link to show/copy/share, or null when sharing is unavailable. */
    readonly link: string | null;
    readonly selectedLanguage: string;
    readonly selectedLanguageLabel: string;
    selectLanguage(code: string): void;
    copy(): Promise<void>;
    share(): Promise<void>;
    /**
     * Call when the QR code of `link` is revealed: like Copy and Share it
     * marks the link used, so a later account sync asks before
     * replacing it.
     */
    markQRRevealed(): void;
    /** Inline notice from the last action (not ready / invalid name / share fallback). */
    readonly notice: string | null;
}

/**
 * The single copy/share owner for personal pairing (the modal `1164:2` and
 * the Personal Pairing page). `personalCompartmentId` must be the
 * acknowledged identity from `useConduitActions()`; null disables sharing.
 * Copy writes the link and toasts “Pairing link copied”; Share opens the
 * system sheet with the message in the chosen language (persisted), falling
 * back to copying the raw token with an inline notice. Copy, Share and QR
 * reveal mark the shared ID used (identity sync `markPersonalPairingLinkUsed`; Android
 * only, never fails the action).
 */
export function usePairingShare({
    personalCompartmentId,
    wrapperBaseUrl,
}: {
    readonly personalCompartmentId: string | null;
    readonly wrapperBaseUrl?: string | null;
}): PairingShare {
    const { t, i18n } = useTranslation();
    const { data: storedConduitName } = useConduitName();
    const { showToast } = useToast();
    const [selectedLanguage, setSelectedLanguage] = React.useState("en");
    const [notice, setNotice] = React.useState<string | null>(null);

    const name = normalizeNickname(storedConduitName ?? "");
    const hasValidName = name.length > 0 && isValidNickname(name);
    const output = React.useMemo<PairingShareOutput | null>(() => {
        if (!personalCompartmentId || !hasValidName) return null;
        try {
            return buildPairingShareOutput(
                personalCompartmentId,
                name,
                wrapperBaseUrl,
            );
        } catch {
            return null;
        }
    }, [hasValidName, name, personalCompartmentId, wrapperBaseUrl]);

    React.useEffect(() => {
        let active = true;
        void AsyncStorage.getItem(ASYNCSTORAGE_PAIRING_LANGUAGE_KEY).then(
            (stored) => {
                if (!active) return;
                const validCodes = PAIRING_LANGUAGE_OPTIONS.map((o) => o.code);
                setSelectedLanguage(
                    stored && validCodes.includes(stored)
                        ? stored
                        : normalizeLanguageCode(i18n.language, validCodes),
                );
            },
        );
        return () => {
            active = false;
        };
    }, [i18n.language]);

    const selectLanguage = React.useCallback((code: string) => {
        setSelectedLanguage(code);
        void AsyncStorage.setItem(ASYNCSTORAGE_PAIRING_LANGUAGE_KEY, code);
    }, []);

    function currentOutput(): PairingShareOutput | null {
        if (!personalCompartmentId) {
            setNotice(t("PERSONAL_PAIRING_NOT_READY_I18N.string"));
            return null;
        }
        if (!hasValidName || !output) {
            setNotice(t("PERSONAL_PAIRING_INVALID_NAME_I18N.string"));
            return null;
        }
        return output;
    }

    async function copy(): Promise<void> {
        const current = currentOutput();
        if (!current) return;
        await Clipboard.setStringAsync(current.wrapperUrl ?? current.deepLink);
        void markPersonalPairingLinkUsed(personalCompartmentId);
        playSound("copyToClipboard");
        setNotice(null);
        showToast(t("PAIRING_LINK_COPIED_I18N.string"));
    }

    async function share(): Promise<void> {
        const current = currentOutput();
        if (!current) return;
        const message = i18n.getFixedT(selectedLanguage)(
            "PERSONAL_PAIRING_SHARE_MESSAGE_I18N.string",
        );
        try {
            // The system sheet opens over the current screen/modal and returns to it.
            const result = await Share.share({
                message: `${message}\n\n${current.wrapperUrl ?? current.deepLink}`,
            });
            // iOS reports a dismissed sheet; Android always reports shared.
            if (result?.action !== Share.dismissedAction)
                void markPersonalPairingLinkUsed(personalCompartmentId);
            setNotice(null);
        } catch {
            await Clipboard.setStringAsync(current.rawToken);
            void markPersonalPairingLinkUsed(personalCompartmentId);
            playSound("copyToClipboard");
            setNotice(t("SHARE_UNAVAILABLE_TOKEN_COPIED_I18N.string"));
        }
    }

    return {
        name,
        hasValidName,
        canShare: output != null,
        link: output ? (output.wrapperUrl ?? output.deepLink) : null,
        selectedLanguage,
        selectedLanguageLabel:
            PAIRING_LANGUAGE_OPTIONS.find(
                (option) => option.code === selectedLanguage,
            )?.label ?? "English",
        selectLanguage,
        copy,
        share,
        markQRRevealed: () => {
            if (output) void markPersonalPairingLinkUsed(personalCompartmentId);
        },
        notice,
    };
}
