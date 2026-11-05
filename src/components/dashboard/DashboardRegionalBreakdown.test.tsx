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
import { InteractionManager, Modal } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    REGIONAL_BREAKDOWN_MAX_ROWS,
    RegionalBreakdownModal,
    RegionalBreakdownPanel,
    drawableRegionalRows,
} from "@/src/components/dashboard/DashboardRegionalBreakdown";
import type { RegionalImpactRow } from "@/src/hosted/dashboard/regional";
import { DASHBOARD_REGIONAL_DETAILS_FALLBACK_MS } from "@/src/hosted/dashboard/useInteractionGate";
import translationEN from "@/src/i18n/locales/en/translation.json";

// Keep expo-notifications (imported by `@/src/hooks`) out of this unit test.
jest.mock("@/src/hooks", () => ({ useReducedMotionPreference: () => true }));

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
    jest.useRealTimers();
    jest.restoreAllMocks();
});

function mount(element: React.ReactElement) {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(
            <I18nextProvider i18n={i18n}>{element}</I18nextProvider>,
        );
    });
    mounted.push(renderer!);
    return renderer!;
}

function testIDs(renderer: ReactTestRenderer): string[] {
    return renderer.root
        .findAll((node) => typeof node.type === "string")
        .map((node) => node.props.testID as string | undefined)
        .filter((id): id is string => Boolean(id));
}

function byTestID(renderer: ReactTestRenderer, testID: string) {
    return renderer.root.find(
        (node) => typeof node.type === "string" && node.props.testID === testID,
    );
}

/**
 * Synthetic three-letter region keys: never real countries. The map keeps
 * keys that are not two-letter codes, so they exercise the list without
 * a drawable shape.
 */
function syntheticRows(count: number): RegionalImpactRow[] {
    return Array.from({ length: count }, (_, index) => ({
        region: `X${String.fromCharCode(65 + Math.floor(index / 26))}${String.fromCharCode(65 + (index % 26))}`,
        connectedUsers: 0,
        bytesTransferred: (index + 1) * 1_000,
    }));
}

describe("drawableRegionalRows", () => {
    test("sorts by data shared and drops two-letter codes the map cannot place", () => {
        expect(
            drawableRegionalRows([
                { region: "XA", connectedUsers: 0, bytesTransferred: 900 },
                { region: "GL", connectedUsers: 0, bytesTransferred: 10 },
                { region: "XQZ", connectedUsers: 0, bytesTransferred: 50 },
            ]).map((row) => row.region),
        ).toEqual(["XQZ", "GL"]);
    });
});

describe("RegionalBreakdownModal", () => {
    test(`lists the top ${REGIONAL_BREAKDOWN_MAX_ROWS} regions by data shared`, () => {
        const rows = syntheticRows(20);
        const renderer = mount(
            <RegionalBreakdownModal
                isLoading={false}
                onClose={jest.fn()}
                rows={rows}
                window="48h"
            />,
        );
        const listed = testIDs(renderer)
            .filter((id) => id.startsWith("dash-regional-row-"))
            .map((id) => id.replace("dash-regional-row-", ""));
        expect(listed).toHaveLength(REGIONAL_BREAKDOWN_MAX_ROWS);
        expect(listed).toEqual(
            [...rows]
                .reverse()
                .slice(0, REGIONAL_BREAKDOWN_MAX_ROWS)
                .map((row) => row.region),
        );
    });

    test("shows a spinner until the list is released", () => {
        const renderer = mount(
            <RegionalBreakdownModal
                isLoading
                onClose={jest.fn()}
                rows={syntheticRows(3)}
                window="48h"
            />,
        );
        expect(testIDs(renderer)).toContain("dash-regional-loading");
        expect(testIDs(renderer)).not.toContain("dash-regional-list");
    });

    test("the close button and the backdrop close it", () => {
        const onClose = jest.fn();
        const renderer = mount(
            <RegionalBreakdownModal
                isLoading={false}
                onClose={onClose}
                rows={syntheticRows(3)}
                window="48h"
            />,
        );
        const close = renderer.root.find(
            (node) =>
                node.props.testID === "dash-regional-close" &&
                typeof node.props.onPress === "function",
        );
        expect(close.props.accessibilityLabel).toBe("Close conduit details");
        act(() => close.props.onPress());
        const backdrop = renderer.root.find(
            (node) =>
                node.props.testID === "dash-regional-backdrop" &&
                typeof node.props.onPress === "function",
        );
        act(() => backdrop.props.onPress());
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});

describe("RegionalBreakdownPanel", () => {
    test("tapping the map opens the breakdown; content is deferred; Back closes it", () => {
        jest.useFakeTimers();
        // Interactions never settle here: the fallback releases the list.
        jest.spyOn(
            InteractionManager,
            "runAfterInteractions",
        ).mockImplementation((() => ({
            cancel: jest.fn(),
            then: jest.fn(),
            done: jest.fn(),
        })) as unknown as typeof InteractionManager.runAfterInteractions);
        const renderer = mount(
            <RegionalBreakdownPanel rows={syntheticRows(3)} window="48h" />,
        );
        const modal = () => renderer.root.findByType(Modal);
        expect(modal().props.visible).toBe(false);
        const map = renderer.root.find(
            (node) =>
                node.props.testID === "dash-regional-map" &&
                typeof node.props.onPress === "function",
        );
        act(() => map.props.onPress());
        expect(modal().props.visible).toBe(true);
        expect(testIDs(renderer)).toContain("dash-regional-loading");
        act(() =>
            jest.advanceTimersByTime(DASHBOARD_REGIONAL_DETAILS_FALLBACK_MS),
        );
        expect(testIDs(renderer)).toContain("dash-regional-list");
        expect(byTestID(renderer, "dash-regional-row-XAC")).toBeTruthy();
        act(() => modal().props.onRequestClose());
        expect(modal().props.visible).toBe(false);
    });
});

describe("RegionalBreakdownPanel while the selected window loads", () => {
    test("keeps the map dimmed, reads as loading and cannot open", () => {
        const renderer = mount(
            <RegionalBreakdownPanel
                rows={syntheticRows(3)}
                window="48h"
                pending
            />,
        );
        const pending = byTestID(renderer, "dash-regional-pending");
        expect(pending.props.accessibilityRole).toBe("progressbar");
        expect(pending.props.accessibilityLabel).toBe("Loading activity…");
        const map = renderer.root.find(
            (node) =>
                node.props.testID === "dash-regional-map" &&
                typeof node.props.onPress === "function",
        );
        expect(map.props.disabled).toBe(true);
    });
});
