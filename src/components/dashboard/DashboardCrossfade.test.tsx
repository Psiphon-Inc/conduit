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
import React from "react";
import { I18nextProvider } from "react-i18next";
import { StyleSheet } from "react-native";
import {
    type ReactTestInstance,
    type ReactTestRenderer,
    act,
    create,
} from "react-test-renderer";

import { DashboardChart } from "@/src/components/dashboard/DashboardChart";
import { DashboardContent } from "@/src/components/dashboard/DashboardContent";
import {
    DASHBOARD_CROSSFADE_MS,
    DashboardCrossfade,
} from "@/src/components/dashboard/DashboardCrossfade";
import {
    type DashboardMetric,
    type DashboardWindow,
    buildDashboardBuckets,
    createLocalCalendar,
} from "@/src/hosted/dashboard/dashboardChart";
import type { DashboardStationSeries } from "@/src/hosted/dashboard/dashboardSources";
import { resolveCloudView } from "@/src/hosted/dashboard/dashboardViewState";
import { useDashboardLoad } from "@/src/hosted/dashboard/useDashboardLoad";
import translationEN from "@/src/i18n/locales/en/translation.json";

let mockReducedMotion = false;
jest.mock("@/src/hooks", () => ({
    useReducedMotionPreference: () => mockReducedMotion,
}));

const NOW = Date.parse("2026-10-26T13:28:00Z");
const calendar = createLocalCalendar("America/Toronto");
const i18n = createInstance();
beforeAll(async () => {
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
        interpolation: { escapeValue: false },
    });
});

beforeEach(() => {
    jest.useFakeTimers();
    mockReducedMotion = false;
});

const mounted: ReactTestRenderer[] = [];
afterEach(() => {
    act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
    jest.useRealTimers();
});

function stationSeries(
    window: DashboardWindow,
    scale = 1,
): DashboardStationSeries {
    const buckets = buildDashboardBuckets(window, NOW, calendar);
    const values = buckets.map((_, index) => ((index % 5) + 1) * scale);
    const series = { buckets, personal: values, public: values };
    return {
        connected: series,
        data: series,
        totalBytes: 1000 * scale,
        hasHistory: true,
    };
}

interface HarnessControls {
    setWindow: (window: DashboardWindow) => void;
    setMetric: (metric: DashboardMetric) => void;
    /** The Cloud response for `window` arrives (a fresh series). */
    arrive: (window: DashboardWindow, scale?: number) => void;
}

/**
 * The route's chip → load → content path for a Cloud station: the real
 * `useDashboardLoad` and `DashboardContent`, with the stats query reduced
 * to a per-window cache (a new window is fetching until `arrive`).
 */
function Harness({ controls }: { readonly controls: HarnessControls }) {
    const [window, setWindow] = React.useState<DashboardWindow>("48h");
    const [metric, setMetric] = React.useState<DashboardMetric>("data");
    const [cache, setCache] = React.useState<
        Partial<Record<DashboardWindow, DashboardStationSeries>>
    >(() => ({ "48h": stationSeries("48h") }));
    controls.setWindow = setWindow;
    controls.setMetric = setMetric;
    controls.arrive = (next, scale) =>
        setCache((current) => ({
            ...current,
            [next]: stationSeries(next, scale),
        }));
    const series = cache[window];
    const view = resolveCloudView(
        {
            kind: "owned",
            running: true,
            stats: series
                ? {
                      kind: "ready",
                      series,
                      generatedAtMs: NOW,
                      receivedAtMs: NOW,
                      fetching: false,
                  }
                : { kind: "loading" },
        },
        NOW,
    );
    const load = useDashboardLoad({
        station: "cloud",
        window,
        view,
        fetching: !series,
        onRetry: () => {},
    });
    return (
        <DashboardContent
            station="cloud"
            window={window}
            metric={metric}
            view={load.view}
            load={load.state}
            previousChart={load.previousChart}
            conduits={[]}
            conduitsSkeleton={null}
            nowMs={NOW}
            calendar={calendar}
            locale="en"
            onStationChange={() => {}}
            onWindowChange={setWindow}
            onMetricChange={setMetric}
            onGoHome={() => {}}
            onSetUpCloud={() => {}}
            onSignIn={() => {}}
            onRetry={() => {}}
        />
    );
}

interface ChartPaint {
    /** `testID:window:metric`, `@0.6` when dimmed inside its layer. */
    readonly label: string;
    /** Plotted: false until the chart's native layout has arrived. */
    readonly drawn: boolean;
}
interface CrossfadeLayer {
    readonly outgoing: boolean;
    readonly opacity: number;
    readonly charts: readonly ChartPaint[];
    readonly hiddenFromInput: boolean;
}
interface Frame {
    readonly step: string;
    readonly layers: readonly CrossfadeLayer[];
}

