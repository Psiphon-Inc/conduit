import React from "react";
import {
    AccessibilityInfo,
    Dimensions,
    Pressable,
    Text,
    View,
} from "react-native";
import {
    type ReactTestInstance,
    type ReactTestRenderer,
    act,
    create,
} from "react-test-renderer";

import {
    ANCHORED_HINT_DURATION_MS,
    type AnchoredHintAnchor,
    AnchoredHintProvider,
    useAnchoredHint,
} from "@/src/components/ui/AnchoredHint";
import { ANCHORED_HINT_GAP } from "@/src/components/ui/anchoredHintPosition";

type Rect = [number, number, number, number];

/**
 * React Native's Jest views can't measure: give the views with these testIDs
 * fixed window rectangles (the host fills a 390×844 window).
 */
function measureAs(renderer: ReactTestRenderer, rects: Record<string, Rect>) {
    for (const [testID, rect] of Object.entries(rects)) {
        const instances = renderer.root
            .findAll((node) => node.props.testID === testID)
            .map((node) => node.instance as AnchoredHintAnchor | null)
            .filter((instance) => instance?.measureInWindow);
        expect(instances.length).toBeGreaterThan(0);
        for (const instance of instances)
            instance!.measureInWindow = (callback) => callback(...rect);
    }
}

function Trigger({
    placement,
    message = "Hold to turn off",
}: {
    readonly placement: "left" | "above";
    readonly message?: string;
}) {
    const { showHint } = useAnchoredHint();
    const anchor = React.useRef<View>(null);
    return (
        <View ref={anchor} testID="anchor">
            <Pressable
                testID="trigger"
                onPress={() =>
                    showHint({
                        anchor: anchor.current,
                        message,
                        placement,
                        testID: "test-hint",
                    })
                }
            />
        </View>
    );
}

const bubble = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === "test-hint" && typeof node.type === "string",
    )[0] as ReactTestInstance | undefined;

const flatStyle = (node: ReactTestInstance) =>
    Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));

async function mount(
    placement: "left" | "above",
    anchor: Rect,
): Promise<ReactTestRenderer> {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <AnchoredHintProvider>
                <Trigger placement={placement} />
            </AnchoredHintProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    measureAs(renderer, { "anchored-hint-host": [0, 0, 390, 844], anchor });
    return renderer;
}

async function press(renderer: ReactTestRenderer) {
    await act(async () => {
        renderer.root.findByProps({ testID: "trigger" }).props.onPress();
    });
}

async function layoutBubble(
    renderer: ReactTestRenderer,
    width: number,
    height: number,
) {
    await act(async () => {
        bubble(renderer)!.props.onLayout({
            nativeEvent: { layout: { x: 0, y: 0, width, height } },
        });
    });
}

afterEach(() => jest.useRealTimers());

test("without a provider, hints are a no-op", async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Trigger placement="left" />);
    });
    await press(renderer!);
    expect(renderer!.root.findAllByType(Text)).toHaveLength(0);
    await act(async () => renderer!.unmount());
});

test("places the bubble to the left of its anchor once measured, and announces it (iOS)", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    const renderer = await mount("left", [222, 18, 112, 36]);
    try {
        await press(renderer);
        expect(announce).toHaveBeenCalledWith("Hold to turn off");
        const text = renderer.root.findAllByType(Text);
        expect(text.map((node) => node.props.children)).toEqual([
            "Hold to turn off",
        ]);
        // Hidden until both the anchor and the bubble are measured.
        expect(flatStyle(bubble(renderer)!).opacity).toBe(0);
        await layoutBubble(renderer, 136, 38);
        const style = flatStyle(bubble(renderer)!);
        expect(style.left + 136).toBe(222 - ANCHORED_HINT_GAP);
        expect(style.top + 19).toBe(18 + 18);
        // The bubble stays a readable element inside a polite live region.
        expect(bubble(renderer)!.props.accessible).toBe(true);
        expect(
            renderer.root.find(
                (node) =>
                    node.props.testID === "anchored-hint-region" &&
                    typeof node.type === "string",
            ).props.accessibilityLiveRegion,
        ).toBe("polite");
        expect(
            renderer.root.findAll(
                (node) => node.props.testID === "anchored-hint-arrow",
            ).length,
        ).toBeGreaterThan(0);
    } finally {
        await act(async () => renderer.unmount());
        announce.mockRestore();
    }
});

