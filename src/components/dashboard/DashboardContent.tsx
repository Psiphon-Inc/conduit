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
import React from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { DashboardChart } from "@/src/components/dashboard/DashboardChart";
import { DashboardCrossfade } from "@/src/components/dashboard/DashboardCrossfade";
import {
    DashboardActionButton,
    DashboardConduitBadge,
    DashboardConduitRowLayout,
    DashboardConduitScopePills,
    DashboardConduitsCard,
    DashboardEmptyPanel,
    DashboardGlassCard,
    DashboardLegendItem,
    DashboardSectionHeading,
} from "@/src/components/dashboard/DashboardParts";
import {
    DashboardChartSkeleton,
    DashboardLegendSkeleton,
    DashboardStatusSkeleton,
    DashboardTotalSkeleton,
    DashboardYourConduitsSkeleton,
} from "@/src/components/dashboard/DashboardSkeleton";
import {
    DASHBOARD_CONDUIT_COUNT_ROW,
    DASHBOARD_CONDUIT_COUNT_SUFFIX_TEXT,
    DASHBOARD_CONDUIT_COUNT_TEXT,
    DASHBOARD_CONDUIT_ID_TEXT,
    DASHBOARD_CONDUIT_KIND_TEXT,
    DASHBOARD_CONDUIT_SCOPES_LINES,
    DASHBOARD_CONDUIT_SCOPES_TEXT,
    DASHBOARD_LEGEND_ROW,
    DASHBOARD_PENDING_CHART_OPACITY,
    DASHBOARD_STATUS_TEXT,
    DASHBOARD_TOTAL_ROW,
    DASHBOARD_TOTAL_SUFFIX_TEXT,
    DASHBOARD_TOTAL_VALUE_TEXT,
} from "@/src/components/dashboard/dashboardLayout";
import { SegmentedControl } from "@/src/components/ui/SegmentedControl";
import {
    SKELETON_HIDDEN_PROPS,
    SkeletonPulse,
} from "@/src/components/ui/Skeleton";
import {
    DASHBOARD_WINDOWS,
    type DashboardMetric,
    type DashboardWindow,
    type LocalCalendar,
    formatDashboardBytes,
    seriesHasCoverableGaps,
    seriesStats,
} from "@/src/hosted/dashboard/dashboardChart";
import type {
    DashboardConduitRow,
    DashboardConduitScope,
} from "@/src/hosted/dashboard/dashboardConduitRows";
import {
    type DashboardLoadState,
    type DashboardRetainedChart,
    dashboardControlsDisabled,
} from "@/src/hosted/dashboard/dashboardLoadState";
import {
    type DashboardEmptyKind,
    type DashboardStation,
    type DashboardStatus,
    type DashboardViewState,
    shortConduitId,
} from "@/src/hosted/dashboard/dashboardViewState";
import type { DashboardRegionalState } from "@/src/hosted/dashboard/useDashboardRegional";

export interface DashboardContentProps {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly metric: DashboardMetric;
    /** The view to render (`useDashboardLoad`'s, after the timeout rule). */
    readonly view: DashboardViewState;
    /** Load state: the page renders from it (skeleton, dim, …). */
    readonly load: DashboardLoadState;
    /** The station's previous-window chart, dimmed while this window loads. */
    readonly previousChart: DashboardRetainedChart | null;
    /** YOUR CONDUITS: every conduit (LOCAL, then CLOUD), whatever `station`. */
    readonly conduits: readonly DashboardConduitRow[];
    /**
     * YOUR CONDUITS placeholder rows (`skeletonConduitRowKinds`) while no
     * row has data yet (`useConduitRowsSkeleton`); `null` = the real rows.
     * Independent of the selected station's load state.
     */
    readonly conduitsSkeleton: readonly DashboardStation[] | null;
    /**
     * The world map card between Data shared and YOUR CONDUITS; hidden
     * when absent or without rows, and while the Data card is a skeleton
     * or not shown. The route passes rows only once its heavy content gate
     * has opened.
     */
    readonly regional?: DashboardRegionalState | null;
    readonly nowMs: number;
    readonly calendar: LocalCalendar;
    readonly locale: string;
    readonly onStationChange: (station: DashboardStation) => void;
    readonly onWindowChange: (window: DashboardWindow) => void;
    readonly onMetricChange: (metric: DashboardMetric) => void;
    readonly onGoHome: () => void;
    readonly onSetUpCloud: () => void;
    readonly onSignIn: () => void;
    readonly onRetry: () => void;
}

