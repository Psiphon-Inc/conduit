import React from "react";
import { ScrollView, View } from "react-native";

import { SafeAreaView } from "@/src/components/SafeAreaView";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Skin screen gradient behind Settings and its sub-pages (same geometry as Account). */
export function SettingsBackdrop() {
    return <ScreenGradient fill="window" />;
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
        <CardBlurScope style={{ flex: 1 }}>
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
        </CardBlurScope>
    );
}
