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

/** Texts of a row's scope pills (none when the row has no pill). */
function scopePills(renderer: ReactTestRenderer, rowTestID: string) {
    const [pills] = renderer.root.findAll(
        (node) =>
            typeof node.type === "string" &&
            node.props.testID === `${rowTestID}-scope`,
    );
    return pills
        ? pills.findAllByType(Text).map((node) => String(node.props.children))
        : [];
}

describe("YOUR CONDUITS — one row per Conduit ID, labelled LOCAL / CLOUD", () => {
    test("LOCAL: the label, ID, merged count and the scope split; no name", () => {
        const renderer = render([
            {
                key: LOCAL_ID,
                testID: "dash-conduit-local",
                station: "this-device",
                id: LOCAL_ID,
                connected: 4,
                scopes: { personal: 1, public: 3 },
                scope: null,
                unavailable: null,
            },
        ]);
        expect(rowLabels(renderer)).toEqual([
            [
                "dash-conduit-local",
                "Local, ID LABD, 4 connected: Personal 1, Public 3",
            ],
        ]);
        // Shown in capitals (LOCAL) by the text style.
        const kind = renderer.root.find(
            (node) =>
                node.type === Text &&
                node.props.testID === "dash-conduit-local-kind",
        );
        expect(kind.props.children).toBe("Local");
        expect(kind.props.style).toMatchObject({ textTransform: "uppercase" });
        expect(
            renderer.root.findAllByProps({ testID: "dash-conduit-local-name" }),
        ).toEqual([]);
        expect(textOf(renderer, "dash-conduit-local-connected")).toBe("4");
        expect(textOf(renderer, "dash-conduit-local-scopes")).toBe(
            "Personal 1 · Public 3",
        );
        renderer.root.findByProps({ testID: "dash-conduit-local-identicon" });
        // LOCAL serves both scopes: the split line, never a pill.
        expect(scopePills(renderer, "dash-conduit-local")).toEqual([]);
        // No per-scope rows any more.
        expect(
            renderer.root.findAllByProps({ testID: "dash-conduit-personal" }),
        ).toEqual([]);
        expect(
            renderer.root.findAllByProps({ testID: "dash-conduit-public" }),
        ).toEqual([]);
    });

    test("CLOUD rows: label, scope pill, ID and count (no scope line); unknown counts read –", () => {
        const renderer = render([
            {
                key: CLOUD_A,
                testID: "dash-conduit-hosted-1",
                station: "cloud",
                id: CLOUD_A,
                connected: 7,
                scopes: { personal: 7, public: 0 },
                scope: "personal",
                unavailable: null,
            },
            {
                key: CLOUD_B,
                testID: "dash-conduit-hosted-2",
                station: "cloud",
                id: CLOUD_B,
                connected: null,
                scopes: null,
                scope: null,
                unavailable: null,
            },
        ]);
        expect(rowLabels(renderer)).toEqual([
            ["dash-conduit-hosted-1", "Cloud, Personal, ID OBGE, 7 connected"],
            ["dash-conduit-hosted-2", "Cloud, ID TTAZ, – connected"],
        ]);
        expect(scopePills(renderer, "dash-conduit-hosted-1")).toEqual([
            "Personal",
        ]);
        // No scope in the snapshot: no pill (never a guess).
        expect(scopePills(renderer, "dash-conduit-hosted-2")).toEqual([]);
        expect(textOf(renderer, "dash-conduit-hosted-1-kind")).toBe("Cloud");
        expect(textOf(renderer, "dash-conduit-hosted-1-connected")).toBe("7");
        for (const id of ["dash-conduit-hosted-1", "dash-conduit-hosted-2"])
            expect(
                renderer.root.findAllByProps({ testID: `${id}-scopes` }),
            ).toEqual([]);
    });

    test("a Cloud ID sharing its scope's sum reads – and says why", () => {
        const renderer = render([
            {
                key: CLOUD_A,
                testID: "dash-conduit-hosted-1",
                station: "cloud",
                id: CLOUD_A,
                connected: null,
                scopes: null,
                scope: "public",
                unavailable: "shared-scope",
            },
        ]);
        expect(rowLabels(renderer)).toEqual([
            [
                "dash-conduit-hosted-1",
                "Cloud, Public, ID OBGE, connected count not available for each Cloud station separately",
            ],
        ]);
        expect(textOf(renderer, "dash-conduit-hosted-1-connected")).toBe("–");
    });

    test("an unknown ID keeps the orb and the LOCAL label", () => {
        const renderer = render([
            {
                key: "this-device",
                testID: "dash-conduit-local",
                station: "this-device",
                id: null,
                connected: 0,
                scopes: { personal: 0, public: 0 },
                scope: null,
                unavailable: null,
            },
        ]);
        renderer.root.findByProps({ testID: "dash-conduit-local-orb" });
        expect(rowLabels(renderer)).toEqual([
            [
                "dash-conduit-local",
                "Local, ID –, 0 connected: Personal 0, Public 0",
            ],
        ]);
    });

    test("a Cloud ID with conduits of both scopes shows both pills", () => {
        const renderer = render([
            {
                key: CLOUD_A,
                testID: "dash-conduit-hosted-1",
                station: "cloud",
                id: CLOUD_A,
                connected: 9,
                scopes: { personal: 4, public: 5 },
                scope: "mixed",
                unavailable: null,
            },
        ]);
        expect(scopePills(renderer, "dash-conduit-hosted-1")).toEqual([
            "Personal",
            "Public",
        ]);
        expect(rowLabels(renderer)).toEqual([
            [
                "dash-conduit-hosted-1",
                "Cloud, Personal, Public, ID OBGE, 9 connected",
            ],
        ]);
    });
});