type RegionalBreakdownModule =
    typeof import("@/src/components/dashboard/DashboardRegionalBreakdown");
let regionalBreakdownModule: RegionalBreakdownModule | null = null;

/**
 * The world map card, loaded on first use: its module holds the world map
 * shapes and the lookup tables built from them, so requiring it lazily
 * (only once the route's heavy content gate has passed rows) keeps that
 * work out of the Dashboard's first paint. Metro bundles it as usual; only
 * its evaluation is deferred.
 */
function LazyRegionalBreakdownPanel(
    props: React.ComponentProps<
        RegionalBreakdownModule["RegionalBreakdownPanel"]
    >,
) {
    regionalBreakdownModule ??=
        require("@/src/components/dashboard/DashboardRegionalBreakdown") as RegionalBreakdownModule;
    const { RegionalBreakdownPanel } = regionalBreakdownModule;
    return <RegionalBreakdownPanel {...props} />;
}

const PERIOD_KEYS: Record<DashboardWindow, string> = {
    "5m": "DASHBOARD_PERIOD_LIVE_I18N.string",
    "48h": "DASHBOARD_PERIOD_48H_I18N.string",
    "7d": "DASHBOARD_PERIOD_7D_I18N.string",
    "30d": "DASHBOARD_PERIOD_30D_I18N.string",
};

const WINDOW_LABEL_KEYS: Record<DashboardWindow, string> = {
    "5m": "DASHBOARD_WINDOW_LIVE_I18N.string",
    "48h": "DASHBOARD_WINDOW_48H_I18N.string",
    "7d": "DASHBOARD_WINDOW_7D_I18N.string",
    "30d": "DASHBOARD_WINDOW_30D_I18N.string",
};

const PLACEHOLDER = "–";

export function formatDashboardTime(ms: number, locale: string): string {
    try {
        return new Intl.DateTimeFormat(locale, {
            hour: "numeric",
            minute: "2-digit",
        }).format(new Date(ms));
    } catch {
        return new Date(ms).toLocaleTimeString();
    }
}

/**
 * Dashboard v1 page content (one scrolling page; the route or lab owns the
 * scroll view). Station selection switches the Data shared card; YOUR
 * CONDUITS always lists every conduit.
 */
export function DashboardContent(props: DashboardContentProps) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const { view, load } = props;
    const skeleton = load.kind === "loading";
    const conduitsSkeleton = props.conduitsSkeleton;
    const showConduits = conduitsSkeleton
        ? conduitsSkeleton.length > 0
        : props.conduits.length > 0;
    const regional =
        view.showDataCard && !skeleton && props.regional?.rows.length
            ? props.regional
            : null;
    return (
        <SkeletonPulse active={skeleton || conduitsSkeleton !== null}>
            <View
                testID="dashboard-content"
                style={{ paddingHorizontal: 16, gap: 16 }}
            >
                <View
                    style={{ height: 56, justifyContent: "center" }}
                    testID="dash-header"
                >
                    <Text
                        accessibilityRole="header"
                        style={{
                            fontFamily: "JuraRegular",
                            fontSize: 28,
                            lineHeight: 36,
                            color: skin.home.text,
                        }}
                    >
                        {t("DASHBOARD_I18N.string")}
                    </Text>
                </View>
                <SegmentedControl
                    testID="dash-station"
                    label={t("DASHBOARD_STATION_SELECTOR_I18N.string")}
                    options={[
                        {
                            value: "this-device",
                            label: t("DASHBOARD_THIS_DEVICE_I18N.string"),
                            testID: "dash-station-local",
                        },
                        {
                            value: "cloud",
                            label: t("DASHBOARD_CLOUD_I18N.string"),
                            testID: "dash-station-hosted",
                        },
                    ]}
                    value={props.station}
                    onChange={props.onStationChange}
                />
                {view.showDataCard ? (
                    <DataSharedSection {...props} />
                ) : view.body.kind === "empty" ? (
                    <StandaloneEmptyCard
                        empty={view.body.empty}
                        onSetUpCloud={props.onSetUpCloud}
                        onSignIn={props.onSignIn}
                    />
                ) : null}
                {regional ? (
                    <LazyRegionalBreakdownPanel
                        rows={regional.rows}
                        window={regional.window}
                        pending={regional.pending}
                    />
                ) : null}
                {showConduits ? (
                    <DashboardCrossfade
                        contentKey={conduitsSkeleton ? "skeleton" : "content"}
                    >
                        {conduitsSkeleton ? (
                            <DashboardYourConduitsSkeleton
                                rows={conduitsSkeleton}
                                // One announcement: the Data card's skeleton
                                // says “Loading dashboard” when it shows.
                                announce={!skeleton}
                            />
                        ) : (
                            <DashboardYourConduits rows={props.conduits} />
                        )}
                    </DashboardCrossfade>
                ) : null}
            </View>
        </SkeletonPulse>
    );
}