test("above the anchor, centred on it", async () => {
    const renderer = await mount("above", [113, 124, 176, 176]);
    try {
        await press(renderer);
        await layoutBubble(renderer, 136, 38);
        const style = flatStyle(bubble(renderer)!);
        expect(style.top + 38).toBe(124 - ANCHORED_HINT_GAP);
        expect(style.left + 68).toBe(113 + 88);
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("dismisses itself after a few seconds", async () => {
    jest.useFakeTimers();
    const renderer = await mount("left", [222, 18, 112, 36]);
    try {
        await press(renderer);
        await act(async () => {
            jest.advanceTimersByTime(ANCHORED_HINT_DURATION_MS - 1);
        });
        expect(bubble(renderer)).toBeDefined();
        await act(async () => {
            jest.advanceTimersByTime(1);
        });
        expect(bubble(renderer)).toBeUndefined();
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("any touch inside the host dismisses it", async () => {
    const renderer = await mount("left", [222, 18, 112, 36]);
    try {
        await press(renderer);
        expect(bubble(renderer)).toBeDefined();
        const host = renderer.root.find(
            (node) =>
                node.props.testID === "anchored-hint-host" &&
                typeof node.type === "string",
        );
        await act(async () => host.props.onTouchStart({}));
        expect(bubble(renderer)).toBeUndefined();
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("a tall measured bubble flips below its anchor instead of covering it", async () => {
    const renderer = await mount("above", [113, 124, 176, 176]);
    try {
        await press(renderer);
        // Large text: 130 tall, more than the 106 free above the orb.
        await layoutBubble(renderer, 200, 130);
        const style = flatStyle(bubble(renderer)!);
        expect(style.top).toBe(124 + 176 + ANCHORED_HINT_GAP);
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("a window resize or rotation dismisses the hint", async () => {
    const original = {
        window: Dimensions.get("window"),
        screen: Dimensions.get("screen"),
    };
    const dimensions = jest.spyOn(Dimensions, "get");
    const renderer = await mount("left", [222, 18, 112, 36]);
    try {
        await press(renderer);
        expect(bubble(renderer)).toBeDefined();
        const rotated = { width: 844, height: 390, scale: 2, fontScale: 1 };
        dimensions.mockReturnValue(rotated);
        await act(async () => {
            Dimensions.set({ window: rotated, screen: rotated });
        });
        expect(bubble(renderer)).toBeUndefined();
    } finally {
        await act(async () => renderer.unmount());
        dimensions.mockRestore();
        Dimensions.set(original);
    }
});

test("a new hint replaces the current one and restarts its timer", async () => {
    jest.useFakeTimers();
    const renderer = await mount("left", [222, 18, 112, 36]);
    try {
        await press(renderer);
        await act(async () => {
            jest.advanceTimersByTime(ANCHORED_HINT_DURATION_MS - 500);
        });
        await press(renderer);
        await act(async () => {
            jest.advanceTimersByTime(1000);
        });
        expect(renderer.root.findAllByType(Text)).toHaveLength(1);
    } finally {
        await act(async () => renderer.unmount());
    }
});

describe("suppressed (e.g. while a guided tour shows)", () => {
    async function mountSuppressible(suppressed: boolean) {
        const view = (next: boolean) => (
            <AnchoredHintProvider suppressed={next}>
                <Trigger placement="left" />
            </AnchoredHintProvider>
        );
        let renderer: ReactTestRenderer | undefined;
        await act(async () => {
            renderer = create(view(suppressed));
        });
        if (!renderer) throw new Error("did not mount");
        const mounted = renderer;
        measureAs(mounted, {
            "anchored-hint-host": [0, 0, 390, 844],
            anchor: [222, 18, 112, 36],
        });
        return {
            renderer: mounted,
            suppress: (next: boolean) =>
                act(async () => mounted.update(view(next))),
        };
    }

    test("no hint shows or is announced, and none appears once it ends", async () => {
        const announce = jest.spyOn(
            AccessibilityInfo,
            "announceForAccessibility",
        );
        announce.mockClear();
        const { renderer, suppress } = await mountSuppressible(true);
        try {
            await press(renderer);
            expect(bubble(renderer)).toBeUndefined();
            expect(announce).not.toHaveBeenCalled();
            await suppress(false);
            expect(bubble(renderer)).toBeUndefined();
            // Hints work again afterwards.
            await press(renderer);
            expect(bubble(renderer)).toBeDefined();
        } finally {
            await act(async () => renderer.unmount());
            announce.mockRestore();
        }
    });

    test("a hint already shown is dismissed, for good", async () => {
        const { renderer, suppress } = await mountSuppressible(false);
        try {
            await press(renderer);
            await layoutBubble(renderer, 136, 38);
            // Placed beside its anchor.
            expect(flatStyle(bubble(renderer)!).left + 136).toBe(
                222 - ANCHORED_HINT_GAP,
            );
            await suppress(true);
            expect(bubble(renderer)).toBeUndefined();
            await suppress(false);
            expect(bubble(renderer)).toBeUndefined();
        } finally {
            await act(async () => renderer.unmount());
        }
    });

    test("a hint still measuring its anchor never shows", async () => {
        const { renderer, suppress } = await mountSuppressible(false);
        let measured: (() => void) | undefined;
        for (const node of renderer.root.findAll(
            (candidate) => candidate.props.testID === "anchor",
        )) {
            const instance = node.instance as AnchoredHintAnchor | null;
            if (instance?.measureInWindow)
                instance.measureInWindow = (callback) => {
                    measured = () => callback(222, 18, 112, 36);
                };
        }
        try {
            await press(renderer);
            expect(measured).toBeDefined();
            await suppress(true);
            await act(async () => measured!());
            expect(bubble(renderer)).toBeUndefined();
            await suppress(false);
            expect(bubble(renderer)).toBeUndefined();
        } finally {
            await act(async () => renderer.unmount());
        }
    });
});
