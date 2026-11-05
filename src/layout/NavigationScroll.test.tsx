import React from "react";
import { ScrollView } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    NavigationScrollProvider,
    useNavigationMemory,
    useNavigationScroll,
    useResetNavigationScroll,
} from "@/src/layout/NavigationScroll";

let mockPath = "/settings";
let mockFocused = true;
jest.mock("expo-router", () => ({
    usePathname: () => mockPath,
    useFocusEffect: (effect: React.EffectCallback) =>
        require("react").useEffect(
            () => (mockFocused ? effect() : undefined),
            [effect, mockFocused],
        ),
}));
jest.mock("@/src/hooks", () => ({ useReducedMotionPreference: () => true }));

test("tab root restores scroll after remount, ignores inactive events and scrolls to top", async () => {
    const scrollTo = jest.fn();
    let memory: ReturnType<typeof useNavigationMemory> = null;
    function getMemory() {
        if (!memory) throw new Error("Navigation memory test did not mount");
        return memory;
    }
    function Probe() {
        memory = useNavigationMemory();
        return null;
    }
    function Screen() {
        const ref = React.useRef({ scrollTo });
        return <ScrollView {...useNavigationScroll(ref)} />;
    }
    const tree = (shown: boolean) => (
        <NavigationScrollProvider>
            <Probe />
            {shown && <Screen />}
        </NavigationScrollProvider>
    );
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(tree(true));
    });
    await act(async () =>
        renderer.root
            .findByType(ScrollView)
            .props.onScroll({ nativeEvent: { contentOffset: { y: 180 } } }),
    );
    await act(async () => renderer.update(tree(false)));
    await act(async () => renderer.update(tree(true)));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 180, animated: false });
    mockFocused = false;
    mockPath = "/hosted-dashboard";
    await act(async () => renderer.update(tree(true)));
    await act(async () =>
        renderer.root
            .findByType(ScrollView)
            .props.onScroll({ nativeEvent: { contentOffset: { y: 999 } } }),
    );
    expect(getMemory().offsets.get("/settings")).toBe(180);
    expect(getMemory().offsets.has("/hosted-dashboard")).toBe(false);
    mockFocused = true;
    mockPath = "/settings";
    await act(async () => renderer.update(tree(true)));
    await act(async () => getMemory().scrollToTop.get("/settings")?.());
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    expect(getMemory().offsets.get("/settings")).toBe(0);
    mockPath = "/account";
    await act(async () => renderer.update(tree(false)));
    mockPath = "/hosted-setup";
    await act(async () => renderer.update(tree(false)));
    expect(getMemory().offsets.get("/settings")).toBe(0);
    await act(async () => renderer.unmount());
    expect(getMemory().scrollToTop.size).toBe(0);
    mockPath = "/settings";
});

test("a screen reset to the top stays there when its content resizes while the remembered offset is still being restored", async () => {
    mockPath = "/";
    mockFocused = true;
    const scrollTo = jest.fn();
    let reset: () => void = () => {};
    function Screen() {
        const ref = React.useRef({ scrollTo });
        reset = useResetNavigationScroll(ref);
        return <ScrollView {...useNavigationScroll(ref)} />;
    }
    const tree = (focused: boolean) => {
        mockFocused = focused;
        return (
            <NavigationScrollProvider>
                <Screen />
            </NavigationScrollProvider>
        );
    };
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(tree(true));
    });
    const scrollView = () => renderer.root.findByType(ScrollView);
    await act(async () =>
        scrollView().props.onScroll({
            nativeEvent: { contentOffset: { y: 400 } },
        }),
    );
    // Leave and come back: the remembered offset is restored (the view is
    // already there, so no scroll event ends the restore).
    await act(async () => renderer.update(tree(false)));
    await act(async () => renderer.update(tree(true)));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 400, animated: false });

    scrollTo.mockClear();
    await act(async () => reset());
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    await act(async () =>
        scrollView().props.onScroll({
            nativeEvent: { contentOffset: { y: 0 } },
        }),
    );
    // A card closes: the content shrinks, and the screen stays at the top.
    await act(async () => scrollView().props.onContentSizeChange(390, 900));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    expect(scrollTo).not.toHaveBeenCalledWith({ y: 400, animated: false });
    await act(async () => renderer.unmount());
    mockPath = "/settings";
});
