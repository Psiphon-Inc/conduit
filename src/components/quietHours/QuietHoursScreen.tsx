import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import React from "react";
import { Platform } from "react-native";
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";

import { SafeAreaView } from "@/src/components/SafeAreaView";
import { QuietHoursPage } from "@/src/components/quietHours/QuietHoursPage";
import { useQuietHoursLeaveGuard } from "@/src/components/quietHours/quietHoursLeaveGuard";
import type { QuietHoursOrigin } from "@/src/components/quietHours/quietHoursModel";
import { SettingsBackdrop } from "@/src/components/settings/SettingsScreenFrame";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { useReducedMotionPreference } from "@/src/hooks";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Push/pop: slide 300 ms; Reduce Motion: 150 ms fade. */
export const QUIET_HOURS_PUSH_MS = 300;
export const QUIET_HOURS_REDUCED_MOTION_MS = 150;

/**
 * Stack options for this route. `slide_from_right` is a push; Android's back
 * button and back gesture pop it with the matching slide. `animationDuration`
 * is honoured by iOS native-stack; Android's native-stack uses its fixed
 * slide (`config_mediumAnimTime`) and 150 ms `fade`, so the Reduce Motion
 * timing matches exactly and the push is the platform slide.
 */
export function quietHoursScreenOptions(reducedMotion: boolean) {
    return reducedMotion
        ? {
              animation: "fade" as const,
              animationDuration: QUIET_HOURS_REDUCED_MOTION_MS,
          }
        : {
              animation: "slide_from_right" as const,
              animationDuration: QUIET_HOURS_PUSH_MS,
          };
}

/**
 * Native `/(app)/quiet-hours` (Android): the Settings sub-page frame with a
 * gesture-handler ScrollView, so the page's sliders can block scrolling while
 * dragging. iOS has no local station, so it returns to Settings rather than
 * offering a schedule it cannot run. While the page has staged changes,
 * leaving asks “Discard changes?” (`useQuietHoursLeaveGuard`).
 */
export function QuietHoursScreen() {
    const { from } = useLocalSearchParams<{ from?: string }>();
    const focused = useIsFocused();
    const scrollRef = React.useRef<ScrollView>(null);
    const scroll = useNavigationScroll(scrollRef);
    const padding = useNavigationScrollPadding();
    // Reanimated's value is synchronous at launch; the preference hook
    // follows later changes.
    const reducedAtLaunch = useReducedMotion();
    const reducedPreference = useReducedMotionPreference();
    const reducedMotion = reducedAtLaunch || reducedPreference;
    const [staged, setStaged] = React.useState(false);
    useQuietHoursLeaveGuard(staged);
    if (Platform.OS === "ios") return <Redirect href={SETTINGS_HREF} />;
    const origin: QuietHoursOrigin = from === "home" ? "home" : "settings";
    return (
        <CardBlurScope style={{ flex: 1 }}>
            <Stack.Screen options={quietHoursScreenOptions(reducedMotion)} />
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
                        <QuietHoursPage
                            from={origin}
                            focused={focused}
                            scrollRef={scrollRef}
                            onStagedChange={setStaged}
                        />
                    </ScrollView>
                </GestureHandlerRootView>
            </SafeAreaView>
        </CardBlurScope>
    );
}
