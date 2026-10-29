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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import { Platform, StyleSheet, type ViewStyle } from "react-native";

function fadeIn(ms: number): ViewStyle {
    return {
        animationKeyframes: [{ "0%": { opacity: 0 }, "100%": { opacity: 1 } }],
        animationDuration: `${ms}ms`,
        animationTimingFunction: "ease-out",
    } as unknown as ViewStyle;
}

/**
 * Web fades as CSS keyframes (react-native-web compiles `animationKeyframes`
 * only in `StyleSheet.create`). An animated inline `opacity` — even settled
 * at 1 — leaves Chrome treating the element as a backdrop root, which turns
 * the callout's backdrop blur off; a finished CSS animation leaves nothing
 * behind. Native fades with Reanimated.
 */
export const WEB_FADE_IN =
    Platform.OS === "web"
        ? StyleSheet.create({ ms150: fadeIn(150), ms200: fadeIn(200) })
        : null;
