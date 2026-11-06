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
import type { TextStyle, ViewStyle } from "react-native";

/**
 * Dashboard geometry shared by the real content and its loading skeleton:
 * both render from these, so a placeholder has the height of what
 * replaces it and nothing shifts on swap. Colours are not here (skin roles).
 */

/** Chart area (Figma: 160 tall); also the skeleton chart block. */
export const DASHBOARD_CHART_HEIGHT = 160;
/** Radius of the boxes that stand in for the chart (empty panel, skeleton). */
export const DASHBOARD_CHART_PANEL_RADIUS = 14;
/** Opacity of the previous chart while the next window loads. */
export const DASHBOARD_PENDING_CHART_OPACITY = 0.6;

export const DASHBOARD_TOTAL_VALUE_TEXT: TextStyle = {
    fontFamily: "JuraBold",
    fontSize: 32,
    lineHeight: 40,
    fontVariant: ["tabular-nums"],
};
export const DASHBOARD_TOTAL_SUFFIX_TEXT: TextStyle = {
    fontFamily: "JuraMedium",
    fontSize: 14,
    lineHeight: 18,
};
export const DASHBOARD_TOTAL_ROW: ViewStyle = {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    columnGap: 6,
};
export const DASHBOARD_STATUS_TEXT: TextStyle = {
    fontFamily: "JuraMedium",
    fontSize: 14,
    lineHeight: 18,
};
export const DASHBOARD_LEGEND_TEXT: TextStyle = {
    fontFamily: "JuraMedium",
    fontSize: 12,
    lineHeight: 16,
};
export const DASHBOARD_LEGEND_ROW: ViewStyle = {
    flexDirection: "row",
    gap: 12,
};

/** YOUR CONDUITS card and row geometry. */
export const DASHBOARD_CONDUITS_CARD: ViewStyle = {
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 0,
};
export const DASHBOARD_CONDUIT_ROW: ViewStyle = {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
};
export const DASHBOARD_CONDUIT_BADGE_SIZE = 40;
export const DASHBOARD_CONDUIT_TEXT_COLUMN: ViewStyle = { flex: 1, gap: 2 };
export const DASHBOARD_CONDUIT_KIND_TEXT: TextStyle = {
    fontFamily: "JuraBold",
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.96,
    textTransform: "uppercase",
};
/**
 * Cloud rows' scope pill(s), on the line where the LOCAL row shows its
 * Personal · Public split; both pills wrap rather than truncate.
 */
export const DASHBOARD_CONDUIT_SCOPE_PILLS: ViewStyle = {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
};
/** 16pt tall: the split line's height, so every row is as tall as LOCAL. */
export const DASHBOARD_CONDUIT_SCOPE_PILL: ViewStyle = {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 6,
};
export const DASHBOARD_CONDUIT_SCOPE_PILL_TEXT: TextStyle = {
    fontFamily: "JuraBold",
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.2,
};
export const DASHBOARD_CONDUIT_ID_TEXT: TextStyle = {
    fontFamily: "JuraMedium",
    fontSize: 14,
    lineHeight: 18,
};
export const DASHBOARD_CONDUIT_SCOPES_TEXT: TextStyle = {
    fontFamily: "JuraMedium",
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
};
/** Lines the LOCAL row's Personal · Public split may wrap to. */
export const DASHBOARD_CONDUIT_SCOPES_LINES = 2;
export const DASHBOARD_CONDUIT_COUNT_ROW: ViewStyle = {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
};
export const DASHBOARD_CONDUIT_COUNT_TEXT: TextStyle = {
    fontFamily: "JuraBold",
    fontSize: 26,
    lineHeight: 32,
    fontVariant: ["tabular-nums"],
};
export const DASHBOARD_CONDUIT_COUNT_SUFFIX_TEXT: TextStyle = {
    fontFamily: "JuraMedium",
    fontSize: 12,
    lineHeight: 16,
};
