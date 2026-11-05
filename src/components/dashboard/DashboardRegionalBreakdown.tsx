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
import {
    ActivityIndicator,
    Modal,
    Platform,
    Pressable,
    Text,
    View,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { formatBytes } from "@/src/common/formatters";
import { DashboardGlassCard } from "@/src/components/dashboard/DashboardParts";
import { DASHBOARD_PENDING_CHART_OPACITY } from "@/src/components/dashboard/dashboardLayout";
import { CloseGlyph } from "@/src/components/ui/CloseGlyph";
import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary";
import { SKELETON_HIDDEN_PROPS } from "@/src/components/ui/Skeleton";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import type { RecentWindow } from "@/src/hosted/contracts";
import {
    RegionalMapGlyph,
    RegionalWorldMap,
    supportsRegionalMapRegion,
} from "@/src/hosted/dashboard/RegionalWorldMap";
import {
    type RegionalImpactRow,
    toRegionLabel,
} from "@/src/hosted/dashboard/regional";
import {
    DASHBOARD_REGIONAL_DETAILS_FALLBACK_MS,
    useInteractionGate,
} from "@/src/hosted/dashboard/useInteractionGate";

/** Countries listed in the regional breakdown modal (largest first). */
export const REGIONAL_BREAKDOWN_MAX_ROWS = 16;

/**
 * Rows the map can place, largest first: two-letter codes the map has no
 * shape or marker for are left out (the map and the list show the same
 * set).
 */
export function drawableRegionalRows(
    rows: readonly RegionalImpactRow[],
): RegionalImpactRow[] {
    return [...rows]
        .sort((left, right) => right.bytesTransferred - left.bytesTransferred)
        .filter((row) => {
            const region = row.region.trim();
            return region.length !== 2 || supportsRegionalMapRegion(region);
        });
}

/**
 * “Who are you helping?”: the world map shaded by data shared per country
 * (log scale), in a Dashboard glass card. Tapping the map opens
 * `RegionalBreakdownModal`. The caller renders it only with at least one
 * row and only once the heavy content gate has opened (the map is a large
 * SVG).
 */
export function RegionalBreakdownPanel({
    rows,
    window,
    pending = false,
}: {
    readonly rows: readonly RegionalImpactRow[];
    /** The window `rows` cover. */
    readonly window: RecentWindow;
    /**
     * `rows` are the previous window's while the selected one loads: the
     * card stays in place dimmed, cannot be opened, and reads as loading.
     */
    readonly pending?: boolean;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const [detailsVisible, setDetailsVisible] = React.useState(false);
    const detailsContentReady = useInteractionGate(
        detailsVisible,
        DASHBOARD_REGIONAL_DETAILS_FALLBACK_MS,
    );
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const visibleRows = React.useMemo(() => drawableRegionalRows(rows), [rows]);
    const close = React.useCallback(() => setDetailsVisible(false), []);
    const mapRef = React.useRef<View>(null);
    // Web: focus returns to the map once the breakdown closes.
    const restoreFocus = React.useCallback(() => mapRef.current?.focus?.(), []);

    return (
        <DashboardGlassCard testID="dash-regional">
            <View
                testID={pending ? "dash-regional-pending" : undefined}
                {...(pending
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
                style={{
                    opacity: pending ? DASHBOARD_PENDING_CHART_OPACITY : 1,
                }}
            >
                <View
                    {...(pending ? SKELETON_HIDDEN_PROPS : {})}
                    style={{ gap: 10 }}
                >
                    <Text
                        accessibilityRole="header"
                        style={{
                            fontFamily: "JuraRegular",
                            fontSize: 24,
                            textAlign: "center",
                            color: skin.home.text,
                        }}
                    >
                        {t("WHO_ARE_YOU_HELPING_I18N.string")}
                    </Text>
                    <Pressable
                        {...interaction}
                        ref={mapRef}
                        testID="dash-regional-map"
                        accessibilityRole="button"
                        accessibilityLabel={t(
                            "OPEN_REGIONAL_BREAKDOWN_I18N.string",
                        )}
                        disabled={pending}
                        onPress={() => setDetailsVisible(true)}
                        style={[
                            {
                                gap: 8,
                                borderRadius: 18,
                                opacity: hovered ? 0.9 : 1,
                            },
                            focusStyle,
                        ]}
                    >
                        <RegionalWorldMap rows={visibleRows} />
                        <Text
                            style={{
                                fontFamily: "JuraRegular",
                                fontSize: 12,
                                textAlign: "center",
                                color: skin.home.text,
                            }}
                        >
                            {t("TAP_MAP_FOR_COUNTRY_DETAILS_I18N.string")}
                        </Text>
                    </Pressable>
                </View>
            </View>
            {/* Web: unmounted while closed, so a portal kept by a cancelled
            closing animation can never intercept later clicks. */}
            {Platform.OS !== "web" || detailsVisible ? (
                <Modal
                    animationType="fade"
                    navigationBarTranslucent={Platform.OS === "android"}
                    onRequestClose={close}
                    presentationStyle="overFullScreen"
                    statusBarTranslucent={Platform.OS === "android"}
                    transparent={true}
                    visible={detailsVisible}
                >
                    {/* Web: focus moves in and is trapped; Escape closes. */}
                    <ModalFocusBoundary
                        active={detailsVisible}
                        initialFocusTestID="dash-regional-close"
                        restoreFocus={restoreFocus}
                        onRequestClose={close}
                    >
                        <RegionalBreakdownModal
                            isLoading={!detailsContentReady}
                            onClose={close}
                            rows={visibleRows}
                            window={window}
                        />
                    </ModalFocusBoundary>
                </Modal>
            ) : null}
        </DashboardGlassCard>
    );
}

/**
 * The regional breakdown: the top `REGIONAL_BREAKDOWN_MAX_ROWS` countries
 * by data shared in two columns (shape, name, amount). A spinner shows
 * until the list is released (after the fade-in). Closes from the ×, a tap
 * on the backdrop, or Back / Escape.
 */
export function RegionalBreakdownModal({
    isLoading,
    onClose,
    rows,
    window,
}: {
    readonly isLoading: boolean;
    readonly onClose: () => void;
    readonly rows: readonly RegionalImpactRow[];
    readonly window: RecentWindow;
}) {
    const { skin } = useAppAppearance();
    const { i18n, t } = useTranslation();
    const closeInteraction = useControlInteraction(skin.accent);
    const { hovered: closeHovered, focusStyle: closeFocusStyle } =
        closeInteraction;
    const visibleRows = React.useMemo(
        () =>
            [...rows]
                .sort(
                    (left, right) =>
                        right.bytesTransferred - left.bytesTransferred,
                )
                .slice(0, REGIONAL_BREAKDOWN_MAX_ROWS),
        [rows],
    );
    const maxBytesTransferred = visibleRows.reduce(
        (currentMax, row) => Math.max(currentMax, row.bytesTransferred),
        0,
    );
    const minPositiveBytesTransferred = visibleRows.reduce(
        (currentMin, row) =>
            row.bytesTransferred > 0
                ? Math.min(currentMin, row.bytesTransferred)
                : currentMin,
        Number.POSITIVE_INFINITY,
    );
    const boundedMinPositiveBytesTransferred = Number.isFinite(
        minPositiveBytesTransferred,
    )
        ? minPositiveBytesTransferred
        : 0;
    const textColor = { color: skin.home.text };

    return (
        <Pressable
            testID="dash-regional-backdrop"
            accessible={false}
            focusable={false}
            onPress={onClose}
            style={{
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                paddingHorizontal: 20,
                backgroundColor: "rgba(0, 0, 0, 0.16)",
            }}
        >
            <Pressable
                testID="dash-regional-modal"
                accessible={false}
                focusable={false}
                accessibilityViewIsModal
                onPress={(event) => {
                    event.stopPropagation();
                }}
                style={{
                    width: "100%",
                    maxWidth: 560,
                    maxHeight: "80%",
                    backgroundColor: skin.background,
                    borderRadius: 18,
                    overflow: "hidden",
                }}
            >
                <View style={{ padding: 16, gap: 14 }}>
                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                        }}
                    >
                        <View style={{ flex: 1, gap: 4 }}>
                            <Text
                                accessibilityRole="header"
                                style={[
                                    {
                                        fontFamily: "JuraRegular",
                                        fontSize: 24,
                                    },
                                    textColor,
                                ]}
                            >
                                {t("WHO_ARE_YOU_HELPING_I18N.string")}
                            </Text>
                            <Text
                                style={[
                                    {
                                        fontFamily: "JuraRegular",
                                        fontSize: 12,
                                    },
                                    textColor,
                                ]}
                            >
                                {t("REGIONAL_ACTIVITY_BY_BYTES_I18N.string", {
                                    metric: t(
                                        "BYTES_TRANSFERRED_LABEL_I18N.string",
                                    ),
                                    window,
                                })}
                            </Text>
                        </View>
                        <Pressable
                            onHoverIn={closeInteraction.onHoverIn}
                            onHoverOut={closeInteraction.onHoverOut}
                            onFocus={closeInteraction.onFocus}
                            onBlur={closeInteraction.onBlur}
                            testID="dash-regional-close"
                            accessibilityRole="button"
                            accessibilityLabel={t(
                                "CLOSE_CONDUIT_DETAILS_ACCESSIBILITY_I18N.string",
                            )}
                            onPress={onClose}
                            style={[
                                {
                                    width: 44,
                                    height: 44,
                                    borderRadius: 22,
                                    alignItems: "center",
                                    justifyContent: "center",
                                    backgroundColor: closeHovered
                                        ? skin.segmentedControl.hoverSurface
                                        : "transparent",
                                },
                                closeFocusStyle,
                            ]}
                        >
                            <CloseGlyph size={22} />
                        </Pressable>
                    </View>
                    {isLoading ? (
                        <View
                            testID="dash-regional-loading"
                            style={{
                                minHeight: 220,
                                alignItems: "center",
                                justifyContent: "center",
                            }}
                        >
                            <ActivityIndicator
                                size="small"
                                color={skin.mutedText}
                            />
                        </View>
                    ) : (
                        <View
                            testID="dash-regional-list"
                            style={{
                                flexDirection: "row",
                                flexWrap: "wrap",
                                gap: 10,
                            }}
                        >
                            {visibleRows.map((row) => {
                                const value = row.bytesTransferred;
                                return (
                                    <View
                                        key={`bytes-${row.region}`}
                                        testID={`dash-regional-row-${row.region}`}
                                        style={{
                                            width: "48%",
                                            flexDirection: "row",
                                            alignItems: "center",
                                            gap: 12,
                                            paddingVertical: 2,
                                        }}
                                    >
                                        <RegionalMapGlyph
                                            bytesTransferred={value}
                                            minPositiveBytesTransferred={
                                                boundedMinPositiveBytesTransferred
                                            }
                                            maxBytesTransferred={
                                                maxBytesTransferred
                                            }
                                            region={row.region}
                                        />
                                        <View style={{ flex: 1, gap: 2 }}>
                                            <Text
                                                numberOfLines={1}
                                                style={[
                                                    {
                                                        fontFamily: "JuraBold",
                                                        fontSize: 16,
                                                    },
                                                    textColor,
                                                ]}
                                            >
                                                {toRegionLabel(
                                                    row.region,
                                                    i18n.language,
                                                )}
                                            </Text>
                                            <Text
                                                numberOfLines={1}
                                                style={[
                                                    {
                                                        fontFamily:
                                                            "JuraRegular",
                                                        fontSize: 13,
                                                    },
                                                    textColor,
                                                ]}
                                            >
                                                {formatBytes(value, {
                                                    precision: "fixed",
                                                    maxUnit: "GB",
                                                })}
                                            </Text>
                                        </View>
                                    </View>
                                );
                            })}
                        </View>
                    )}
                </View>
            </Pressable>
        </Pressable>
    );
}
