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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import * as Haptics from "expo-haptics";
import {
    type Href,
    usePathname,
    useRootNavigationState,
    useRouter,
} from "expo-router";
import React from "react";
import { BackHandler, InteractionManager, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isE2E } from "@/src/common/e2e";
import { useModal } from "@/src/components/ModalStore";
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import {
    type NavigationTab,
    appStackRouteNames,
    isNavigationTabRoot,
    isNavigationVisible,
    navigationTabForPath,
    planTabSwitch,
} from "@/src/components/nav/navigationPolicy";
import { useRyveAction } from "@/src/components/nav/useRyveAction";
import { usePublishNavigationClearance } from "@/src/layout/NavigationClearance";
import { useNavigationMemory } from "@/src/layout/NavigationScroll";

const tabRoutes: Record<NavigationTab, Href> = {
    home: "/(app)",
    dashboard: "/(app)/hosted-dashboard",
    settings: "/(app)/settings",
};

/** Single floating shell on all platforms; modal hiding preserves the source for focus restoration. */
export function AppBottomNav() {
    const path = usePathname();
    const router = useRouter();
    const { isOpen } = useModal();
    const insets = useSafeAreaInsets();
    const publish = usePublishNavigationClearance();
    const memory = useNavigationMemory();
    const { onOpenRyve } = useRyveAction();
    const rootState = useRootNavigationState();
    const stack = appStackRouteNames(rootState);
    const visible = isNavigationVisible(path);
    const [height, setHeight] = React.useState(56);
    React.useEffect(() => {
        let cancelled = false;
        let warmed = false;
        const warm = () => {
            if (cancelled || warmed) return;
            warmed = true;
            void Promise.allSettled([
                import("@/src/app/(app)/hosted-dashboard"),
                import("@/src/app/(app)/settings"),
            ]);
        };
        const task = InteractionManager.runAfterInteractions(warm);
        const timer = setTimeout(warm, 1200);
        return () => {
            cancelled = true;
            task.cancel();
            clearTimeout(timer);
        };
    }, []);
    React.useEffect(() => {
        publish(insets.bottom + 16 + (visible ? height + 8 : 0));
        return () => publish(0);
    }, [height, insets.bottom, publish, visible]);
    const switchTab = React.useCallback(
        (tab: NavigationTab) => {
            for (const step of planTabSwitch(stack, tab)) {
                if (step.type === "dismissAll") router.dismissAll();
                else if (step.type === "dismissTo")
                    router.dismissTo(tabRoutes[step.tab]);
                else if (step.type === "replace")
                    router.replace(tabRoutes[step.tab]);
                else router.push(tabRoutes[step.tab]);
            }
        },
        [router, stack],
    );
    // Android Back on a tab root: Dashboard/Settings → Home (clearing what
    // lies beneath, e.g. a hosted-setup that pushed Settings); Home → exit,
    // even when stale entries remain beneath it. Open modals keep Back
    // (ModalHost); sub-pages keep the normal pop.
    React.useEffect(() => {
        if (!visible || isOpen || !isNavigationTabRoot(path)) return;
        const tab = navigationTabForPath(path);
        const subscription = BackHandler.addEventListener(
            "hardwareBackPress",
            () => {
                if (tab !== "home") {
                    switchTab("home");
                    return true;
                }
                if (stack != null && stack.length > 1) {
                    BackHandler.exitApp();
                    return true;
                }
                return false;
            },
        );
        return () => subscription.remove();
    }, [isOpen, path, stack, switchTab, visible]);
    if (!visible) return null;
    const activeTab = navigationTabForPath(path);
    return (
        <View
            testID="app-bottom-nav"
            pointerEvents={isOpen ? "none" : "box-none"}
            accessibilityElementsHidden={isOpen}
            importantForAccessibility={isOpen ? "no-hide-descendants" : "auto"}
            style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: insets.bottom + 8,
                opacity: isOpen ? 0 : 1,
            }}
        >
            <FloatingBottomNav
                activeTab={activeTab}
                onOpenRyve={onOpenRyve}
                onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
                onSelectTab={(tab) => {
                    if (tab === activeTab) {
                        // Familiar tab bars: on a sub-page pop back to the
                        // tab's root; at the root scroll to top.
                        if (isNavigationTabRoot(path))
                            memory?.scrollToTop.get(path)?.();
                        else router.dismissTo(tabRoutes[tab]);
                        return;
                    }
                    if (!isE2E())
                        void Haptics.impactAsync(
                            Haptics.ImpactFeedbackStyle.Light,
                        );
                    // Clear the history beneath: [Home] or [Home, tab root].
                    switchTab(tab);
                }}
            />
        </View>
    );
}
