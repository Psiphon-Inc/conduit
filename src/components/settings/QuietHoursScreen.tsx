import { Redirect, useLocalSearchParams } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import React from "react";
import { Platform, View } from "react-native";
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";

import { SafeAreaView } from "@/src/components/SafeAreaView";
import {
    QuietHoursEditor,
    type QuietHoursOrigin,
} from "@/src/components/settings/QuietHoursEditor";
import { SettingsBackdrop } from "@/src/components/settings/SettingsScreenFrame";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/**
 * Native `/(app)/quiet-hours` (Android): the Settings sub-page frame with a
 * gesture-handler ScrollView, so the editor's time handles and sliders can
 * block scrolling while dragging. iOS has no local station settings, so it
 * returns to Settings.
 */
export function QuietHoursScreen() {
    const { from } = useLocalSearchParams<{ from?: string }>();
    const focused = useIsFocused();
    const scrollRef = React.useRef<ScrollView>(null);
    const scroll = useNavigationScroll(scrollRef);
    const padding = useNavigationScrollPadding();
    if (Platform.OS === "ios") return <Redirect href={SETTINGS_HREF} />;
    const origin: QuietHoursOrigin = from === "home" ? "home" : "settings";
    return (
        <View style={{ flex: 1 }}>
            <SettingsBackdrop />
            <SafeAreaView includeBottomInset={false}>
                <GestureHandlerRootView style={{ flex: 1 }}>
                    <ScrollView
                        ref={scrollRef}
                        {...scroll}
                        contentContainerStyle={{
                            ...padding,
                            flexGrow: 1,
                            width: "100%",
                            maxWidth: APP_MAX_CONTENT_WIDTH,
                            alignSelf: "center",
                            paddingHorizontal: 16,
                            paddingTop: 8,
                        }}
                    >
                        <QuietHoursEditor
                            from={origin}
                            focused={focused}
                            scrollRef={scrollRef}
                        />
                    </ScrollView>
                </GestureHandlerRootView>
            </SafeAreaView>
        </View>
    );
}
