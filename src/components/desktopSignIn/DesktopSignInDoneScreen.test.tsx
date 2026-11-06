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
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { DesktopSignInDoneScreen } from "@/src/components/desktopSignIn/DesktopSignInDoneScreen";
import translationEN from "@/src/i18n/locales/en/translation.json";

jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));

async function renderDone(search: string): Promise<ReactTestRenderer> {
    const i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(
            <I18nextProvider i18n={i18n}>
                <DesktopSignInDoneScreen search={search} />
            </I18nextProvider>,
        );
    });
    return renderer;
}

function texts(renderer: ReactTestRenderer): string[] {
    return renderer.root
        .findAllByType(Text)
        .map((text) => [text.props.children].flat().join(""));
}

describe("W2 /desktop-sign-in/done", () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch");
    afterAll(() => fetchSpy.mockRestore());

    it("no query: signed in, close this tab", async () => {
        const page = await renderDone("");
        expect(texts(page)).toContain(
            "You're signed in to Conduit for desktop. You can close this tab and return to the app.",
        );
    });

    it("pending: no success claim and no plans step", async () => {
        const page = await renderDone("?status=pending");
        const shown = texts(page).join(" ");
        expect(shown).toContain(
            "Conduit for desktop is still finishing sign-in. Return to the app to see the result.",
        );
        expect(shown).not.toContain("You're signed in");
        expect(shown).not.toMatch(/plan/i);
        expect(
            page.root.findAll(
                (node) => typeof node.props.onPress === "function",
            ),
        ).toHaveLength(0);
    });

    it.each([
        [
            "sign_in.cancelled",
            translationEN.DESKTOP_SIGN_IN_FAILED_CANCELLED_I18N.string,
        ],
        [
            "sign_in.timed_out",
            translationEN.DESKTOP_SIGN_IN_FAILED_TIMED_OUT_I18N.string,
        ],
        [
            "made_up_code",
            translationEN.DESKTOP_SIGN_IN_FAILED_GENERIC_I18N.string,
        ],
    ])(
        "error=%s shows its reason and Return to Conduit",
        async (code, body) => {
            const page = await renderDone(`?error=${code}`);
            const shown = texts(page);
            expect(shown).toContain(body);
            expect(shown.join(" ")).not.toContain(code);
        },
    );

    it("an unknown status is a failure, never success", async () => {
        const page = await renderDone("?status=signed_in");
        expect(texts(page)).toContain(
            translationEN.DESKTOP_SIGN_IN_FAILED_GENERIC_I18N.string,
        );
    });

    it("is static: no network request", () => {
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
