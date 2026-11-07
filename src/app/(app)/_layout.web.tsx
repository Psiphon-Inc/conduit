import { Stack, usePathname } from "expo-router";
import React from "react";
import { View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { AppBottomNav } from "@/src/components/AppBottomNav";
import { ConduitActionsProvider } from "@/src/components/ConduitActionsContext";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { WebAddToHomeScreenPromptController } from "@/src/components/WebAddToHomeScreenPrompt.web";
import {
    GuidedFlowPresenceProvider,
    HighlightTargetProvider,
} from "@/src/components/guidedFlow";
import { BlurGlassScope } from "@/src/components/ui/BlurGlass";
import { HostedPromotionProvider } from "@/src/hosted-promotion/HostedPromotion";
import { HostedAuthProvider } from "@/src/hosted/auth/provider";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import { CloudStationReadyToast } from "@/src/hosted/experience/CloudStationReadyToast";
import { HostedExperienceProvider } from "@/src/hosted/experience/context";
import { RevenueCatProvider } from "@/src/hosted/revenuecatContext";
import { InproxyProvider } from "@/src/inproxy/context";
import { NavigationScrollProvider } from "@/src/layout/NavigationScroll";
import { SoundTriggers } from "@/src/sound/SoundTriggers";

export default function AppLayout() {
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    const hostedConfig = React.useMemo(readHostedRuntimeConfig, []);
    const pathname = usePathname();
    const suppressAddToHomeScreenPrompt =
        pathname === "/sso-callback" || pathname === "/(app)/sso-callback";

    return (
        // The hosted auth SDK (Clerk) belongs to the app, not the root:
        // the static desktop sign-in result page never mounts it.
        <HostedAuthProvider>
            <HostedPromotionProvider>
                <ModalProvider>
                    <InproxyProvider>
                        <RevenueCatProvider>
                            <HostedExperienceProvider
                                baseUrl={hostedConfig.baseUrl}
                                revenueCatPublicKeys={
                                    hostedConfig.revenueCatPublicKeys
                                }
                            >
                                <ConduitActionsProvider>
                                    <SoundTriggers />
                                    <CloudStationReadyToast />
                                    <ModalHost />
                                    <WebAddToHomeScreenPromptController
                                        disabled={suppressAddToHomeScreenPrompt}
                                    />
                                    <NavigationScrollProvider>
                                        <HighlightTargetProvider>
                                            <GuidedFlowPresenceProvider>
                                                <View
                                                    style={{
                                                        flex: 1,
                                                        width: "100%",
                                                        height: win.height,
                                                    }}
                                                >
                                                    <BlurGlassScope
                                                        overlay={
                                                            <AppBottomNav />
                                                        }
                                                    >
                                                        <Stack
                                                            screenOptions={{
                                                                headerShown: false,
                                                                animation:
                                                                    "fade",
                                                                contentStyle: {
                                                                    backgroundColor:
                                                                        skin.background,
                                                                },
                                                            }}
                                                        >
                                                            <Stack.Screen name="index" />
                                                            <Stack.Screen name="onboarding" />
                                                            <Stack.Screen name="hosted-setup" />
                                                            <Stack.Screen name="hosted-dashboard" />
                                                            <Stack.Screen name="settings" />
                                                            <Stack.Screen name="account" />
                                                            <Stack.Screen name="sso-callback" />
                                                        </Stack>
                                                    </BlurGlassScope>
                                                </View>
                                            </GuidedFlowPresenceProvider>
                                        </HighlightTargetProvider>
                                    </NavigationScrollProvider>
                                </ConduitActionsProvider>
                            </HostedExperienceProvider>
                        </RevenueCatProvider>
                    </InproxyProvider>
                </ModalProvider>
            </HostedPromotionProvider>
        </HostedAuthProvider>
    );
}
