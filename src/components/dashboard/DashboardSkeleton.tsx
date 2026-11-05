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
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    DashboardConduitRowLayout,
    DashboardConduitScopePills,
    DashboardConduitsCard,
    DashboardLegendItem,
    DashboardSectionHeading,
} from "@/src/components/dashboard/DashboardParts";
import {
    DASHBOARD_CHART_HEIGHT,
    DASHBOARD_CHART_PANEL_RADIUS,
    DASHBOARD_CONDUIT_BADGE_SIZE,
    DASHBOARD_CONDUIT_COUNT_ROW,
    DASHBOARD_CONDUIT_COUNT_SUFFIX_TEXT,
    DASHBOARD_CONDUIT_COUNT_TEXT,
    DASHBOARD_CONDUIT_ID_TEXT,
    DASHBOARD_CONDUIT_KIND_TEXT,
    DASHBOARD_CONDUIT_SCOPES_LINES,
    DASHBOARD_CONDUIT_SCOPES_TEXT,
    DASHBOARD_LEGEND_ROW,
    DASHBOARD_LEGEND_TEXT,
    DASHBOARD_STATUS_TEXT,
    DASHBOARD_TOTAL_ROW,
    DASHBOARD_TOTAL_SUFFIX_TEXT,
    DASHBOARD_TOTAL_VALUE_TEXT,
} from "@/src/components/dashboard/dashboardLayout";
import {
    SKELETON_HIDDEN_PROPS,
    Skeleton,
    SkeletonGhost,
} from "@/src/components/ui/Skeleton";
import type { DashboardStation } from "@/src/hosted/dashboard/dashboardViewState";

/*
 * Dashboard loading skeleton. Each piece stands in for one part of
 * the real page at its real geometry: text placeholders ghost a
 * representative string in the real text style (`SkeletonGhost`), so line
 * heights and wrapping match; the chart block is the chart's height. Only
 * the chart block is accessible (“Loading dashboard”, announced once); every
 * other placeholder is hidden from assistive technology and unfocusable.
 * Country / “Who you're helping” / “Share your impact” have no placeholders:
 * those sections are gated (hidden country/impact sections), and a placeholder would imply data.
 */

/** Data-card total: “0.0 MB · {period}” ghosted at the total's 40pt line. */
export function DashboardTotalSkeleton({
    period,
}: {
    readonly period: string;
}) {
    const { t } = useTranslation();
    return (
        <SkeletonGhost
            testID="dash-skeleton-total"
            lineHeight={DASHBOARD_TOTAL_VALUE_TEXT.lineHeight!}
            barHeight={28}
        >
            <View style={DASHBOARD_TOTAL_ROW}>
                <Text style={DASHBOARD_TOTAL_VALUE_TEXT}>0.0</Text>
                <Text style={DASHBOARD_TOTAL_SUFFIX_TEXT}>
                    {t("DASHBOARD_TOTAL_SUFFIX_I18N.string", {
                        unit: "MB",
                        period,
                    })}
                </Text>
            </View>
        </SkeletonGhost>
    );
}

/** The “Updated …” status line. */
export function DashboardStatusSkeleton({ time }: { readonly time: string }) {
    const { t } = useTranslation();
    return (
        <SkeletonGhost
            testID="dash-skeleton-status"
            lineHeight={DASHBOARD_STATUS_TEXT.lineHeight!}
        >
            <Text style={DASHBOARD_STATUS_TEXT}>
                {t("DASHBOARD_STATUS_UPDATED_I18N.string", { time })}
            </Text>
        </SkeletonGhost>
    );
}

/** Two short legend lines (Personal, Public) at the legend items' size. */
export function DashboardLegendSkeleton() {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    return (
        <View
            {...SKELETON_HIDDEN_PROPS}
            testID="dash-skeleton-legend"
            style={DASHBOARD_LEGEND_ROW}
        >
            {(
                [
                    [
                        "DASHBOARD_LEGEND_PERSONAL_I18N.string",
                        skin.chart.personal,
                    ],
                    ["DASHBOARD_LEGEND_PUBLIC_I18N.string", skin.chart.public],
                ] as const
            ).map(([key, color]) => (
                <SkeletonGhost
                    key={key}
                    testID="dash-skeleton-legend-item"
                    lineHeight={DASHBOARD_LEGEND_TEXT.lineHeight!}
                >
                    <DashboardLegendItem label={t(key)} color={color} />
                </SkeletonGhost>
            ))}
        </View>
    );
}

/**
 * The chart block, and the skeleton's one accessible element: “Loading
 * dashboard” (a busy progress indicator), announced once.
 */
export function DashboardChartSkeleton() {
    const { t } = useTranslation();
    const label = t("DASHBOARD_LOADING_DASHBOARD_I18N.string");
    return (
        <View
            testID="dash-skeleton"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={label}
            accessibilityState={{ busy: true }}
            aria-busy
            style={{ height: DASHBOARD_CHART_HEIGHT }}
        >
            <Skeleton
                testID="dash-skeleton-chart"
                shape="block"
                height={DASHBOARD_CHART_HEIGHT}
                radius={DASHBOARD_CHART_PANEL_RADIUS}
            />
        </View>
    );
}

