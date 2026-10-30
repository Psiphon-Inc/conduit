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

import { useModal } from "@/src/components/ModalStore";
import { useGuidedFlowPresence } from "@/src/components/guidedFlow";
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
import { holdNavigationLeave } from "@/src/components/quietHours/navigationLeaveGuard";
import { usePublishNavigationClearance } from "@/src/layout/NavigationClearance";
import { useNavigationMemory } from "@/src/layout/NavigationScroll";

const tabRoutes: Record<NavigationTab, Href> = {
    home: "/(app)",
    dashboard: "/(app)/hosted-dashboard",
    settings: "/(app)/settings",
};

/** Backstop for the in-flight tab switch guard (normally lifted by the route change). */
const TAB_SWITCH_GUARD_MS = 1000;

/**
 * Single floating shell on all platforms. While a modal is open the nav
 * stays rendered beneath it (, user 2026-10-30: “become inactive as part
 * of the greyed out background instead of disappearing”). Every modal goes
 * through `ModalHost`, which draws above the app shell (Android overlay
 * zIndex/elevation 1000; RN `Modal` on iOS/web), and each modal paints its
 * own full-screen scrim, so the nav is dimmed with the rest of the screen.
 * It is inert meanwhile: no touches, hidden from assistive technology, Back
 * belongs to the modal (`ModalHost`), and its clearance never changes, so
 * nothing jumps when a modal opens or closes.
 */
export function AppBottomNav() {
    const path = usePathname();
    const router = useRouter();
    const { isOpen } = useModal();
    const insets = useSafeAreaInsets();
    const publish = usePublishNavigationClearance();
    const memory = useNavigationMemory();
    const { onOpenRyve } = useRyveAction();
    const rootState = useRootNavigationState();
    // Stable identity while the (app) stack is unchanged, so the tab switch
    // and the Back listener don't resubscribe on every render.
    const stackKey = appStackRouteNames(rootState)?.join("\n") ?? null;
    const stack = React.useMemo(
        () => (stackKey == null ? null : stackKey.split("\n")),
        [stackKey],
    );
    const visible = isNavigationVisible(path);
    // While the Home tour shows, Android Back belongs to the tour (Skip).
    const { flowActive: guidedFlowActive } = useGuidedFlowPresence();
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
    // One tab switch at a time: a second tap (or Back) in the same tick
    // would plan from the stale stack and stack a duplicate tab root. The
    // guard lifts when the stack or path changes, or after a short backstop
    // if the switch changed nothing.
    const switching = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    React.useEffect(() => {
        if (switching.current) clearTimeout(switching.current);
        switching.current = null;
    }, [stackKey, path]);
    React.useEffect(
        () => () => {
            if (switching.current) clearTimeout(switching.current);
        },
        [],
    );
    const switchTab = React.useCallback(
        (tab: NavigationTab) => {
            if (switching.current) return;
            switching.current = setTimeout(() => {
                switching.current = null;
            }, TAB_SWITCH_GUARD_MS);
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
        if (
            !visible ||
            isOpen ||
            guidedFlowActive ||
            !isNavigationTabRoot(path)
        )
            return;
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
    }, [guidedFlowActive, isOpen, path, stack, switchTab, visible]);
    if (!visible) return null;
    const activeTab = navigationTabForPath(path);
    return (
        <View
            testID="app-bottom-nav"
            pointerEvents={isOpen ? "none" : "box-none"}
            accessibilityElementsHidden={isOpen}
            importantForAccessibility={isOpen ? "no-hide-descendants" : "auto"}
            aria-hidden={isOpen ? true : undefined}
            style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: insets.bottom + 8,
            }}
        >
            <FloatingBottomNav
                activeTab={activeTab}
                onOpenRyve={onOpenRyve}
                onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
                onSelectTab={function selectTab(tab: NavigationTab) {
                    // Unapplied changes (Quiet hours) ask first; the tap
                    // replays only if the user leaves.
                    if (holdNavigationLeave(() => selectTab(tab))) return;
                    if (tab === activeTab) {
                        // Familiar tab bars: on a sub-page pop back to the
                        // tab's root; at the root scroll to top.
                        if (isNavigationTabRoot(path))
                            memory?.scrollToTop.get(path)?.();
                        else router.dismissTo(tabRoutes[tab]);
                        return;
                    }
                    // E2E builds behave like any build.
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    // Clear the history beneath: [Home] or [Home, tab root].
                    switchTab(tab);
                }}
            />
        </View>
    );
}
