import { Platform, useWindowDimensions } from "react-native";

/** Provisional wide breakpoint (px); Figma sidebar guidance says ≥900, pending checks. */
export const LAYOUT_WIDE_MIN_WIDTH = 900;
/** Figma 1440 desktop: 248 sidebar + 2×48 gutters + 1096 content pixels. */
export const LAYOUT_WIDE_CONTENT_MAX_WIDTH = 1096;
/** Figma 720 small window: 24px side gutters leave a 672px compact column. */
export const LAYOUT_COMPACT_CONTENT_MAX_WIDTH = 672;

/** Viewport geometry and navigation capability; native placement is always bottom. */
export interface AppLayoutMode {
    readonly mode: "compact" | "wide";
    readonly navigationPlacement: "bottom" | "sidebar";
    readonly contentMaxWidth: number;
}

/** Resolves widths in logical pixels; this does not mount or reposition navigation. */
export function resolveLayoutMode(
    width: number,
    platform: string,
): AppLayoutMode {
    const wide = width >= LAYOUT_WIDE_MIN_WIDTH;
    return {
        mode: wide ? "wide" : "compact",
        navigationPlacement: wide && platform === "web" ? "sidebar" : "bottom",
        contentMaxWidth: wide
            ? LAYOUT_WIDE_CONTENT_MAX_WIDTH
            : LAYOUT_COMPACT_CONTENT_MAX_WIDTH,
    };
}

/** Live window layout; legacy APP_MAX_CONTENT_WIDTH consumers remain untouched. */
export function useLayoutMode(): AppLayoutMode {
    return resolveLayoutMode(useWindowDimensions().width, Platform.OS);
}
