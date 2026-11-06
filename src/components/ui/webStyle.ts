import type { TextStyle, ViewStyle } from "react-native";

/**
 * CSS that react-native-web forwards to the DOM but React Native's style
 * types omit, or declare with native-only values (`outlineStyle` has no
 * `"none"`, `cursor` only `auto`/`pointer`).
 */
interface WebOnlyStyle {
    readonly position?: "absolute" | "relative" | "static" | "fixed";
    readonly outlineStyle?: "none" | "solid" | "dotted" | "dashed";
    readonly cursor?: "auto" | "pointer" | "text" | "default";
    readonly backdropFilter?: string;
    readonly WebkitBackdropFilter?: string;
    readonly transitionProperty?: string;
    readonly transitionDuration?: string;
    /** Compiled by react-native-web only inside `StyleSheet.create`. */
    readonly animationKeyframes?: ReadonlyArray<
        Readonly<Record<`${number}%`, ViewStyle>>
    >;
    readonly animationDuration?: string;
    readonly animationTimingFunction?: string;
}

export type WebViewStyle = Omit<ViewStyle, keyof WebOnlyStyle> & WebOnlyStyle;
export type WebTextStyle = Omit<TextStyle, keyof WebOnlyStyle> & WebOnlyStyle;

/** A view style that may use web-only CSS; apply it on web only. */
export function webViewStyle(style: WebViewStyle): ViewStyle {
    // SAFETY: WebOnlyStyle only widens keys react-native-web passes through as
    // CSS; every other key keeps its ViewStyle type.
    return style as ViewStyle;
}

/** A text style that may use web-only CSS; apply it on web only. */
export function webTextStyle(style: WebTextStyle): TextStyle {
    // SAFETY: as webViewStyle — only web pass-through keys are widened.
    return style as TextStyle;
}
