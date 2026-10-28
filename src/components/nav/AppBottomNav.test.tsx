import React from "react";
import { InteractionManager, Text } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppBottomNav } from "@/src/components/AppBottomNav";
import { ModalProvider, useModal } from "@/src/components/ModalStore";
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import {
    NavigationClearanceProvider,
    useNavigationClearance,
} from "@/src/layout/NavigationClearance";
import {
    NavigationScrollProvider,
    useNavigationMemory,
} from "@/src/layout/NavigationScroll";

const mockStack = ["/"];
const mockRouter = {
    replace: jest.fn((path: string) => {
        mockStack[mockStack.length - 1] = path.replace(/^\/\(app\)/, "") || "/";
    }),
    push: (path: string) => mockStack.push(path),
    back: () => mockStack.pop(),
    // POP_TO: back to the nearest matching entry, else replace the current one.
    dismissTo: jest.fn((path: string) => {
        const target = path.replace(/^\/\(app\)/, "") || "/";
        const index = mockStack.lastIndexOf(target);
        if (index === -1) mockStack[mockStack.length - 1] = target;
        else mockStack.splice(index + 1);
    }),
};
jest.mock("expo-router", () => ({
    usePathname: () => mockStack[mockStack.length - 1],
    useRouter: () => mockRouter,
}));
jest.mock("@/src/common/e2e", () => ({ isE2E: () => true }));
jest.mock("@/src/components/nav/useRyveAction", () => ({
    useRyveAction: () => ({ onOpenRyve: () => {} }),
}));
jest.mock("@/src/components/nav/FloatingBottomNav", () => ({
    FloatingBottomNav: () => null,
}));

test("shell restores roots with baseline replace semantics, wires active scroll, modal hiding and measured clearance", async () => {
    jest.useFakeTimers();
    const idle = jest
        .spyOn(InteractionManager, "runAfterInteractions")
        .mockReturnValue({
            cancel: () => {},
            then: jest.fn(),
            done: jest.fn(),
        });
    let modal: ReturnType<typeof useModal> | undefined;
    const top = jest.fn();
    function Probe() {
        modal = useModal();
        const memory = useNavigationMemory();
        const path = mockStack[mockStack.length - 1];
        React.useEffect(() => {
            memory?.scrollToTop.set(path, top);
            return () => {
                memory?.scrollToTop.delete(path);
            };
        }, [memory, path]);
        return <Text testID="clearance">{useNavigationClearance()}</Text>;
    }
    const tree = () => (
        <SafeAreaInsetsContext.Provider
            value={{ top: 0, bottom: 24, left: 0, right: 0 }}
        >
            <NavigationClearanceProvider>
                <ModalProvider>
                    <NavigationScrollProvider>
                        <Probe />
                        <AppBottomNav />
                    </NavigationScrollProvider>
                </ModalProvider>
            </NavigationClearanceProvider>
        </SafeAreaInsetsContext.Provider>
    );
    let renderer!: ReactTestRenderer;
    try {
        await act(async () => {
            renderer = create(tree());
        });
        const nav = () => renderer.root.findByType(FloatingBottomNav);
        const clearance = () =>
            renderer.root.findByProps({ testID: "clearance" }).props.children;
        const select = async (tab: string) => {
            await act(async () => nav().props.onSelectTab(tab));
            await act(async () => renderer.update(tree()));
        };
        expect(clearance()).toBe(104);
        await select("settings");
        expect(mockStack).toEqual(["/settings"]); // no tab history added: hardware Back behaves like base
        mockRouter.push("/account");
        await act(async () => renderer.update(tree()));
        await select("home");
        await select("settings");
        expect(mockStack).toEqual(["/settings", "/settings"]); // pre-existing parent retained by replace
        expect(mockStack.at(-1)).not.toBe("/account");
        mockRouter.push("/account");
        mockRouter.back();
        expect(mockStack.at(-1)).toBe("/settings");
        const replacements = mockRouter.replace.mock.calls.length;
        await select("settings");
        // Active tab at its root: scroll to top, no navigation.
        expect(top).toHaveBeenCalledTimes(1);
        expect(mockRouter.replace).toHaveBeenCalledTimes(replacements);
        expect(mockRouter.dismissTo).not.toHaveBeenCalled();
        // Active tab on one of its sub-pages: pop back to the tab's root.
        mockRouter.push("/account");
        await act(async () => renderer.update(tree()));
        await select("settings");
        expect(mockRouter.dismissTo).toHaveBeenCalledWith("/(app)/settings");
        expect(mockStack.at(-1)).toBe("/settings");
        expect(top).toHaveBeenCalledTimes(1);
        expect(mockRouter.replace).toHaveBeenCalledTimes(replacements);
        // Direct entry on a sub-page (no parent): replaced by the root.
        mockStack.splice(0, mockStack.length, "/personal-pairing");
        await act(async () => renderer.update(tree()));
        await select("settings");
        expect(mockStack).toEqual(["/settings"]);
        await act(async () => modal?.openModal(<Text>Pairing</Text>));
        const hidden = renderer.root.findByProps({ testID: "app-bottom-nav" });
        expect(hidden.props.pointerEvents).toBe("none");
        expect(hidden.props.style.opacity).toBe(0);
        expect(hidden.props.importantForAccessibility).toBe(
            "no-hide-descendants",
        );
        expect(clearance()).toBe(104);
        await act(async () => modal?.closeModal());
        expect(
            renderer.root.findByProps({ testID: "app-bottom-nav" }).props
                .pointerEvents,
        ).toBe("box-none");
        await act(async () =>
            nav().props.onLayout({ nativeEvent: { layout: { height: 64 } } }),
        );
        expect(clearance()).toBe(112);
        for (const flow of ["/onboarding", "/sso-callback", "/hosted-setup"]) {
            mockRouter.replace(flow);
            await act(async () => renderer.update(tree()));
            expect(clearance()).toBe(40); // safe area + 16, no nav
            expect(renderer.root.findAllByType(FloatingBottomNav)).toHaveLength(
                0,
            );
        }
    } finally {
        await act(async () => renderer?.unmount());
        idle.mockRestore();
        jest.useRealTimers();
        mockStack.splice(0, mockStack.length, "/");
    }
});