function opacityOf(node: ReactTestInstance): number {
    const value = StyleSheet.flatten(node.props.style)?.opacity;
    return typeof value === "number" ? value : 1;
}

function hostChildren(node: ReactTestInstance): ReactTestInstance[] {
    return node.children.flatMap((child) =>
        typeof child === "string"
            ? []
            : typeof child.type === "string"
              ? [child]
              : hostChildren(child),
    );
}

/** The chart crossfade as committed: each layer, its opacity and charts. */
function chartCrossfadeLayers(renderer: ReactTestRenderer): CrossfadeLayer[] {
    const crossfade = renderer.root
        .findAllByType(DashboardCrossfade)
        .find((node) => String(node.props.contentKey).startsWith("cloud:"));
    if (!crossfade) return [];
    const [container] = hostChildren(crossfade);
    return hostChildren(container).map((layer) => ({
        outgoing: layer.props["aria-hidden"] === true,
        opacity: opacityOf(layer),
        hiddenFromInput:
            layer.props.pointerEvents === "none" &&
            layer.props.importantForAccessibility === "no-hide-descendants" &&
            layer.props.accessibilityElementsHidden === true,
        charts: layer.findAllByType(DashboardChart).map((chart) => {
            let dim = 1;
            for (
                let node = chart.parent;
                node && node !== layer;
                node = node.parent
            ) {
                if (typeof node.type === "string") dim *= opacityOf(node);
            }
            const drawn =
                chart.findAll(
                    (node) =>
                        typeof node.type === "string" &&
                        node.props.testID === "dash-chart-ylabel",
                ).length > 0;
            return {
                label: `${chart.props.testID ?? "dash-chart"}:${chart.props.window}:${chart.props.metric}${dim < 1 ? `@${dim}` : ""}`,
                drawn,
            };
        }),
    }));
}

function describeFrame(frame: Frame): string {
    return `${frame.step.padEnd(14)} ${frame.layers
        .map(
            (layer) =>
                `[${layer.outgoing ? "out" : "in"} α=${layer.opacity} ${layer.charts
                    .map(
                        (chart) =>
                            `${chart.label}${chart.drawn ? "" : " (blank)"}`,
                    )
                    .join(", ")}]`,
        )
        .join(" ")}`;
}

/**
 * Mounts the harness and records every React commit (each one can reach
 * the screen; data arriving is not a discrete event, so React does not
 * flush its passive effects before painting). Native layout is simulated:
 * a newly mounted view gets its `onLayout` in a later commit, as on device,
 * so a remounted chart is blank until then.
 */
function mountDashboard() {
    const controls: HarnessControls = {
        setWindow: () => {},
        setMetric: () => {},
        arrive: () => {},
    };
    const frames: Frame[] = [];
    let step = "mount";
    let renderer: ReactTestRenderer | undefined;
    const laidOut = new WeakSet<object>();
    const deliverLayout = () => {
        for (let pass = 0; pass < 4; pass++) {
            const pending = renderer!.root.findAll(
                (node) =>
                    typeof node.type === "string" &&
                    typeof node.props.onLayout === "function" &&
                    !laidOut.has(node.instance ?? node),
            );
            if (pending.length === 0) return;
            act(() => {
                for (const node of pending) {
                    laidOut.add(node.instance ?? node);
                    node.props.onLayout({
                        nativeEvent: {
                            layout: {
                                x: 0,
                                y: 0,
                                width: String(node.type) === "Text" ? 24 : 320,
                                height: 20,
                            },
                        },
                    });
                }
            });
        }
    };
    act(() => {
        renderer = create(
            <React.Profiler
                id="dashboard"
                onRender={() => {
                    if (renderer) {
                        frames.push({
                            step,
                            layers: chartCrossfadeLayers(renderer),
                        });
                    }
                }}
            >
                <I18nextProvider i18n={i18n}>
                    <Harness controls={controls} />
                </I18nextProvider>
            </React.Profiler>,
        );
    });
    mounted.push(renderer!);
    deliverLayout();
    return {
        controls,
        /** Runs `update` as its own step, then delivers native layout. */
        step(name: string, update: () => void): Frame[] {
            step = name;
            const start = frames.length;
            act(update);
            deliverLayout();
            return frames.slice(start);
        },
        finishFade(): Frame[] {
            step = "fade";
            const start = frames.length;
            act(() => jest.advanceTimersByTime(DASHBOARD_CROSSFADE_MS + 50));
            return frames.slice(start);
        },
    };
}

function shows(frame: Frame, label: string): boolean {
    return frame.layers.some(
        (layer) =>
            layer.opacity > 0 &&
            layer.charts.some((chart) => chart.label === label && chart.drawn),
    );
}

