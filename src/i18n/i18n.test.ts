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
import * as fs from "fs";
import i18n, { createInstance } from "i18next";
import path from "path";

import i18nService, { resolveI18nLanguages } from "@/src/i18n/i18n";
import translationEN from "@/src/i18n/locales/en/translation.json";

jest.mock("expo-localization", () => ({
    getLocales: jest.fn(() => [{ languageTag: "en-XA", languageCode: "en" }]),
}));

describe("i18n service", () => {
    beforeAll(() => {
        i18nService.initI18n();
    });

    test("initializes", () => {
        expect(i18nService.initialized).toBe(true);
    });

    test("uses language provided by findBestLanguage", () => {
        expect(i18n.language).toBe("en-XA");
        expect(i18n.options.fallbackLng).toStrictEqual(["en"]);
    });

    test("has en resources", () => {
        expect(i18n.hasResourceBundle("en", "translation")).toBe(true);
    });

    test("has en-XA resources", () => {
        expect(i18n.hasResourceBundle("en-XA", "translation")).toBe(true);
    });

    test("has ar-XB resources", () => {
        expect(i18n.hasResourceBundle("ar-XB", "translation")).toBe(true);
    });

    test("does not initialize twice", () => {
        i18nService.initI18n();
        expect(getLocales).toHaveBeenCalledTimes(1);
    });

    test("resolves sign-in readiness labels in all locales", () => {
        for (const locale of Object.keys(i18n.options.resources ?? {})) {
            const t = i18n.getFixedT(locale);
            for (const key of [
                "LOADING_SIGN_IN_I18N.string",
                "RETRY_SIGN_IN_I18N.string",
            ]) {
                const label = t(key);
                expect(typeof label).toBe("string");
                expect(label).not.toBe(key);
                expect(label).not.toBe("");
            }
        }
    });

    test("falls back to English when sign-in readiness translations are missing", async () => {
        const untranslated = createInstance();
        await untranslated.init({
            lng: "fr",
            fallbackLng: "en",
            resources: {
                en: { translation: translationEN },
                fr: { translation: {} },
            },
        });

        expect(untranslated.t("LOADING_SIGN_IN_I18N.string")).toBe(
            translationEN.LOADING_SIGN_IN_I18N.string,
        );
        expect(untranslated.t("RETRY_SIGN_IN_I18N.string")).toBe(
            translationEN.RETRY_SIGN_IN_I18N.string,
        );
    });

    describe("fallback chain always ends in English", () => {
        // A key no locale translates: it must render in English everywhere.
        const resourcesWithGap = {
            en: {
                translation: {
                    ...translationEN,
                    ONLY_IN_ENGLISH_I18N: { string: "Only in English" },
                },
            },
            de: { translation: { HOME_I18N: { string: "Startseite" } } },
            "pt-BR": { translation: { HOME_I18N: { string: "Início" } } },
        };
        test.each([
            [
                "de (no region)",
                { languageTag: "de", languageCode: "de" },
                "de",
                ["en"],
                "Startseite",
            ],
            [
                "de-DE",
                { languageTag: "de-DE", languageCode: "de" },
                "de",
                ["en"],
                "Startseite",
            ],
            [
                "pt-BR",
                { languageTag: "pt-BR", languageCode: "pt" },
                "pt-BR",
                ["en"],
                "Início",
            ],
            [
                "unsupported (ja-JP)",
                { languageTag: "ja-JP", languageCode: "ja" },
                "en",
                [],
                translationEN.HOME_I18N.string,
            ],
            [
                "en-XA (pseudo, base en)",
                { languageTag: "en-XA", languageCode: "en" },
                "en-XA",
                ["en"],
                undefined,
            ],
        ])("%s", async (_label, locale, lng, fallbackLng, home) => {
            const resolved = resolveI18nLanguages([locale]);
            expect(resolved).toEqual({ lng, fallbackLng });
            if (home === undefined) return;
            const instance = createInstance();
            await instance.init({
                compatibilityJSON: "v3",
                lng: resolved.lng,
                fallbackLng:
                    resolved.fallbackLng.length > 0
                        ? resolved.fallbackLng
                        : false,
                resources: resourcesWithGap,
            });
            expect(instance.t("HOME_I18N.string")).toBe(home);
            // Missing in the locale: English, never the raw key.
            expect(instance.t("ONLY_IN_ENGLISH_I18N.string")).toBe(
                "Only in English",
            );
        });

        test("the app's own instance falls back to English", () => {
            expect(i18n.options.fallbackLng).toStrictEqual(["en"]);
        });
    });

    describe("translation keys only occur once in en", () => {
        const englishStrings = require("./locales/en/translation.json");

        test(`no duplicate keys in en/translation.json`, () => {
            Object.keys(englishStrings).forEach((key) => {
                const count = Object.keys(englishStrings).filter(
                    (k) => k === key,
                ).length;
                expect(count).toBe(1);
            });
        });
    });

    describe("translation keys are valid in", () => {
        const englishStrings = require("./locales/en/translation.json");

        const sourceDir = path.join(__dirname, "../");

        fs.readdirSync(sourceDir, {
            recursive: true,
            encoding: "utf-8",
        }).forEach((file) => {
            // We only want to check .ts and .tsx files that are not *.test.* files
            if (file.match(/\.ts(x?)$/) && !file.match(/\.test\./)) {
                const filePath = path.join(sourceDir, file);
                const fileContent = fs.readFileSync(filePath, "utf8");
                // Regex to match strings that are all uppercase letters and underscores, with a
                // minimum of 2 characters, that contain the string I18N, and that may end with
                // .string, and are surrounded by quotes or backticks. Example:
                // "INVITE_FRIENDS_I18N.string" or `INVITE_FRIENDS_I18N`
                const matches = fileContent.match(
                    /("|'|`)[A-Z_]{2,}I18N(\.string)?("|'|`)/g,
                );

                // Remove the quotes and the .string suffix
                const keys = matches?.map((match) =>
                    match.replace(/("|'|`)/g, "").replace(".string", ""),
                );

                if (keys) {
                    keys.forEach((key) => {
                        test(`key "${key}" in file ${file} exists in translation.json`, () => {
                            expect(englishStrings[key]).toBeDefined();
                        });
                    });
                }
            }
        });
    });
});
