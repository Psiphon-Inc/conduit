/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import React from "react";
import { ScrollView } from "react-native";

import { HostedConduitAccountPage } from "@/src/components/HostedConduitAccountPage";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import {
    DesktopAccountMismatchStep,
    DesktopHandoffInvalidStep,
} from "@/src/components/desktopSignIn/DesktopHandoffSections";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { useHostedAccountIdentity } from "@/src/hosted/auth/accountIdentity";
import { maskAccountEmailForDisplay } from "@/src/hosted/desktop/maskedAccountEmail";
import { useDesktopAccountHandoff } from "@/src/hosted/desktop/useDesktopAccountHandoff";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

export default function AccountScreen() {
    const scrollRef = React.useRef<ScrollView>(null);
    const scroll = useNavigationScroll(scrollRef);
    const padding = useNavigationScrollPadding();
    const router = useRouter();
    const identity = useHostedAccountIdentity();
    // W3: `/account?from=desktop&desktop_account=…` (manage, renew, cancel,
    // delete from Conduit for desktop). Ordinary visits are unchanged.
    const desktopHandoff = useDesktopAccountHandoff();
    const switchAccount = useMutation({
        mutationFn: desktopHandoff.switchAccount,
    });
    const leaveHandoff = () => router.replace("/(app)/account");

    // Handoff pauses use the setup frame, kept clear of the floating nav.
    if (desktopHandoff.status === "invalid") {
        return (
            <CardBlurScope style={{ flex: 1, ...padding }}>
                <ScreenGradient fill="window" />
                <DesktopHandoffInvalidStep onClose={leaveHandoff} />
            </CardBlurScope>
        );
    }
    if (desktopHandoff.status === "mismatch") {
        return (
            <CardBlurScope style={{ flex: 1, ...padding }}>
                <ScreenGradient fill="window" />
                <DesktopAccountMismatchStep
                    maskedEmail={
                        identity?.email
                            ? maskAccountEmailForDisplay(identity.email)
                            : null
                    }
                    pending={switchAccount.isPending}
                    onSwitchAccount={() => switchAccount.mutate()}
                    onCancel={leaveHandoff}
                />
            </CardBlurScope>
        );
    }

    return (
        <CardBlurScope style={{ flex: 1 }}>
            <ScreenGradient fill="window" />
            <SafeAreaView includeBottomInset={false}>
                <ScrollView
                    ref={scrollRef}
                    {...scroll}
                    contentContainerStyle={{
                        ...padding,
                        flexGrow: 1,
                        width: "100%",
                        maxWidth: APP_MAX_CONTENT_WIDTH,
                        alignSelf: "center",
                    }}
                >
                    <HostedConduitAccountPage desktopHandoff={desktopHandoff} />
                </ScrollView>
            </SafeAreaView>
        </CardBlurScope>
    );
}
