import { QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { Stack, usePathname } from "expo-router";
import { useEffect } from "react";

import {
    AppAppearanceProvider,
    useAppAppearance,
} from "@/src/appearance/AppAppearance";
import { AppStartupGate } from "@/src/appearance/AppStartupGate";
import { AppearanceChrome } from "@/src/appearance/AppearanceChrome";
import { PERF_ENABLED, PerfRecorderHost } from "@/src/common/perfProbe";
import { ToastProvider } from "@/src/components/ui/Toast";
import i18nService from "@/src/i18n/i18n";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";
import { hydrateSoundPreference } from "@/src/sound";
import { fonts } from "@/src/styles";
import { createAppQueryClient } from "@/src/telemetry/queryClient";

i18nService.initI18n();

const queryClient = createAppQueryClient();

export default function RootLayout() {
    // Keep the router subtree stable; only suppress the app toast host in the isolated lab.
    const isolatedLab = usePathname() === "/orb-lab";
    return (
        <QueryClientProvider client={queryClient}>
            <AppAppearanceProvider>
                <NavigationClearanceProvider>
                    <ToastProvider hostEnabled={!isolatedLab}>
                        <WebRootContent />
                    </ToastProvider>
                </NavigationClearanceProvider>
            </AppAppearanceProvider>
        </QueryClientProvider>
    );
}

function WebRootContent() {
    const { skin } = useAppAppearance();
    const [loaded, fontError] = useFonts({
        JuraMedium: fonts.JuraMedium,
        JuraRegular: fonts.JuraRegular,
        JuraBold: fonts.JuraBold,
        Rajdhani: fonts.Rajdhani,
    });

    useEffect(() => {
        void hydrateSoundPreference();
    }, []);

    return (
        <AppStartupGate assetsReady={loaded || Boolean(fontError)}>
            <AppearanceChrome>
                {PERF_ENABLED ? <PerfRecorderHost /> : null}
                {/* The auth SDK mounts with the app (`(app)/_layout.web`)
                    and the valid desktop sign-in page, never on the static
                    desktop sign-in result page. */}
                <Stack
                    screenOptions={{
                        headerShown: false,
                        animation: "none",
                        contentStyle: { backgroundColor: skin.background },
                    }}
                >
                    <Stack.Screen name="index" />
                    <Stack.Screen name="(app)" />
                    <Stack.Screen name="desktop-sign-in/index" />
                    <Stack.Screen name="desktop-sign-in/done" />
                </Stack>
            </AppearanceChrome>
        </AppStartupGate>
    );
}
