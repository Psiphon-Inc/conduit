import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppAppearance } from "@/src/appearance/AppAppearance";

/**
 * Home sky (, Figma `1406:20720`/`1406:20719`): one static purple → peach
 * gradient (`skin.home.sky`), identical live and off — the orbs carry the
 * LIVE/OFF change. Static paint keeps the compositor idle behind the orbs.
 */
export function HomeSky() {
    const { skin } = useAppAppearance();
    const insets = useSafeAreaInsets();
    return (
        <View
            testID="home-sky"
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
        >
            <LinearGradient
                colors={skin.home.sky}
                locations={skin.home.skyLocations}
                start={{ x: 0.5, y: 1 }}
                end={{ x: 0.5, y: 0 }}
                style={StyleSheet.absoluteFill}
            />
            <View
                style={{
                    position: "absolute",
                    bottom: 0,
                    width: "100%",
                    height: insets.bottom,
                    backgroundColor: skin.systemBackground,
                }}
            />
        </View>
    );
}
