import Svg, { Path } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";

/**
 * The × of every modal/panel/card close control, drawn with react-native-svg
 * in the skin's primary text token (`skin.home.text`: dark on Classic Light,
 * light on Classic Dark) unless the caller passes its panel's text colour.
 *
 * Device walkthrough: the × used to be `close.svg` through expo-image's
 * `tintColor`; that asset strokes with `currentColor` (every other tinted
 * icon is a filled path) and showed black on the dark skin on Android. A
 * vector stroke in the token colour cannot lose its tint.
 */
export function CloseGlyph({
    size = 24,
    color,
    strokeWidth = 2,
    testID,
}: {
    readonly size?: number;
    readonly color?: string;
    readonly strokeWidth?: number;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <Svg
            testID={testID}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            aria-hidden
        >
            <Path
                d="M18 6 6 18M6 6l12 12"
                stroke={color ?? skin.home.text}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
            />
        </Svg>
    );
}
