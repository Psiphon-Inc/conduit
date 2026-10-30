import React from "react";
import { BackHandler, InteractionManager, Text } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppBottomNav } from "@/src/components/AppBottomNav";
import { ModalProvider, useModal } from "@/src/components/ModalStore";
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import { registerNavigationLeaveGuard } from "@/src/components/quietHours/navigationLeaveGuard";
import {
    NavigationClearanceProvider,
    useNavigationClearance,
} from "@/src/layout/NavigationClearance";
import {
    NavigationScrollProvider,
    useNavigationMemory,
} from "@/src/layout/NavigationScroll";

const mockStack = ["/"];
const mockPath = (path: string) => path.replace(/^\/\(app\)/, "") || "/";
const mockRouter = {
    replace: jest.fn((path: string) => {
        mockStack[mockStack.length - 1] = mockPath(path);
    }),
    push: jest.fn((path: string) => mockStack.push(mockPath(path))),
    back: () => mockStack.pop(),
    // POP_TO_TOP: back to the first entry of the stack.
    dismissAll: jest.fn(() => mockStack.splice(1)),
    // POP_TO: back to the nearest matching entry, else replace the current one.
    dismissTo: jest.fn((path: string) => {
        const target = mockPath(path);
        const index = mockStack.lastIndexOf(target);
        if (index === -1) mockStack[mockStack.length - 1] = target;
        else mockStack.splice(index + 1);
    }),
};
jest.mock("expo-router", () => ({
    usePathname: () => mockStack[mockStack.length - 1],
    useRouter: () => mockRouter,
    // The (app) stack as expo-router's root state exposes it.
    useRootNavigationState: () => ({
        routes: [
            {
                name: "(app)",
                state: {
                    routes: mockStack.map((path) => ({
                        name: path === "/" ? "index" : path.slice(1),
                    })),
                },
            },
        ],
    }),
}));
const mockImpact = jest.fn(async (_style: string) => {});
jest.mock("expo-haptics", () => ({
    impactAsync: (style: string) => mockImpact(style),
    ImpactFeedbackStyle: { Light: "light" },
}));
jest.mock("@/src/components/nav/useRyveAction", () => ({
    useRyveAction: () => ({ onOpenRyve: () => {} }),
}));
jest.mock("@/src/components/nav/FloatingBottomNav", () => ({
    FloatingBottomNav: () => null,
}));

