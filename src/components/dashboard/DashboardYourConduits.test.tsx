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

import { DashboardYourConduits } from "@/src/components/dashboard/DashboardContent";
import type { DashboardConduitRow } from "@/src/hosted/dashboard/dashboardConduitRows";
import translationEN from "@/src/i18n/locales/en/translation.json";

jest.mock("@/src/components/Identicon", () => ({
    Identicon: (props: { value: string; size: number }) => {
        const { View } = jest.requireActual("react-native");
        return <View testID="identicon" {...props} />;
    },
}));

// Keep expo-notifications (imported by `@/src/hooks`) out of this unit test.
jest.mock("@/src/hooks", () => ({ useReducedMotionPreference: () => true }));

const LOCAL_ID = "LABD3V1CE0000000000000000000000000000000000";
const CLOUD_A = "OBGEfixture00000000000000000000000000000000";
const CLOUD_B = "TTAZfixture00000000000000000000000000000000";

const i18n = createInstance();
beforeAll(async () => {
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
        interpolation: { escapeValue: false },
    });
});

const mounted: ReactTestRenderer[] = [];
afterEach(() => {
    act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
});

function render(rows: readonly DashboardConduitRow[]) {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(
            <I18nextProvider i18n={i18n}>
                <DashboardYourConduits rows={rows} />
            </I18nextProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    mounted.push(renderer);
    return renderer;
}

function textOf(renderer: ReactTestRenderer, testID: string): string {
    const node = renderer.root.find(
        (candidate) =>
            candidate.type === Text && candidate.props.testID === testID,
    );
    const children = node.props.children as unknown;
    return Array.isArray(children) ? children.join("") : String(children);
}

/** Row hosts carry `accessible`; nested test IDs extend the row's. */
function rowLabels(renderer: ReactTestRenderer) {
    return renderer.root
        .findAll(
            (node) =>
                typeof node.type === "string" &&
                node.props.accessible === true &&
                typeof node.props.testID === "string",
        )
        .map((node) => [node.props.testID, node.props.accessibilityLabel]);
}

describe("YOUR CONDUITS — one row per Conduit ID", () => {
    test("This Device: one row with the merged count and the scope split", () => {
        const renderer = render([
            {
                key: LOCAL_ID,
                testID: "dash-conduit-local",
                station: "this-device",
                name: "Kitchen phone",
                id: LOCAL_ID,
                connected: 22,
                scopes: { personal: 4, public: 18 },
            },
        ]);
        expect(rowLabels(renderer)).toEqual([
            [
                "dash-conduit-local",
                "Kitchen phone, ID LABD, 22 connected: Personal 4, Public 18",
            ],
        ]);
        expect(textOf(renderer, "dash-conduit-local-name")).toBe(
            "Kitchen phone",
        );
        expect(textOf(renderer, "dash-conduit-local-connected")).toBe("22");
        expect(textOf(renderer, "dash-conduit-local-scopes")).toBe(
            "Personal 4 · Public 18",
        );
        renderer.root.findByProps({ testID: "dash-conduit-local-identicon" });
        // No per-scope rows any more.
        expect(
            renderer.root.findAllByProps({ testID: "dash-conduit-personal" }),
        ).toEqual([]);
        expect(
            renderer.root.findAllByProps({ testID: "dash-conduit-public" }),
        ).toEqual([]);
    });

    test("two Cloud conduits: two rows; unnamed falls back to Cloud, unknown counts read –", () => {
        const renderer = render([
            {
                key: CLOUD_A,
                testID: "dash-conduit-hosted-1",
                station: "cloud",
                name: "Maple",
                id: CLOUD_A,
                connected: 35,
                scopes: { personal: 35, public: 0 },
            },
            {
                key: CLOUD_B,
                testID: "dash-conduit-hosted-2",
                station: "cloud",
                name: null,
                id: CLOUD_B,
                connected: null,
                scopes: null,
            },
        ]);
        expect(rowLabels(renderer)).toEqual([
            [
                "dash-conduit-hosted-1",
                "Maple, ID OBGE, 35 connected: Personal 35, Public 0",
            ],
            ["dash-conduit-hosted-2", "Cloud, ID TTAZ, – connected"],
        ]);
        expect(textOf(renderer, "dash-conduit-hosted-2-name")).toBe("Cloud");
        expect(
            renderer.root.findAllByProps({
                testID: "dash-conduit-hosted-2-scopes",
            }),
        ).toEqual([]);
    });

    test("an unknown ID keeps the orb and the This Device fallback name", () => {
        const renderer = render([
            {
                key: "this-device",
                testID: "dash-conduit-local",
                station: "this-device",
                name: null,
                id: null,
                connected: 0,
                scopes: { personal: 0, public: 0 },
            },
        ]);
        renderer.root.findByProps({ testID: "dash-conduit-local-orb" });
        expect(rowLabels(renderer)).toEqual([
            [
                "dash-conduit-local",
                "This Device, ID –, 0 connected: Personal 0, Public 0",
            ],
        ]);
    });
});
