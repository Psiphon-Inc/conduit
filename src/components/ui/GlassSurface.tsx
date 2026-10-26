import { type ReactNode } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";

/** Translucent card using existing panel paint; content owns its accessibility grouping. */
export function GlassSurface({
    children,
    style,
    testID,
}: {
    readonly children: ReactNode;
    readonly style?: StyleProp<ViewStyle>;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID={testID}
            style={[
                {
                    backgroundColor: skin.panelSurface,
                    borderColor: skin.subtleBorder,
                    borderWidth: 0.5,
                    borderRadius: 24,
                    padding: 12,
                },
                style,
            ]}
        >
            {children}
        </View>
    );
}
