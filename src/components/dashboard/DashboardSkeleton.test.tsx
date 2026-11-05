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
import { StyleSheet } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    DashboardContent,
    type DashboardContentProps,
} from "@/src/components/dashboard/DashboardContent";
import { DASHBOARD_PENDING_CHART_OPACITY } from "@/src/components/dashboard/dashboardLayout";
import { createLocalCalendar } from "@/src/hosted/dashboard/dashboardChart";
import { buildDashboardConduitRows } from "@/src/hosted/dashboard/dashboardConduitRows";
import { resolveDashboardLoad } from "@/src/hosted/dashboard/dashboardLoadState";
import type { DashboardStationSeries } from "@/src/hosted/dashboard/dashboardSources";
import {
    type DashboardStation,
    type DashboardViewState,
    resolveCloudView,
    resolveThisDeviceView,
} from "@/src/hosted/dashboard/dashboardViewState";
import type { DashboardLiveData } from "@/src/hosted/dashboard/transforms";
import translationEN from "@/src/i18n/locales/en/translation.json";

jest.mock("@/src/components/Identicon", () => ({
    Identicon: (props: { value: string; size: number }) => {
        const { View } = jest.requireActual("react-native");
        return <View testID="identicon" {...props} />;
    },
}));

// Keep expo-notifications (imported by `@/src/hooks`) out of this unit test.
jest.mock("@/src/hooks", () => ({ useReducedMotionPreference: () => true }));

const NOW = Date.parse("2026-10-26T13:28:00Z");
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

function series(): DashboardStationSeries {
    const empty = { buckets: [], personal: [], public: [] };
    return { connected: empty, data: empty, totalBytes: 1, hasHistory: true };
}

function accountLive(): DashboardLiveData {
    const segment = (connectedUsers: number) => ({
        connectedUsers,
        connectingUsers: 0,
        bytesUpTotal: 0,
        bytesDownTotal: 0,
    });
    return {
        generatedAt: "2026-10-26T13:28:00Z",
        stationId: "OBGEfixture",
        announcing: 0,
        segments: {
            personal: segment(35),
            public: segment(52),
            total: segment(87),
        },
        personalRegionActivity: [],
        publicRegionActivity: [],
    };
}

function chartView(station: DashboardStation): DashboardViewState {
    return station === "this-device"
        ? resolveThisDeviceView({
              kind: "supported",
              status: "RUNNING",
              series: series(),
              updatedAtMs: NOW,
          })
        : resolveCloudView(
              {
                  kind: "owned",
                  running: true,
                  stats: {
                      kind: "ready",
                      series: series(),
                      generatedAtMs: NOW,
                      receivedAtMs: NOW,
                      fetching: false,
                  },
              },
              NOW,
          );
}

const ALL_SKELETON_ROWS = ["this-device", "cloud", "cloud"] as const;

/** Map rows (synthetic codes; the map draws none of them). */
const REGIONAL: DashboardContentProps["regional"] = {
    rows: [
        { region: "XA", connectedUsers: 1, bytesTransferred: 2_000 },
        { region: "XB", connectedUsers: 1, bytesTransferred: 1_000 },
    ],
    window: "48h",
    pending: false,
};

const LOADING = resolveCloudView(
    { kind: "owned", running: true, stats: { kind: "loading" } },
    NOW,
);

