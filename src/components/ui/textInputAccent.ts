import { Platform, type TextInputProps } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { rgbFromHexColor, rgbaFromRgb } from "@/src/common/colorUtils";

/** Android selection highlight: the accent at 30%, so selected text stays legible. */
export const TEXT_INPUT_SELECTION_ALPHA = 0.3;

export type TextInputAccentProps = Pick<
    TextInputProps,
    "selectionColor" | "cursorColor" | "selectionHandleColor"
>;

/**
 * Cursor, selection handles and highlight for a text field in `accent`
 * (an opaque `#RRGGBB` skin colour). Android takes all three separately:
 * cursor and handles opaque, the highlight translucent. iOS (and web's
 * caret) take one `selectionColor` for cursor and handles and derive the
 * highlight themselves, so it stays opaque there.
 */
export function resolveTextInputAccent(
    accent: string,
    os: string = Platform.OS,
): TextInputAccentProps {
    if (os === "android") {
        return {
            cursorColor: accent,
            selectionHandleColor: accent,
            selectionColor: rgbaFromRgb(
                rgbFromHexColor(accent),
                TEXT_INPUT_SELECTION_ALPHA,
            ),
        };
    }
    return { selectionColor: accent };
}

/**
 * Conduit's text-input accent for the active skin: the
 * deep purple `home.outlineBorder` (#4E3677) on Classic Light, the legible
 * `#9DBCCA` on Classic Dark — never Android's default teal. Spread it on
 * every `TextInput`; the native theme's `colorAccent`
 * (`plugins/withConduitAndroidAccent.js`) covers anything missed.
 */
export function useTextInputAccent(): TextInputAccentProps {
    const { skin } = useAppAppearance();
    return resolveTextInputAccent(skin.home.outlineBorder);
}
