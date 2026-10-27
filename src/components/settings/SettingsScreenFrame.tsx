import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Skin screen gradient behind Settings and its sub-pages (same geometry as Account). */
export function SettingsBackdrop() {
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    return (
        <LinearGradient
            style={{
                position: "absolute",
                width: win.width,
                height: win.height,
            }}
            start={{ x: 0, y: 1 }}
            end={{ x: 0, y: 0 }}
            colors={skin.screenGradient}
            locations={[0.08, 0.19, 0.33, 0.78]}
        />
    );
}

/**
 * Settings sub-page route frame: gradient, safe area (bottom left to the
 * navigation clearance), the 600px content clamp and the root ScrollView
 * registered for active-tab scroll-to-top. Content gets 16px margins.
 */
export function SettingsSubpageFrame({
    children,
    testID,
}: {
    readonly children: React.ReactNode;
    readonly testID?: string;
}) {
    const scrollRef = React.useRef<ScrollView>(null);
    const scroll = useNavigationScroll(scrollRef);
    const padding = useNavigationScrollPadding();
    return (
        <View style={{ flex: 1 }}>
            <SettingsBackdrop />
            <SafeAreaView includeBottomInset={false}>
                <ScrollView
                    ref={scrollRef}
                    {...scroll}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{
                        ...padding,
                        flexGrow: 1,
                        width: "100%",
                        maxWidth: APP_MAX_CONTENT_WIDTH,
                        alignSelf: "center",
                    }}
                >
                    <View
                        testID={testID}
                        style={{ gap: 8, paddingHorizontal: 16, paddingTop: 8 }}
                    >
                        {children}
                    </View>
                </ScrollView>
            </SafeAreaView>
        </View>
    );
}
