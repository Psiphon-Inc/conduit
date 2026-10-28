import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { Text, View } from "react-native";
import { type ReactTestInstance, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import {
    HOME_ORB_LAYER_TOP,
    HomeLayout,
} from "@/src/components/home/HomeLayout";
import { resolveHomeOrbs } from "@/src/components/home/orb/homeOrbSemantics";
import i18nService from "@/src/i18n/i18n";

beforeAll(() => i18nService.initI18n());

const storage = {
    getItem: async () => "current",
    setItem: async () => {},
};

const orbs = resolveHomeOrbs({
    thisDevice: { live: true, publicConnected: 2, personalConnected: 1 },
    cloud: null,
});

function isWithin(node: ReactTestInstance, ancestor: ReactTestInstance) {
    for (let parent = node.parent; parent; parent = parent.parent)
        if (parent === ancestor) return true;
    return false;
}

async function mount(props: {
    actions: React.ReactNode;
    onScroll?: () => void;
    navScroll?: () => void;
    onRender?: () => void;
}) {
    const client = new QueryClient();
    const scrollRef = React.createRef<never>();
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <AppAppearanceProvider storage={storage}>
                    <React.Profiler
                        id="home"
                        onRender={() => props.onRender?.()}
                    >
                        <HomeLayout
                            testID="home-screen"
                            header={<View testID="home-header" />}
                            orbs={orbs}
                            stageWidth={390}
                            frozen
                            onFocusStation={() => {}}
                            scrollRef={scrollRef}
                            scrollProps={{ onScroll: props.navScroll }}
                            onScroll={props.onScroll}
                            feed={
                                <>
                                    {props.actions}
                                    <View testID="home-card-this-device" />
                                </>
                            }
                            navigationClearance={114}
                        />
                    </React.Profiler>
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

const host = (root: ReactTestInstance, testID: string) =>
    root.findAll(
        (node) => node.props.testID === testID && typeof node.type === "string",
    )[0];

test("the orb scene is a fixed layer outside the scroll view; only the cards scroll", async () => {
    const renderer = await mount({ actions: <Text>card</Text> });
    const root = renderer.root;
    const scroll = root.find(
        (node) =>
            typeof node.props.onScroll === "function" &&
            node.props.contentContainerStyle != null,
    );
    const layer = host(root, "home-orb-layer");
    expect(layer.props.pointerEvents).toBe("none");
    expect(layer.props.style).toMatchObject({
        position: "absolute",
        top: HOME_ORB_LAYER_TOP,
    });
    // Visuals never scroll; no orb button lives in the fixed layer.
    expect(isWithin(layer, scroll)).toBe(false);
    expect(isWithin(host(root, "home-orbs"), layer)).toBe(true);
    expect(
        layer.findAll((node) => node.props.accessibilityRole === "button"),
    ).toHaveLength(0);
    // Buttons and the feed scroll: Home card first, then the station cards.
    for (const id of [
        "home-orb-stage",
        "orb-primary",
        "home-feed",
        "home-card-this-device",
    ])
        expect(isWithin(host(root, id), scroll)).toBe(true);
    const feed = host(root, "home-feed");
    expect(isWithin(root.findByType(Text), feed)).toBe(true);
    const order = feed.findAll(
        (node) =>
            typeof node.type === "string" &&
            (node.props.testID === "home-card-this-device" ||
                node.children.some((child) => child === "card")),
    );
    expect(order[0].props.testID).not.toBe("home-card-this-device");
    // No flexible gap: only the nav clearance pads the end.
    expect(scroll.props.contentContainerStyle).toEqual({ paddingBottom: 114 });
    await act(async () => renderer.unmount());
});

test("scrolling chains navigation + Home handlers without re-rendering the scene", async () => {
    const navScroll = jest.fn();
    const onScroll = jest.fn();
    const onRender = jest.fn();
    const renderer = await mount({
        actions: null,
        navScroll,
        onScroll,
        onRender,
    });
    const scroll = renderer.root.find(
        (node) =>
            typeof node.props.onScroll === "function" &&
            node.props.contentContainerStyle != null,
    );
    // Let mount-time async work (stored preferences) settle first.
    for (let i = 0; i < 10; i++) {
        onRender.mockClear();
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
        });
        if (onRender.mock.calls.length === 0) break;
    }
    const event = { nativeEvent: { contentOffset: { x: 0, y: 120 } } };
    // Synchronous act: only what the scroll handler itself schedules.
    act(() => scroll.props.onScroll(event));
    expect(navScroll).toHaveBeenCalledWith(event);
    expect(onScroll).toHaveBeenCalledWith(event);
    // The scroll offset is a shared value: no React commit at all.
    expect(onRender).not.toHaveBeenCalled();
    expect(scroll.props.scrollEventThrottle).toBe(16);
    await act(async () => renderer.unmount());
});