function showsAlone(frame: Frame, label: string): boolean {
    return (
        frame.layers.length === 1 &&
        frame.layers[0].opacity === 1 &&
        shows(frame, label)
    );
}

/**
 * The reported flicker, as properties of the committed frames after a
 * chip press: the outgoing content stays on screen from the first frame
 * until the incoming content has fully replaced it, never a blank frame,
 * and once the new content stood alone the old one never comes back.
 */
function flickerViolations(
    frames: readonly Frame[],
    from: string,
    to: string,
): string[] {
    const violations: string[] = [];
    if (frames.length === 0) return ["no commit"];
    if (!shows(frames[0], from)) {
        violations.push(
            `first frame after the key change drops ${from}: ${describeFrame(frames[0])}`,
        );
    }
    let replaced = false;
    for (const frame of frames) {
        if (replaced && shows(frame, from)) {
            violations.push(
                `${from} reappears after ${to} was shown alone: ${describeFrame(frame)}`,
            );
        }
        if (showsAlone(frame, to)) replaced = true;
        else if (!shows(frame, from)) {
            violations.push(
                `frame shows neither ${from} nor ${to} alone: ${describeFrame(frame)}`,
            );
        }
    }
    if (!replaced) violations.push(`${to} never shown alone`);
    return violations;
}

const CHART_48H = "dash-chart:48h:data";
const PENDING_48H = "dash-chart-previous:48h:data@0.6";
const CHART_7D = "dash-chart:7d:data";

describe("chart crossfade on a chip press (every commit)", () => {
    test("metric chip: the old chart fades out over the new one, no flicker", () => {
        const dashboard = mountDashboard();
        const frames = [
            ...dashboard.step("Connected", () =>
                dashboard.controls.setMetric("connected"),
            ),
            ...dashboard.finishFade(),
        ];
        expect(
            flickerViolations(frames, CHART_48H, "dash-chart:48h:connected"),
        ).toEqual([]);
    });

    test("window chip: 48h → dimmed 48h while 7d loads → 7d, each a single fade", () => {
        const dashboard = mountDashboard();
        const pending = [
            ...dashboard.step("press 7d", () =>
                dashboard.controls.setWindow("7d"),
            ),
            ...dashboard.finishFade(),
        ];
        expect(flickerViolations(pending, CHART_48H, PENDING_48H)).toEqual([]);
        const arrived = [
            ...dashboard.step("7d arrives", () =>
                dashboard.controls.arrive("7d"),
            ),
            ...dashboard.finishFade(),
        ];
        expect(flickerViolations(arrived, PENDING_48H, CHART_7D)).toEqual([]);
    });

    test("data arriving mid-fade keeps the outgoing chart fading; it never returns", () => {
        const dashboard = mountDashboard();
        const frames = [
            ...dashboard.step("press 7d", () =>
                dashboard.controls.setWindow("7d"),
            ),
            ...dashboard.step("7d arrives", () =>
                dashboard.controls.arrive("7d"),
            ),
            ...dashboard.finishFade(),
        ];
        expect(flickerViolations(frames, CHART_48H, CHART_7D)).toEqual([]);
    });

    test("a refresh under the same key updates the chart in place", () => {
        const dashboard = mountDashboard();
        const before = dashboard.step("refresh", () =>
            dashboard.controls.arrive("48h", 2),
        );
        expect(before.length).toBeGreaterThan(0);
        for (const frame of before) {
            expect(frame.layers).toHaveLength(1);
            expect(showsAlone(frame, CHART_48H)).toBe(true);
        }
    });

    test("the outgoing layer never takes input or accessibility focus", () => {
        const dashboard = mountDashboard();
        const frames = dashboard.step("Connected", () =>
            dashboard.controls.setMetric("connected"),
        );
        const outgoing = frames.flatMap((frame) =>
            frame.layers.filter((layer) => layer.outgoing),
        );
        expect(outgoing.length).toBeGreaterThan(0);
        for (const layer of outgoing) expect(layer.hiddenFromInput).toBe(true);
    });

    test("Reduce Motion swaps at once: no outgoing layer, no fade", () => {
        mockReducedMotion = true;
        const dashboard = mountDashboard();
        const frames = dashboard.step("Connected", () =>
            dashboard.controls.setMetric("connected"),
        );
        expect(frames.length).toBeGreaterThan(0);
        for (const frame of frames) {
            expect(frame.layers).toHaveLength(1);
            expect(frame.layers[0].opacity).toBe(1);
        }
        expect(showsAlone(frames.at(-1)!, "dash-chart:48h:connected")).toBe(
            true,
        );
    });
});