function render(input: {
    readonly station?: DashboardStation;
    readonly view: DashboardViewState;
    readonly timedOut?: boolean;
    readonly retained?: boolean;
    readonly conduitsSkeleton?: readonly DashboardStation[] | null;
    readonly regional?: DashboardContentProps["regional"];
}) {
    const station = input.station ?? "cloud";
    const load = resolveDashboardLoad({
        station,
        view: input.view,
        fetching: false,
        retainedChart: input.retained
            ? { station, window: "48h", series: series() }
            : null,
        timedOut: input.timedOut ?? false,
    });
    const props: DashboardContentProps = {
        station,
        window: "5m",
        metric: "data",
        view: load.view,
        load: load.state,
        previousChart: load.previousChart,
        // Every conduit, whatever the selector.
        conduits: buildDashboardConduitRows({
            local: {
                id: "LABD3V1CE0000000000000000000000000000000000",
                running: true,
                personalConnected: 4,
                publicConnected: 18,
            },
            cloud: {
                conduits: [
                    {
                        conduit_id: "c1",
                        proxy_id: "OBGEfixture",
                        traffic_scope: "personal",
                        status: "active",
                    },
                    {
                        conduit_id: "c2",
                        proxy_id: "TTAZfixture",
                        traffic_scope: "public",
                        status: "active",
                    },
                ],
                accountLive: accountLive(),
                liveByProxyId: new Map(),
            },
        }),
        conduitsSkeleton: input.conduitsSkeleton ?? null,
        regional: input.regional ?? null,
        nowMs: NOW,
        calendar: createLocalCalendar("America/Toronto"),
        locale: "en",
        onStationChange: jest.fn(),
        onWindowChange: jest.fn(),
        onMetricChange: jest.fn(),
        onGoHome: jest.fn(),
        onSetUpCloud: jest.fn(),
        onSignIn: jest.fn(),
        onRetry: jest.fn(),
    };
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(
            <I18nextProvider i18n={i18n}>
                <DashboardContent {...props} />
            </I18nextProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    mounted.push(renderer);
    return { renderer, props };
}

/** Host views only (the rendered tree, not component wrappers). */
function hosts(renderer: ReactTestRenderer) {
    return renderer.root.findAll((node) => typeof node.type === "string");
}

function byTestID(renderer: ReactTestRenderer, testID: string) {
    return hosts(renderer).filter((node) => node.props.testID === testID);
}

function hostTestIDs(renderer: ReactTestRenderer): string[] {
    return hosts(renderer)
        .map((node) => node.props.testID as string | undefined)
        .filter((id): id is string => Boolean(id));
}

function radio(renderer: ReactTestRenderer, testID: string) {
    const [node] = renderer.root.findAll(
        (candidate) =>
            candidate.props.testID === testID &&
            candidate.props.accessibilityRole === "radio",
    );
    return node;
}

/** Accessible elements outside hidden subtrees, with their labels. */
function accessibleLabels(renderer: ReactTestRenderer): string[] {
    const labels: string[] = [];
    const visit = (node: ReactTestRenderer["root"], hidden: boolean) => {
        const isHidden =
            hidden ||
            node.props?.importantForAccessibility === "no-hide-descendants";
        if (
            typeof node.type === "string" &&
            !isHidden &&
            node.props.accessible &&
            node.props.accessibilityLabel
        ) {
            labels.push(node.props.accessibilityLabel);
        }
        for (const child of node.children) {
            if (typeof child !== "string") visit(child, isHidden);
        }
    };
    visit(renderer.root, false);
    return labels;
}

describe("loading skeleton (load state `loading`)", () => {
    test("announced once as “Loading dashboard”; every block hidden and unfocusable", () => {
        const { renderer } = render({
            view: LOADING,
            conduitsSkeleton: ALL_SKELETON_ROWS,
        });
        const announcer = byTestID(renderer, "dash-skeleton");
        expect(announcer).toHaveLength(1);
        expect(announcer[0].props.accessible).toBe(true);
        expect(announcer[0].props.accessibilityRole).toBe("progressbar");
        expect(
            accessibleLabels(renderer).filter((label) =>
                /loading/i.test(label),
            ),
        ).toEqual(["Loading dashboard"]);
        const blocks = hosts(renderer).filter((node) =>
            String(node.props.testID ?? "").startsWith("dash-skeleton-"),
        );
        expect(blocks.length).toBeGreaterThan(0);
        for (const block of blocks) {
            expect(block.props.accessible).toBe(false);
            expect(block.props.importantForAccessibility).toBe(
                "no-hide-descendants",
            );
            expect(block.props["aria-hidden"]).toBe(true);
        }
    });

    test("chrome stays real; window and metric controls are disabled, the station selector is not", () => {
        const { renderer } = render({ view: LOADING });
        for (const id of ["dash-header", "dash-station", "dash-data-card"]) {
            expect(byTestID(renderer, id)).not.toHaveLength(0);
        }
        for (const id of [
            "dash-window-5m",
            "dash-window-48h",
            "dash-window-7d",
            "dash-window-30d",
            "dash-metric-connected",
            "dash-metric-data",
        ]) {
            expect(radio(renderer, id).props.accessibilityState).toMatchObject({
                disabled: true,
            });
        }
        expect(
            radio(renderer, "dash-station-hosted").props.accessibilityState,
        ).toMatchObject({ disabled: false });
    });

    test("skeletonises total, status, legend, chart and YOUR CONDUITS only", () => {
        const { renderer } = render({
            view: LOADING,
            conduitsSkeleton: ALL_SKELETON_ROWS,
            // Rows the map could show: the skeleton still has no map
            // (and no placeholder for it).
            regional: REGIONAL,
        });
        const ids = hostTestIDs(renderer);
        for (const id of [
            "dash-skeleton-total",
            "dash-skeleton-status",
            "dash-skeleton-legend",
            "dash-skeleton-chart",
            "dash-your-conduits-skeleton",
        ]) {
            expect(ids).toContain(id);
        }
        // Real data views are not on screen under the skeleton.
        for (const id of [
            "dash-total",
            "dash-status",
            "dash-legend",
            "dash-chart",
            "dash-your-conduits",
            "dash-loading",
            "dash-regional",
        ]) {
            expect(ids).not.toContain(id);
        }
        expect(
            ids.filter((id) => /^dash-skeleton-conduit-\d$/.test(id)),
        ).toEqual([
            "dash-skeleton-conduit-1",
            "dash-skeleton-conduit-2",
            "dash-skeleton-conduit-3",
        ]);
        // No country / impact placeholders (the map waits for content; the
        // countries page and impact sharing stay hidden).
        const text = JSON.stringify(renderer.toJSON());
        expect(text).not.toMatch(/countries|share your impact/i);
    });

    test("placeholder rows follow the real order: LOCAL (with the scope line), then CLOUD (with the scope pill line)", () => {
        const view = resolveThisDeviceView({
            kind: "supported",
            status: "UNKNOWN",
            series: series(),
            updatedAtMs: null,
        });
        const { renderer } = render({
            station: "this-device",
            view,
            conduitsSkeleton: ALL_SKELETON_ROWS,
        });
        const ghostLines = (testID: string) =>
            byTestID(renderer, testID)[0].findAll(
                (node) =>
                    typeof node.type === "string" &&
                    node.props["aria-hidden"] === true &&
                    StyleSheet.flatten(node.props.style)?.alignSelf ===
                        "flex-start",
            ).length;
        // kind, ID and the Personal · Public line, as the real LOCAL row;
        // CLOUD rows: kind, ID and the scope pill's line.
        expect(ghostLines("dash-skeleton-conduit-1")).toBe(3);
        expect(ghostLines("dash-skeleton-conduit-2")).toBe(3);
        expect(ghostLines("dash-skeleton-conduit-3")).toBe(3);
        expect(byTestID(renderer, "dash-skeleton-conduit-4")).toHaveLength(0);
    });

    test("rows skeleton alone (Data card loaded): one “Loading activity…” for the card", () => {
        const { renderer } = render({
            view: chartView("cloud"),
            conduitsSkeleton: ALL_SKELETON_ROWS,
        });
        expect(
            accessibleLabels(renderer).filter((label) =>
                /loading/i.test(label),
            ),
        ).toEqual(["Loading activity…"]);
        expect(hostTestIDs(renderer)).not.toContain("dash-skeleton");
    });
});

describe("YOUR CONDUITS lists every conduit, whatever the selector (2026-10-29)", () => {
    test.each(["this-device", "cloud"] as const)(
        "%s selected: LOCAL and both CLOUD rows, each with its own value",
        (station) => {
            const { renderer } = render({ station, view: chartView(station) });
            expect(
                accessibleLabels(renderer).filter((label) =>
                    /^(Local|Cloud), (Personal, |Public, )?ID/.test(label),
                ),
            ).toEqual([
                "Local, ID LABD, 22 connected: Personal 4, Public 18",
                "Cloud, Personal, ID OBGE, 35 connected",
                "Cloud, Public, ID TTAZ, 52 connected",
            ]);
        },
    );

    test("the rows stay beside the selected card's empty state", () => {
        const { renderer } = render({
            station: "this-device",
            view: resolveThisDeviceView({
                kind: "supported",
                status: "STOPPED",
                series: { ...series(), hasHistory: false },
                updatedAtMs: null,
            }),
        });
        const ids = hostTestIDs(renderer);
        expect(ids).toContain("dash-empty-device-off");
        expect(ids).toContain("dash-conduit-local");
        expect(ids).toContain("dash-conduit-hosted-2");
    });
});

describe("hand-offs", () => {
    test("timeout: the error state and Retry replace the skeleton (This Device copy)", () => {
        const view = resolveThisDeviceView({
            kind: "supported",
            status: "UNKNOWN",
            series: series(),
            updatedAtMs: null,
        });
        const { renderer, props } = render({
            station: "this-device",
            view,
            timedOut: true,
        });
        const ids = hostTestIDs(renderer);
        expect(ids).toContain("dash-error");
        expect(ids.some((id) => id.startsWith("dash-skeleton"))).toBe(false);
        expect(JSON.stringify(renderer.toJSON())).toContain(
            "Couldn’t read This Device’s activity. Try again.",
        );
        const retry = renderer.root.findAll(
            (node) =>
                node.props.testID === "dash-retry" &&
                typeof node.props.onPress === "function",
        )[0];
        act(() => retry.props.onPress());
        expect(props.onRetry).toHaveBeenCalledTimes(1);
        expect(
            radio(renderer, "dash-window-48h").props.accessibilityState,
        ).toMatchObject({ disabled: false });
    });

    test("window switch: previous chart dimmed to 60%, YOUR CONDUITS kept, no skeleton", () => {
        const { renderer } = render({
            station: "this-device",
            view: LOADING,
            retained: true,
        });
        const pending = byTestID(renderer, "dash-chart-pending")[0];
        expect(StyleSheet.flatten(pending.props.style).opacity).toBe(
            DASHBOARD_PENDING_CHART_OPACITY,
        );
        expect(pending.props.accessibilityLabel).toBe("Loading activity…");
        const ids = hostTestIDs(renderer);
        expect(ids).toContain("dash-chart-previous");
        expect(ids).not.toContain("dash-chart");
        expect(ids).toContain("dash-your-conduits");
        expect(ids.some((id) => id.startsWith("dash-skeleton"))).toBe(false);
        expect(
            radio(renderer, "dash-window-48h").props.accessibilityState,
        ).toMatchObject({ disabled: false });
    });

    test("empty states replace the skeleton", () => {
        const { renderer } = render({
            view: resolveCloudView({ kind: "none" }, NOW),
            timedOut: true,
        });
        const ids = hostTestIDs(renderer);
        expect(ids).toContain("dash-empty-no-cloud");
        expect(ids.some((id) => id.startsWith("dash-skeleton"))).toBe(false);
    });
});

describe("“Who are you helping?” map", () => {
    test.each(["this-device", "cloud"] as const)(
        "%s: sits between Data shared and YOUR CONDUITS once loaded",
        (station) => {
            const { renderer } = render({
                station,
                view: chartView(station),
                regional: REGIONAL,
            });
            const ids = hostTestIDs(renderer);
            const at = (id: string) => ids.indexOf(id);
            expect(at("dash-regional")).toBeGreaterThan(at("dash-data-card"));
            expect(at("dash-your-conduits")).toBeGreaterThan(
                at("dash-regional"),
            );
            expect(JSON.stringify(renderer.toJSON())).toMatch(
                /Who are you helping\?/,
            );
            const map = byTestID(renderer, "dash-regional-map")[0];
            expect(map.props.accessibilityLabel).toBe(
                "Open regional breakdown",
            );
        },
    );

    test("hidden without rows", () => {
        for (const regional of [
            null,
            { rows: [], window: "48h" as const, pending: false },
        ]) {
            const { renderer } = render({
                station: "cloud",
                view: chartView("cloud"),
                regional,
            });
            expect(hostTestIDs(renderer)).not.toContain("dash-regional");
        }
    });

    test("hidden when the station has no Data card (no Cloud)", () => {
        const { renderer } = render({
            station: "cloud",
            view: resolveCloudView({ kind: "none" }, NOW),
            regional: REGIONAL,
        });
        expect(hostTestIDs(renderer)).not.toContain("dash-regional");
    });
});