function DataSharedSection(props: DashboardContentProps) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const { view, window, metric, load } = props;
    const skeleton = load.kind === "loading";
    const controlsDisabled = dashboardControlsDisabled(load);
    const phase = skeleton ? "skeleton" : "content";
    const period = t(PERIOD_KEYS[window]);
    const total =
        view.totalBytes === null
            ? null
            : formatDashboardBytes(view.totalBytes, props.locale);
    const totalValue = total?.value ?? PLACEHOLDER;
    const totalUnit = total?.unit ?? "";
    const totalLabel = total
        ? `${total.value} ${total.unit} · ${period}`
        : t(
              view.body.kind === "error"
                  ? "DASHBOARD_TOTAL_UNAVAILABLE_ACCESSIBILITY_I18N.string"
                  : "DASHBOARD_TOTAL_LOADING_ACCESSIBILITY_I18N.string",
              { period },
          );
    // Window/metric/body crossfade; the body key also tells the skeleton,
    // the dimmed previous chart and each real body apart.
    const bodyKey = skeleton
        ? "skeleton"
        : props.previousChart
          ? "previous"
          : view.body.kind;
    return (
        <View style={{ gap: 8 }}>
            <DashboardSectionHeading>
                {t("DASHBOARD_DATA_SHARED_I18N.string")}
            </DashboardSectionHeading>
            <DashboardGlassCard testID="dash-data-card">
                <DashboardCrossfade contentKey={phase}>
                    {skeleton ? (
                        <DashboardTotalSkeleton period={period} />
                    ) : (
                        <View
                            testID="dash-total"
                            accessible
                            accessibilityLabel={totalLabel}
                            style={DASHBOARD_TOTAL_ROW}
                        >
                            <Text
                                style={[
                                    DASHBOARD_TOTAL_VALUE_TEXT,
                                    { color: skin.home.text },
                                ]}
                            >
                                {totalValue}
                            </Text>
                            <Text
                                style={[
                                    DASHBOARD_TOTAL_SUFFIX_TEXT,
                                    { color: skin.home.text },
                                ]}
                            >
                                {totalUnit
                                    ? t("DASHBOARD_TOTAL_SUFFIX_I18N.string", {
                                          unit: totalUnit,
                                          period,
                                      })
                                    : period}
                            </Text>
                        </View>
                    )}
                </DashboardCrossfade>
                {view.status ? (
                    <DashboardCrossfade contentKey={phase}>
                        {skeleton ? (
                            <DashboardStatusSkeleton
                                time={formatDashboardTime(
                                    props.nowMs,
                                    props.locale,
                                )}
                            />
                        ) : (
                            <Text
                                testID="dash-status"
                                accessibilityLiveRegion="polite"
                                style={[
                                    DASHBOARD_STATUS_TEXT,
                                    { color: skin.home.text },
                                ]}
                            >
                                {statusText(view.status, t, props.locale)}
                            </Text>
                        )}
                    </DashboardCrossfade>
                ) : null}
                <SegmentedControl
                    testID="dash-window"
                    label={t("DASHBOARD_WINDOW_SELECTOR_I18N.string")}
                    options={DASHBOARD_WINDOWS.map((value) => ({
                        value,
                        label: t(WINDOW_LABEL_KEYS[value]),
                        testID: `dash-window-${value}`,
                    }))}
                    value={window}
                    onChange={props.onWindowChange}
                    disabled={controlsDisabled}
                />
                <View
                    style={{
                        flexDirection: "row",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                    }}
                >
                    <View
                        style={{ flexGrow: 1, flexBasis: 168, maxWidth: 232 }}
                    >
                        <SegmentedControl
                            testID="dash-metric"
                            size="small"
                            label={t("DASHBOARD_METRIC_SELECTOR_I18N.string")}
                            options={[
                                {
                                    value: "connected",
                                    label: t(
                                        "DASHBOARD_METRIC_CONNECTED_I18N.string",
                                    ),
                                    testID: "dash-metric-connected",
                                },
                                {
                                    value: "data",
                                    label: t(
                                        "DASHBOARD_METRIC_DATA_I18N.string",
                                    ),
                                    testID: "dash-metric-data",
                                },
                            ]}
                            value={metric}
                            onChange={props.onMetricChange}
                            disabled={controlsDisabled}
                        />
                    </View>
                    <DashboardCrossfade contentKey={phase}>
                        {skeleton ? (
                            <DashboardLegendSkeleton />
                        ) : (
                            <View
                                testID="dash-legend"
                                style={DASHBOARD_LEGEND_ROW}
                            >
                                <DashboardLegendItem
                                    label={t(
                                        "DASHBOARD_LEGEND_PERSONAL_I18N.string",
                                    )}
                                    color={skin.chart.personal}
                                />
                                <DashboardLegendItem
                                    label={t(
                                        "DASHBOARD_LEGEND_PUBLIC_I18N.string",
                                    )}
                                    color={skin.chart.public}
                                />
                            </View>
                        )}
                    </DashboardCrossfade>
                </View>
                <DashboardCrossfade
                    contentKey={`${props.station}:${window}:${metric}:${bodyKey}`}
                >
                    <DataBody {...props} period={period} />
                </DashboardCrossfade>
            </DashboardGlassCard>
        </View>
    );
}

