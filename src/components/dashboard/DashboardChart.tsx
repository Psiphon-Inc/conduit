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
import { Text, type TextStyle, View } from "react-native";
import { Circle, G, Line, Path, Svg } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { DASHBOARD_CHART_HEIGHT } from "@/src/components/dashboard/dashboardLayout";
import { useMeasuredTextWidths } from "@/src/components/dashboard/useMeasuredTextWidths";
import {
    type DashboardMetric,
    type DashboardSeries,
    type DashboardWindow,
    type LocalCalendar,
    bucketXPositions,
    buildYAxis,
    dayLabelTextCandidates,
    isDashboardLiveWindow,
    planDayLabels,
    seriesStats,
    toLineRuns,
} from "@/src/hosted/dashboard/dashboardChart";

/** Figma chart area: 160 tall, gridlines 140 apart, labels 12pt beneath. */
const CHART_HEIGHT = DASHBOARD_CHART_HEIGHT;
const PLOT_TOP = 8;
const PLOT_HEIGHT = 128;
const X_LABEL_TOP = PLOT_TOP + PLOT_HEIGHT + 6;
const Y_GUTTER_GAP = 8;
const LINE_WIDTH = 2.5;
const DOT_RADIUS = 2;

const LABEL_STYLE: TextStyle = {
    fontFamily: "JuraMedium",
    fontSize: 12,
    lineHeight: 16,
};

/**
 * Dashboard chart: real bucketed Personal/Public series, three
 * gridlines, day labels at local midnight (Live: clock times at even
 * minutes; Data may use KB), gaps break lines, a lone point is a 4pt dot. Screen readers get one summary (`accessibilitySummary`) instead
 * of every label.
 */
export function DashboardChart({
    window,
    metric,
    series,
    nowMs,
    calendar,
    locale,
    accessibilitySummary,
    testID = "dash-chart",
}: {
    readonly window: DashboardWindow;
    readonly metric: DashboardMetric;
    readonly series: DashboardSeries;
    readonly nowMs: number;
    readonly calendar: LocalCalendar;
    readonly locale: string;
    readonly accessibilitySummary: string;
    /** `dash-chart`; the dimmed previous-window chart uses its own ID. */
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const [width, setWidth] = React.useState(0);
    const peak = Math.max(
        seriesStats(series.personal).peak,
        seriesStats(series.public).peak,
    );
    const live = isDashboardLiveWindow(window);
    const yAxis = React.useMemo(
        () => buildYAxis(peak, metric, locale, { allowKilobytes: live }),
        [live, locale, metric, peak],
    );
    const dayTexts = React.useMemo(
        () =>
            dayLabelTextCandidates({
                window,
                buckets: series.buckets,
                nowMs,
                calendar,
                locale,
            }),
        [calendar, locale, nowMs, series.buckets, window],
    );
    const { widths, measurer } = useMeasuredTextWidths(
        [...yAxis.labels, ...dayTexts],
        LABEL_STYLE,
    );
    const gutter = widths
        ? Math.max(...yAxis.labels.map((label) => widths.get(label) ?? 0)) +
          Y_GUTTER_GAP
        : 0;
    const plotWidth = Math.max(0, width - gutter);
    const dayLabels = React.useMemo(
        () =>
            widths && plotWidth > 0
                ? planDayLabels({
                      window,
                      buckets: series.buckets,
                      nowMs,
                      calendar,
                      locale,
                      plotWidth,
                      measure: (text) => widths.get(text) ?? text.length * 8,
                  })
                : [],
        [calendar, locale, nowMs, plotWidth, series.buckets, widths, window],
    );
    const x = bucketXPositions(series.buckets, plotWidth);
    const yOf = (value: number) =>
        PLOT_HEIGHT - (Math.min(value, yAxis.top) / yAxis.top) * PLOT_HEIGHT;

    const lines = (
        [
            ["public", series.public, skin.chart.public],
            ["personal", series.personal, skin.chart.personal],
        ] as const
    ).flatMap(([name, values, color]) =>
        toLineRuns(values).map((run) => {
            if (run.values.length === 1) {
                return (
                    <Circle
                        key={`${name}-${run.startIndex}`}
                        testID={`dash-chart-dot-${name}`}
                        cx={x[run.startIndex]}
                        cy={yOf(run.values[0])}
                        r={DOT_RADIUS}
                        fill={color}
                    />
                );
            }
            const d = run.values
                .map(
                    (value, offset) =>
                        `${offset === 0 ? "M" : "L"}${x[run.startIndex + offset].toFixed(2)},${yOf(value).toFixed(2)}`,
                )
                .join(" ");
            return (
                <Path
                    key={`${name}-${run.startIndex}`}
                    testID={`dash-chart-line-${name}`}
                    d={d}
                    stroke={color}
                    strokeWidth={LINE_WIDTH}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    fill="none"
                />
            );
        }),
    );

    return (
        <View
            testID={testID}
            accessible
            accessibilityRole="image"
            accessibilityLabel={accessibilitySummary}
            onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            style={{ height: CHART_HEIGHT, width: "100%" }}
        >
            {measurer}
            {widths && plotWidth > 0 ? (
                <View
                    importantForAccessibility="no-hide-descendants"
                    accessibilityElementsHidden
                    style={{ flex: 1 }}
                >
                    {yAxis.labels.map((label, index) => (
                        <Text
                            key={`y-${index}`}
                            testID="dash-chart-ylabel"
                            numberOfLines={1}
                            style={[
                                LABEL_STYLE,
                                {
                                    position: "absolute",
                                    left: 0,
                                    top:
                                        PLOT_TOP +
                                        yOf(yAxis.ticks[index]) -
                                        LABEL_STYLE.lineHeight! / 2,
                                    color: skin.chart.axisText,
                                },
                            ]}
                        >
                            {label}
                        </Text>
                    ))}
                    <Svg
                        width={plotWidth}
                        height={PLOT_HEIGHT + 2 * LINE_WIDTH}
                        style={{
                            position: "absolute",
                            left: gutter,
                            top: PLOT_TOP - LINE_WIDTH,
                            overflow: "visible",
                        }}
                    >
                        {yAxis.ticks.map((tick, index) => (
                            <Line
                                key={`grid-${index}`}
                                x1={0}
                                x2={plotWidth}
                                y1={yOf(tick) + LINE_WIDTH}
                                y2={yOf(tick) + LINE_WIDTH}
                                stroke={skin.chart.gridline}
                                strokeWidth={1}
                            />
                        ))}
                        <G transform={`translate(0 ${LINE_WIDTH})`}>{lines}</G>
                    </Svg>
                    {dayLabels.map((label) => (
                        <Text
                            key={label.timeMs}
                            testID="dash-chart-xlabel"
                            numberOfLines={1}
                            style={[
                                LABEL_STYLE,
                                {
                                    position: "absolute",
                                    top: X_LABEL_TOP,
                                    left: gutter + label.left,
                                    width: label.width,
                                    color: skin.chart.axisText,
                                },
                            ]}
                        >
                            {label.text}
                        </Text>
                    ))}
                </View>
            ) : null}
        </View>
    );
}
