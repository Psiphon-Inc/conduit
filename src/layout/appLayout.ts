import { Platform, useWindowDimensions } from "react-native";

import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";

/** Wide viewport classification only; it does not select sidebar navigation. */
export const LAYOUT_WIDE_MIN_WIDTH = 900;
/** Unadopted desktop reference geometry, retained for explicit opt-in experiments only. */
export const LAYOUT_WIDE_CONTENT_MAX_WIDTH = 1096;
/** Unadopted compact reference geometry; the actual shell cap is APP_MAX_CONTENT_WIDTH. */
export const LAYOUT_COMPACT_CONTENT_MAX_WIDTH = 672;

/** Viewport geometry; sidebar remains a reserved opt-in capability, never returned by app policy. */
export interface AppLayoutMode {
    readonly mode: "compact" | "wide";
    readonly navigationPlacement: "bottom" | "sidebar";
    readonly contentMaxWidth: number;
}

/** Accepted app policy: bottom navigation and a 600px column at every width. */
export function resolveLayoutMode(
    width: number,
    _platform: string,
): AppLayoutMode {
    const wide = width >= LAYOUT_WIDE_MIN_WIDTH;
    return {
        mode: wide ? "wide" : "compact",
        navigationPlacement: "bottom",
        contentMaxWidth: APP_MAX_CONTENT_WIDTH,
    };
}

/** Live window layout; legacy APP_MAX_CONTENT_WIDTH consumers remain untouched. */
export function useLayoutMode(): AppLayoutMode {
    return resolveLayoutMode(useWindowDimensions().width, Platform.OS);
}