function DataBody(props: DashboardContentProps & { readonly period: string }) {
    const { t } = useTranslation();
    const { view, metric, load } = props;
    switch (load.kind) {
        case "loading":
            return <DashboardChartSkeleton />;
        case "error":
            return (
                <DashboardEmptyPanel
                    testID="dash-error"
                    message={t(
                        props.station === "this-device"
                            ? "DASHBOARD_ERROR_DEVICE_BODY_I18N.string"
                            : "DASHBOARD_ERROR_BODY_I18N.string",
                    )}
                    action={
                        <DashboardActionButton
                            testID="dash-retry"
                            variant="text"
                            label={t("DASHBOARD_RETRY_I18N.string")}
                            onPress={props.onRetry}
                        />
                    }
                />
            );
        case "empty":
            return (
                <InlineEmptyPanel
                    empty={load.reason}
                    onGoHome={props.onGoHome}
                />
            );
        case "refreshing":
        case "loaded": {
            if (props.previousChart) {
                return (
                    <PreviousWindowChart
                        {...props}
                        previous={props.previousChart}
                    />
                );
            }
            if (view.body.kind !== "chart") return null;
            const series =
                metric === "data"
                    ? view.body.series.data
                    : view.body.series.connected;
            return (
                <DashboardChart
                    window={props.window}
                    metric={metric}
                    series={series}
                    nowMs={props.nowMs}
                    calendar={props.calendar}
                    locale={props.locale}
                    accessibilitySummary={chartSummary(
                        series,
                        view.body.series.coverageStartIndex ?? 0,
                        metric,
                        props.period,
                        t,
                        props.locale,
                    )}
                />
            );
        }
    }
}

/**
 * Window switch to a window with no data yet: the station's chart for the
 * previous window stays, dimmed to 60%, until the new one crossfades in
 * (never a skeleton). Screen readers hear “Loading
 * activity…”, not the previous window's summary.
 */
