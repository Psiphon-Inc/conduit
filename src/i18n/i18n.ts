/*
 * Copyright (c) 2024, Psiphon Inc.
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
import { getLocales } from "expo-localization";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import translationXB from "@/src/i18n/locales/ar-xb/translation.json";
import translationAR from "@/src/i18n/locales/ar/translation.json";
import translationDE from "@/src/i18n/locales/de/translation.json";
import translationXA from "@/src/i18n/locales/en-xa/translation.json";
import translationEN from "@/src/i18n/locales/en/translation.json";
import translationES from "@/src/i18n/locales/es/translation.json";
import translationFA from "@/src/i18n/locales/fa/translation.json";
import translationFR from "@/src/i18n/locales/fr/translation.json";
import translationHI from "@/src/i18n/locales/hi/translation.json";
import translationID from "@/src/i18n/locales/id/translation.json";
import translationPTBR from "@/src/i18n/locales/pt_BR/translation.json";
import translationPTPT from "@/src/i18n/locales/pt_PT/translation.json";
import translationSW from "@/src/i18n/locales/sw/translation.json";
import translationTR from "@/src/i18n/locales/tr/translation.json";
import translationUR from "@/src/i18n/locales/ur/translation.json";
import translationVI from "@/src/i18n/locales/vi/translation.json";

const resources = {
    ar: {
        translation: translationAR,
    },
    de: {
        translation: translationDE,
    },
    en: {
        translation: translationEN,
    },
    es: {
        translation: translationES,
    },
    fa: {
        translation: translationFA,
    },
    fr: {
        translation: translationFR,
    },
    hi: {
        translation: translationHI,
    },
    id: {
        translation: translationID,
    },
    "pt-BR": {
        translation: translationPTBR,
    },
    "pt-PT": {
        translation: translationPTPT,
    },
    sw: {
        translation: translationSW,
    },
    tr: {
        translation: translationTR,
    },
    ur: {
        translation: translationUR,
    },
    vi: {
        translation: translationVI,
    },
    // en-XA and ar-XB are Pseudolocales for testing.
    "en-XA": {
        translation: translationXA,
    },
    "ar-XB": {
        translation: translationXB,
    },
};

// return available language if found or empty string
function findMatching(language: string): string {
    const available = Object.keys(resources);
    for (let i = 0; i < available.length; i++) {
        if (available[i] === language) {
            return available[i];
        }
    }
    return "";
}

/** The fields of `expo-localization`'s `getLocales()` entries used here. */
export interface DeviceLocale {
    readonly languageTag: string;
    readonly languageCode: string | null;
}

// loop through phone locales looking for matching languages
function findBestLanguage(locales: readonly DeviceLocale[]): {
    languageTag: string;
    languageCode: string;
} {
    let languageTag: string;
    let languageCode: string;
    for (let i = 0; i < locales.length; i++) {
        // loop through available looking for either a matching tag or code for `lng`
        languageTag = findMatching(locales[i].languageTag);
        if (locales[i].languageCode !== null) {
            if (languageTag !== "") {
                // if we have a language code and found a matching tag, search for a matching code for fallbackLng
                languageCode = findMatching(locales[i].languageCode || "");
                return { languageTag, languageCode };
            } else {
                // if we didn't find a tag, see if we can match the code
                languageTag = findMatching(locales[i].languageCode || "");
                // can't have a fallback for a base code, so we return empty for languageCode
                return { languageTag, languageCode: "" };
            }
        } else {
            // no code available, no match, return the tag we found or go to next phone locale
            if (languageTag !== "") {
                return { languageTag, languageCode: "" };
            }
        }
    }
    // if we find nothing, we explicitly return blank
    return { languageTag: "", languageCode: "" };
}

/**
 * `lng` and the fallback chain for the device locales. The chain always ends
 * in English, so a key a locale lacks renders in English, never as its raw
 * key: a region-less device language (e.g. `de`) used to make `fallbackLng`
 * that same language. A matched base language (e.g. `en` for `en-XA`) comes
 * first; empty entries and `lng` itself are left out. There is no `pt`
 * resource, so `pt-BR`/`pt-PT` fall back to English directly.
 */
export function resolveI18nLanguages(locales: readonly DeviceLocale[]): {
    lng: string;
    fallbackLng: string[];
} {
    const { languageTag, languageCode } = findBestLanguage(locales);
    const lng = languageTag || "en";
    const fallbackLng = [languageCode, "en"].filter(
        (code, index, codes) =>
            code !== "" && code !== lng && codes.indexOf(code) === index,
    );
    return { lng, fallbackLng };
}

class i18nService {
    initialized = false;

    initI18n() {
        if (this.initialized) {
            return;
        }
        this.initialized = true;

        const { lng, fallbackLng } = resolveI18nLanguages(getLocales());

        // The app has to be restarted to change the language
        i18n.use(initReactI18next).init({
            compatibilityJSON: "v3",
            lng, // Default en
            // Always ends in en; empty when lng is en.
            fallbackLng: fallbackLng.length > 0 ? fallbackLng : false,
            resources: resources,
            interpolation: {
                escapeValue: false,
            },
        });
    }
}

export default new i18nService();