test("shell switches tabs onto [Home, tab root], wires active scroll, modal hiding and measured clearance", async () => {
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
        // Tab switches leave [Home, tab root]: Back returns to Home.
        expect(mockStack).toEqual(["/", "/settings"]);
        // A light haptic on every tab switch, E2E builds included.
        expect(mockImpact).toHaveBeenCalledWith("light");
        mockRouter.push("/account");
        await act(async () => renderer.update(tree()));
        await select("home");
        expect(mockStack).toEqual(["/"]);
        await select("settings");
        expect(mockStack).toEqual(["/", "/settings"]); // no orphaned Account
        mockRouter.push("/account");
        mockRouter.back();
        expect(mockStack.at(-1)).toBe("/settings");
        const navigations = () =>
            mockRouter.replace.mock.calls.length +
            mockRouter.push.mock.calls.length +
            mockRouter.dismissAll.mock.calls.length;
        const before = navigations();
        await select("settings");
        // Active tab at its root: scroll to top, no navigation.
        expect(top).toHaveBeenCalledTimes(1);
        expect(navigations()).toBe(before);
        expect(mockRouter.dismissTo).not.toHaveBeenCalled();
        // Active tab on one of its sub-pages: pop back to the tab's root.
        mockRouter.push("/account");
        await act(async () => renderer.update(tree()));
        await select("settings");
        expect(mockRouter.dismissTo).toHaveBeenCalledWith("/(app)/settings");
        expect(mockStack).toEqual(["/", "/settings"]);
        expect(top).toHaveBeenCalledTimes(1);
        // Direct entry on a sub-page (no parent): replaced by the root.
        mockStack.splice(0, mockStack.length, "/personal-pairing");
        await act(async () => renderer.update(tree()));
        await select("settings");
        expect(mockStack).toEqual(["/settings"]);
        await act(async () => modal?.openModal(<Text>Pairing</Text>));
        // : the nav stays rendered beneath the modal's scrim (no fade, no
        // layout change) but is inert and hidden from assistive technology.
        const inert = renderer.root.findByProps({ testID: "app-bottom-nav" });
        expect(inert.props.pointerEvents).toBe("none");
        expect(inert.props.style.opacity).toBeUndefined();
        expect(inert.props.importantForAccessibility).toBe(
            "no-hide-descendants",
        );
        expect(inert.props.accessibilityElementsHidden).toBe(true);
        expect(inert.props["aria-hidden"]).toBe(true);
        expect(nav().props.activeTab).toBe("settings");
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

test("Android Back on a tab root: Dashboard/Settings return to Home, Home exits; tab switches clear buried screens", async () => {
    const idle = jest
        .spyOn(InteractionManager, "runAfterInteractions")
        .mockReturnValue({
            cancel: () => {},
            then: jest.fn(),
            done: jest.fn(),
        });
    type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
    const handlers: BackListener[] = [];
    const listen = jest
        .spyOn(BackHandler, "addEventListener")
        .mockImplementation((_event, handler) => {
            handlers.push(handler);
            return {
                remove: () => {
                    handlers.splice(handlers.indexOf(handler), 1);
                },
            };
        });
    const exit = jest
        .spyOn(BackHandler, "exitApp")
        .mockImplementation(() => {});
    // Unconsumed Back pops the stack (or, at its last entry, leaves the app).
    const pressBack = () => {
        for (const handler of [...handlers].reverse())
            if (handler({} as Parameters<BackListener>[0])) return true;
        if (mockStack.length > 1) mockRouter.back();
        return false;
    };
    const tree = () => (
        <SafeAreaInsetsContext.Provider
            value={{ top: 0, bottom: 24, left: 0, right: 0 }}
        >
            <NavigationClearanceProvider>
                <ModalProvider>
                    <NavigationScrollProvider>
                        <AppBottomNav />
                    </NavigationScrollProvider>
                </ModalProvider>
            </NavigationClearanceProvider>
        </SafeAreaInsetsContext.Provider>
    );
    let renderer!: ReactTestRenderer;
    const sync = async () => act(async () => renderer.update(tree()));
    const back = async () => {
        let consumed = false;
        await act(async () => {
            consumed = pressBack();
        });
        await sync();
        return consumed;
    };
    try {
        // Device bug: Home → hosted setup (push) → it pushes Settings.
        // Back on the Settings root used to pop to hosted setup.
        mockStack.splice(
            0,
            mockStack.length,
            "/",
            "/hosted-setup",
            "/settings",
        );
        await act(async () => {
            renderer = create(tree());
        });
        expect(await back()).toBe(true);
        expect(mockStack).toEqual(["/"]);
        // Back on the Home root with nothing beneath: the default (exit).
        expect(await back()).toBe(false);
        expect(exit).not.toHaveBeenCalled();

        // Home → hosted setup, then a tab switch through the nav.
        mockStack.splice(0, mockStack.length, "/", "/hosted-setup", "/");
        await sync();
        await act(async () =>
            renderer.root
                .findByType(FloatingBottomNav)
                .props.onSelectTab("settings"),
        );
        await sync();
        expect(mockStack).toEqual(["/", "/settings"]);
        expect(await back()).toBe(true);
        expect(mockStack).toEqual(["/"]);

        // Deep link straight to Settings, then Dashboard: Home goes beneath.
        mockStack.splice(0, mockStack.length, "/settings");
        await sync();
        await act(async () =>
            renderer.root
                .findByType(FloatingBottomNav)
                .props.onSelectTab("dashboard"),
        );
        await sync();
        expect(mockStack).toEqual(["/", "/hosted-dashboard"]);
        expect(await back()).toBe(true);
        expect(mockStack).toEqual(["/"]);

        // Home root with stale entries beneath (a flow replaced itself with
        // Home): Back still leaves the app instead of surfacing them.
        mockStack.splice(0, mockStack.length, "/hosted-setup", "/");
        await sync();
        expect(await back()).toBe(true);
        expect(exit).toHaveBeenCalledTimes(1);

        // Re-renders with an unchanged stack keep the same Back listener.
        mockStack.splice(0, mockStack.length, "/", "/settings");
        await sync();
        const subscriptions = listen.mock.calls.length;
        await sync();
        await sync();
        expect(listen.mock.calls.length).toBe(subscriptions);
        // A double tap on an inactive tab within one tick switches once
        // (no duplicate tab root); after the route changes, taps work again.
        mockStack.splice(0, mockStack.length, "/");
        await sync();
        await act(async () => {
            const nav = renderer.root.findByType(FloatingBottomNav);
            nav.props.onSelectTab("dashboard");
            nav.props.onSelectTab("dashboard");
        });
        await sync();
        expect(mockStack).toEqual(["/", "/hosted-dashboard"]);
        // Two Back presses in one tick on the Dashboard root: one switch.
        await act(async () => {
            pressBack();
            pressBack();
        });
        await sync();
        expect(mockStack).toEqual(["/"]);
        await act(async () =>
            renderer.root
                .findByType(FloatingBottomNav)
                .props.onSelectTab("settings"),
        );
        await sync();
        expect(mockStack).toEqual(["/", "/settings"]);

        // Sub-pages keep the normal pop.
        mockStack.splice(0, mockStack.length, "/", "/settings", "/account");
        await sync();
        expect(await back()).toBe(false);
        expect(mockStack).toEqual(["/", "/settings"]);
    } finally {
        await act(async () => renderer?.unmount());
        listen.mockRestore();
        exit.mockRestore();
        idle.mockRestore();
        mockStack.splice(0, mockStack.length, "/");
    }
});

test("a registered leave guard holds tab taps before the stack changes; leaving replays the tap", async () => {
    const idle = jest
        .spyOn(InteractionManager, "runAfterInteractions")
        .mockReturnValue({
            cancel: () => {},
            then: jest.fn(),
            done: jest.fn(),
        });
    const tree = () => (
        <SafeAreaInsetsContext.Provider
            value={{ top: 0, bottom: 24, left: 0, right: 0 }}
        >
            <NavigationClearanceProvider>
                <ModalProvider>
                    <NavigationScrollProvider>
                        <AppBottomNav />
                    </NavigationScrollProvider>
                </ModalProvider>
            </NavigationClearanceProvider>
        </SafeAreaInsetsContext.Provider>
    );
    const held: (() => void)[] = [];
    let unregister = () => {};
    let renderer!: ReactTestRenderer;
    const select = async (tab: string) => {
        await act(async () =>
            renderer.root.findByType(FloatingBottomNav).props.onSelectTab(tab),
        );
        await act(async () => renderer.update(tree()));
    };
    try {
        // Quiet hours (a Settings sub-page) with staged changes.
        mockStack.splice(0, mockStack.length, "/", "/settings", "/quiet-hours");
        jest.clearAllMocks();
        await act(async () => {
            renderer = create(tree());
        });
        unregister = registerNavigationLeaveGuard((proceed) =>
            held.push(proceed),
        );
        // Another tab: nothing moves while the user decides (Keep editing
        // simply never proceeds).
        await select("dashboard");
        expect(held).toHaveLength(1);
        expect(mockStack).toEqual(["/", "/settings", "/quiet-hours"]);
        expect(mockRouter.dismissAll).not.toHaveBeenCalled();
        expect(mockRouter.push).not.toHaveBeenCalled();
        expect(mockImpact).not.toHaveBeenCalled();
        // The active tab on its sub-page is held too.
        await select("settings");
        expect(held).toHaveLength(2);
        expect(mockRouter.dismissTo).not.toHaveBeenCalled();
        // Discard: the guard lifts itself, then the held tap runs as usual.
        unregister();
        await act(async () => held[0]());
        await act(async () => renderer.update(tree()));
        expect(mockStack).toEqual(["/", "/hosted-dashboard"]);
        expect(mockImpact).toHaveBeenCalledWith("light");
        expect(held).toHaveLength(2);
    } finally {
        unregister();
        await act(async () => renderer?.unmount());
        idle.mockRestore();
        mockStack.splice(0, mockStack.length, "/");
    }
});