function PreviousWindowChart(
    props: DashboardContentProps & {
        readonly previous: DashboardRetainedChart;
    },
) {
    const { t } = useTranslation();
    const { previous, metric } = props;
    return (
        <View
            testID="dash-chart-pending"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={t("DASHBOARD_LOADING_I18N.string")}
            accessibilityState={{ busy: true }}
            aria-busy
            style={{ opacity: DASHBOARD_PENDING_CHART_OPACITY }}
        >
            <View {...SKELETON_HIDDEN_PROPS}>
                <DashboardChart
                    testID="dash-chart-previous"
                    window={previous.window}
                    metric={metric}
                    series={
                        metric === "data"
                            ? previous.series.data
                            : previous.series.connected
                    }
                    nowMs={props.nowMs}
                    calendar={props.calendar}
                    locale={props.locale}
                    accessibilitySummary=""
                />
            </View>
        </View>
    );
}

function InlineEmptyPanel({
    empty,
    onGoHome,
}: {
    readonly empty: DashboardEmptyKind;
    readonly onGoHome: () => void;
}) {
    const { t } = useTranslation();
    switch (empty) {
        case "device-off":
            return (
                <DashboardEmptyPanel
                    testID="dash-empty-device-off"
                    message={t("DASHBOARD_EMPTY_DEVICE_OFF_I18N.string")}
                    action={
                        <DashboardActionButton
                            testID="dash-go-home"
                            variant="text"
                            label={t("DASHBOARD_GO_TO_HOME_I18N.string")}
                            onPress={onGoHome}
                        />
                    }
                />
            );
        case "device-no-data":
            return (
                <DashboardEmptyPanel
                    testID="dash-empty-device-no-data"
                    message={t("DASHBOARD_EMPTY_DEVICE_NO_DATA_I18N.string")}
                />
            );
        case "cloud-no-data":
            return (
                <DashboardEmptyPanel
                    testID="dash-empty-cloud-no-data"
                    message={t("DASHBOARD_EMPTY_CLOUD_NO_DATA_I18N.string")}
                />
            );
        default:
            return null;
    }
}

function StandaloneEmptyCard({
    empty,
    onSetUpCloud,
    onSignIn,
}: {
    readonly empty: DashboardEmptyKind;
    readonly onSetUpCloud: () => void;
    readonly onSignIn: () => void;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const content: {
        title: string | null;
        body: string;
        action: React.ReactNode;
    } | null =
        empty === "no-cloud"
            ? {
                  title: t("DASHBOARD_NO_CLOUD_TITLE_I18N.string"),
                  body: t("DASHBOARD_NO_CLOUD_BODY_I18N.string"),
                  action: (
                      <DashboardActionButton
                          testID="dash-set-up-cloud"
                          variant="outline"
                          label={t("DASHBOARD_SET_UP_CLOUD_I18N.string")}
                          onPress={onSetUpCloud}
                      />
                  ),
              }
            : empty === "cloud-signed-out"
              ? {
                    title: t("DASHBOARD_SIGNED_OUT_TITLE_I18N.string"),
                    body: t("DASHBOARD_SIGNED_OUT_BODY_I18N.string"),
                    action: (
                        <DashboardActionButton
                            testID="dash-sign-in"
                            variant="outline"
                            label={t("DASHBOARD_SIGN_IN_I18N.string")}
                            onPress={onSignIn}
                        />
                    ),
                }
              : empty === "device-unsupported"
                ? {
                      title: t("DASHBOARD_UNSUPPORTED_TITLE_I18N.string"),
                      body: t("DASHBOARD_UNSUPPORTED_BODY_I18N.string"),
                      action: null,
                  }
                : empty === "cloud-unavailable"
                  ? {
                        title: null,
                        body: t("DASHBOARD_CLOUD_UNAVAILABLE_I18N.string"),
                        action: null,
                    }
                  : null;
    if (!content) return null;
    return (
        <DashboardGlassCard
            testID={`dash-empty-${empty}`}
            style={{
                paddingHorizontal: 20,
                paddingVertical: 24,
                gap: 10,
                alignItems: "center",
            }}
        >
            {content.title ? (
                <Text
                    accessibilityRole="header"
                    style={{
                        fontFamily: "JuraBold",
                        fontSize: 18,
                        lineHeight: 24,
                        textAlign: "center",
                        color: skin.home.text,
                    }}
                >
                    {content.title}
                </Text>
            ) : null}
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    textAlign: "center",
                    color: skin.home.text,
                }}
            >
                {content.body}
            </Text>
            {content.action}
        </DashboardGlassCard>
    );
}