/**
 * YOUR CONDUITS placeholder: the real heading and card with one row per
 * `rows` entry (LOCAL, then CLOUD — the real rows' order) in the real row
 * layout (badge circle; kind, ID and — LOCAL only — the Personal · Public
 * line; count), so each row is as tall as the real one. With `announce`
 * (the Data card is not a skeleton) the card is one accessible “Loading
 * activity…” element; otherwise the Data card's “Loading dashboard” is the
 * only announcement.
 */
export function DashboardYourConduitsSkeleton({
    rows,
    announce,
}: {
    readonly rows: readonly DashboardStation[];
    readonly announce: boolean;
}) {
    const { t } = useTranslation();
    return (
        <View style={{ gap: 8 }} testID="dash-your-conduits-skeleton">
            <DashboardSectionHeading>
                {t("DASHBOARD_YOUR_CONDUITS_I18N.string")}
            </DashboardSectionHeading>
            <View
                testID="dash-your-conduits-skeleton-card"
                {...(announce
                    ? {
                          accessible: true,
                          accessibilityRole: "progressbar" as const,
                          accessibilityLabel: t(
                              "DASHBOARD_LOADING_I18N.string",
                          ),
                          accessibilityState: { busy: true },
                          "aria-busy": true,
                      }
                    : {})}
            >
                <DashboardConduitsCard>
                    {rows.map((station, index) => {
                        const local = station === "this-device";
                        const kind = t(
                            local
                                ? "DASHBOARD_CONDUIT_LOCAL_I18N.string"
                                : "DASHBOARD_CONDUIT_CLOUD_I18N.string",
                        );
                        return (
                            <DashboardConduitRowLayout
                                key={index}
                                testID={`dash-skeleton-conduit-${index + 1}`}
                                hidden
                                badge={
                                    <Skeleton
                                        shape="circle"
                                        height={DASHBOARD_CONDUIT_BADGE_SIZE}
                                    />
                                }
                                kind={
                                    <SkeletonGhost
                                        lineHeight={
                                            DASHBOARD_CONDUIT_KIND_TEXT.lineHeight!
                                        }
                                        barHeight={10}
                                    >
                                        <Text
                                            numberOfLines={1}
                                            style={DASHBOARD_CONDUIT_KIND_TEXT}
                                        >
                                            {kind}
                                        </Text>
                                    </SkeletonGhost>
                                }
                                id={
                                    <SkeletonGhost
                                        lineHeight={
                                            DASHBOARD_CONDUIT_ID_TEXT.lineHeight!
                                        }
                                    >
                                        <Text
                                            numberOfLines={1}
                                            style={DASHBOARD_CONDUIT_ID_TEXT}
                                        >
                                            {t(
                                                "DASHBOARD_CONDUIT_ID_I18N.string",
                                                {
                                                    id: "0000",
                                                },
                                            )}
                                        </Text>
                                    </SkeletonGhost>
                                }
                                scopes={
                                    local ? (
                                        <SkeletonGhost
                                            lineHeight={
                                                DASHBOARD_CONDUIT_SCOPES_TEXT.lineHeight!
                                            }
                                            barHeight={10}
                                        >
                                            <Text
                                                numberOfLines={
                                                    DASHBOARD_CONDUIT_SCOPES_LINES
                                                }
                                                style={
                                                    DASHBOARD_CONDUIT_SCOPES_TEXT
                                                }
                                            >
                                                {t(
                                                    "DASHBOARD_CONDUIT_SCOPES_I18N.string",
                                                    {
                                                        personal: "00",
                                                        public: "00",
                                                    },
                                                )}
                                            </Text>
                                        </SkeletonGhost>
                                    ) : (
                                        // Cloud: the scope pill's line.
                                        <SkeletonGhost
                                            lineHeight={
                                                DASHBOARD_CONDUIT_SCOPES_TEXT.lineHeight!
                                            }
                                            barHeight={10}
                                        >
                                            <DashboardConduitScopePills
                                                labels={[
                                                    t(
                                                        "SCOPE_PERSONAL_I18N.string",
                                                    ),
                                                ]}
                                            />
                                        </SkeletonGhost>
                                    )
                                }
                                trailing={
                                    <SkeletonGhost
                                        lineHeight={
                                            DASHBOARD_CONDUIT_COUNT_TEXT.lineHeight!
                                        }
                                        barHeight={24}
                                        style={{ alignSelf: "center" }}
                                    >
                                        <View
                                            style={DASHBOARD_CONDUIT_COUNT_ROW}
                                        >
                                            <Text
                                                style={
                                                    DASHBOARD_CONDUIT_COUNT_TEXT
                                                }
                                            >
                                                00
                                            </Text>
                                            <Text
                                                style={
                                                    DASHBOARD_CONDUIT_COUNT_SUFFIX_TEXT
                                                }
                                            >
                                                {t(
                                                    "DASHBOARD_CONNECTED_SUFFIX_I18N.string",
                                                )}
                                            </Text>
                                        </View>
                                    </SkeletonGhost>
                                }
                            />
                        );
                    })}
                </DashboardConduitsCard>
            </View>
        </View>
    );
}