function formatConduitCount(count: number | null): string {
    return count === null
        ? PLACEHOLDER
        : String(Math.max(0, Math.round(count)));
}

const SCOPE_LABEL_KEYS: Record<DashboardConduitScope, readonly string[]> = {
    personal: ["SCOPE_PERSONAL_I18N.string"],
    public: ["SCOPE_COMMON_I18N.string"],
    mixed: ["SCOPE_PERSONAL_I18N.string", "SCOPE_COMMON_I18N.string"],
};

/**
 * YOUR CONDUITS: one row per Conduit ID — This
 * Device is one row, each Cloud conduit one row — with its Identicon badge,
 * a LOCAL / CLOUD label (no station name), the short ID and the merged
 * “N connected”. Only the LOCAL row (it runs both scopes) adds the
 * “Personal p · Public q” line; CLOUD rows show on that line the scope
 * their ID serves instead, as a Personal or Public pill (both for an ID
 * with conduits of each scope).
 */
export function DashboardYourConduits({
    rows,
}: {
    readonly rows: readonly DashboardConduitRow[];
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const color = { color: skin.home.text };
    return (
        <View style={{ gap: 8 }} testID="dash-your-conduits">
            <DashboardSectionHeading>
                {t("DASHBOARD_YOUR_CONDUITS_I18N.string")}
            </DashboardSectionHeading>
            <DashboardConduitsCard>
                {rows.map((row) => {
                    const local = row.station === "this-device";
                    const kind = t(
                        local
                            ? "DASHBOARD_CONDUIT_LOCAL_I18N.string"
                            : "DASHBOARD_CONDUIT_CLOUD_I18N.string",
                    );
                    const scopeLabels =
                        !local && row.scope
                            ? SCOPE_LABEL_KEYS[row.scope].map((key) => t(key))
                            : [];
                    // Screen readers hear the scope with the label.
                    const name = [kind, ...scopeLabels].join(", ");
                    const id = row.id ? shortConduitId(row.id) : PLACEHOLDER;
                    const count = formatConduitCount(row.connected);
                    const scopes =
                        local && row.scopes
                            ? {
                                  personal: formatConduitCount(
                                      row.scopes.personal,
                                  ),
                                  public: formatConduitCount(row.scopes.public),
                              }
                            : null;
                    return (
                        <DashboardConduitRowLayout
                            key={row.key}
                            testID={row.testID}
                            accessibilityLabel={
                                row.unavailable === "shared-scope"
                                    ? t(
                                          "DASHBOARD_CONDUIT_ROW_LABEL_UNAVAILABLE_I18N.string",
                                          { name, id },
                                      )
                                    : scopes
                                      ? t(
                                            "DASHBOARD_CONDUIT_ROW_LABEL_SCOPES_I18N.string",
                                            {
                                                name,
                                                id,
                                                connected: count,
                                                ...scopes,
                                            },
                                        )
                                      : t(
                                            "DASHBOARD_CONDUIT_ROW_LABEL_I18N.string",
                                            {
                                                name,
                                                id,
                                                connected: count,
                                            },
                                        )
                            }
                            badge={
                                <DashboardConduitBadge
                                    rowTestID={row.testID}
                                    conduitId={row.id}
                                />
                            }
                            kind={
                                <Text
                                    numberOfLines={1}
                                    testID={`${row.testID}-kind`}
                                    style={{
                                        ...DASHBOARD_CONDUIT_KIND_TEXT,
                                        ...color,
                                    }}
                                >
                                    {kind}
                                </Text>
                            }
                            id={
                                <Text
                                    numberOfLines={1}
                                    style={[DASHBOARD_CONDUIT_ID_TEXT, color]}
                                >
                                    {t("DASHBOARD_CONDUIT_ID_I18N.string", {
                                        id,
                                    })}
                                </Text>
                            }
                            scopes={
                                scopes ? (
                                    <Text
                                        numberOfLines={
                                            DASHBOARD_CONDUIT_SCOPES_LINES
                                        }
                                        testID={`${row.testID}-scopes`}
                                        style={[
                                            DASHBOARD_CONDUIT_SCOPES_TEXT,
                                            color,
                                        ]}
                                    >
                                        {t(
                                            "DASHBOARD_CONDUIT_SCOPES_I18N.string",
                                            scopes,
                                        )}
                                    </Text>
                                ) : scopeLabels.length > 0 ? (
                                    <DashboardConduitScopePills
                                        labels={scopeLabels}
                                        testID={`${row.testID}-scope`}
                                    />
                                ) : null
                            }
                            trailing={
                                <View style={DASHBOARD_CONDUIT_COUNT_ROW}>
                                    <Text
                                        testID={`${row.testID}-connected`}
                                        style={[
                                            DASHBOARD_CONDUIT_COUNT_TEXT,
                                            color,
                                        ]}
                                    >
                                        {count}
                                    </Text>
                                    <Text
                                        style={[
                                            DASHBOARD_CONDUIT_COUNT_SUFFIX_TEXT,
                                            color,
                                        ]}
                                    >
                                        {t(
                                            "DASHBOARD_CONNECTED_SUFFIX_I18N.string",
                                        )}
                                    </Text>
                                </View>
                            }
                        />
                    );
                })}
            </DashboardConduitsCard>
        </View>
    );
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

function statusText(
    status: DashboardStatus,
    t: Translate,
    locale: string,
): string {
    switch (status.kind) {
        case "off":
            return t("DASHBOARD_STATUS_OFF_I18N.string");
        case "loading":
            return t("DASHBOARD_STATUS_LOADING_I18N.string");
        case "running":
            return status.updatedAtMs === null
                ? t("DASHBOARD_STATUS_RUNNING_I18N.string")
                : t("DASHBOARD_STATUS_RUNNING_UPDATED_I18N.string", {
                      time: formatDashboardTime(status.updatedAtMs, locale),
                  });
        case "updated":
            return t("DASHBOARD_STATUS_UPDATED_I18N.string", {
                time: formatDashboardTime(status.updatedAtMs, locale),
            });
        case "stale":
            return t("DASHBOARD_STATUS_STALE_I18N.string", {
                time: formatDashboardTime(status.updatedAtMs, locale),
            });
        case "error":
            return status.updatedAtMs === null
                ? t("DASHBOARD_STATUS_ERROR_NO_TIME_I18N.string")
                : t("DASHBOARD_STATUS_ERROR_I18N.string", {
                      time: formatDashboardTime(status.updatedAtMs, locale),
                  });
    }
}

function chartSummary(
    series: {
        readonly personal: readonly (number | null)[];
        readonly public: readonly (number | null)[];
    },
    coverageStartIndex: number,
    metric: DashboardMetric,
    period: string,
    t: Translate,
    locale: string,
): string {
    const personal = seriesStats(series.personal);
    const publicStats = seriesStats(series.public);
    const format = (value: number) => {
        if (metric === "connected") {
            return new Intl.NumberFormat(locale).format(Math.round(value));
        }
        const bytes = formatDashboardBytes(value, locale);
        return `${bytes.value} ${bytes.unit}`;
    };
    const pick = (stats: ReturnType<typeof seriesStats>) =>
        metric === "data" ? stats.total : stats.peak;
    const summary = t(
        metric === "data"
            ? "DASHBOARD_CHART_SUMMARY_DATA_I18N.string"
            : "DASHBOARD_CHART_SUMMARY_CONNECTED_I18N.string",
        {
            period,
            personal: format(pick(personal)),
            public: format(pick(publicStats)),
        },
    );
    return seriesHasCoverableGaps(series, coverageStartIndex)
        ? `${summary} ${t("DASHBOARD_CHART_SUMMARY_GAPS_I18N.string")}`
        : summary;
}
