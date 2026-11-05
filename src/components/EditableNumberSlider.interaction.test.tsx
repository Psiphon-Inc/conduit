import { createRef } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { getAnimatedStyle } from "react-native-reanimated";
import { act, create } from "react-test-renderer";

import {
    EditableNumberSlider,
    SLIDER_CEILING_HINT_LINGER_MS,
} from "@/src/components/EditableNumberSlider";
import i18nService from "@/src/i18n/i18n";

jest.mock("expo-haptics", () => ({
    ImpactFeedbackStyle: { Soft: "soft" },
    impactAsync: jest.fn(() => Promise.resolve()),
    selectionAsync: jest.fn(() => Promise.resolve()),
}));

it("keeps drag callbacks separate from release, and restores the controlled preview", async () => {
    i18nService.initI18n();
    const changes: number[] = [];
    const commits: number[] = [];
    const scrollRef = createRef();
    const view = (stagedValue: number) => (
        <EditableNumberSlider
            label="Public"
            originalValue={2}
            stagedValue={stagedValue}
            min={1}
            max={30}
            scrollRef={scrollRef}
            onChange={async (value) => {
                changes.push(value);
            }}
            onCommit={(value) => {
                commits.push(value);
            }}
        />
    );
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(view(5));
    });
    if (!renderer) throw new Error("Slider test did not mount");
    const mounted = renderer;
    try {
        const gesture = () =>
            mounted.root.findByType(GestureDetector).props.gesture;
        await act(async () => {
            gesture().handlers.onEnd({}, false);
        });
        expect(commits).toEqual([]);
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5]);
        expect(changes).toEqual([]);
        await act(async () => {
            mounted.update(view(2));
        });
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2]);
        await act(async () => {
            mounted.update(view(5));
        });
        await act(async () => {
            mounted.root
                .findAll((node) => typeof node.props.onLayout === "function", {
                    deep: false,
                })[0]
                .props.onLayout({
                    nativeEvent: { layout: { width: 200, height: 40 } },
                });
            gesture().handlers.onStart({});
            gesture().handlers.onUpdate({ translationX: 18 });
        });
        expect(changes).toEqual([8]);
        await act(async () => {
            mounted.update(view(8));
        });
        await act(async () => {
            gesture().handlers.onUpdate({ translationX: 36 });
        });
        expect(changes).toEqual([8, 11]);
        expect(commits).toEqual([5, 2]);
        // A delayed controlled echo must not move the thumb or its live value
        // while the finger remains down.
        await act(async () => {
            mounted.update(view(9));
        });
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2, 11]);
        await act(async () => {
            gesture().handlers.onFinalize({});
        });
        // Finger release must keep the committed value, not the stale echo (9).
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2, 11, 11]);
        // The commit's own echo, then a later controlled restore (e.g. cancel),
        // still synchronize the thumb outside a drag.
        await act(async () => {
            mounted.update(view(11));
        });
        await act(async () => {
            mounted.update(view(4));
        });
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2, 11, 11, 4]);
    } finally {
        await act(async () => {
            mounted.unmount();
        });
    }
});

describe("ceiling, marker and steps", () => {
    const layoutTrack = (renderer: ReturnType<typeof create>, width = 260) =>
        renderer.root
            .findAll(
                (node) =>
                    node.props.testID === "qh-track" &&
                    typeof node.props.onLayout === "function",
            )[0]
            .props.onLayout({
                nativeEvent: { layout: { width, height: 24 } },
            });
    const adjustable = (renderer: ReturnType<typeof create>) =>
        renderer.root.find(
            (node) =>
                node.props.testID === "qh" &&
                node.props.accessibilityRole === "adjustable",
        );
    const hasTestID = (renderer: ReturnType<typeof create>, testID: string) =>
        renderer.root.findAll((node) => node.props.testID === testID).length >
        0;

    beforeEach(() => {
        jest.useFakeTimers();
        i18nService.initI18n();
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    test("a drag past the ceiling stops at it and shows the hint; it lingers after release", async () => {
        const changes: number[] = [];
        const commits: number[] = [];
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(
                <EditableNumberSlider
                    testID="qh"
                    layout="stacked"
                    label="Public peers"
                    valueLabel="Up to 1"
                    originalValue={1}
                    stagedValue={1}
                    min={1}
                    max={25}
                    ceiling={2}
                    marker={{ value: 2, label: "Normal: 2" }}
                    ceilingHint="Can’t be more than your normal 2."
                    scrollRef={createRef()}
                    onChange={async (value) => {
                        changes.push(value);
                    }}
                    onCommit={(value) => commits.push(value)}
                />,
            );
        });
        const mounted = renderer!;
        await act(async () => {
            layoutTrack(mounted);
            // Let the derived geometry (frame-scheduled) follow the layout.
            jest.advanceTimersByTime(50);
        });
        expect(hasTestID(mounted, "qh-marker")).toBe(true);
        expect(hasTestID(mounted, "qh-marker-label")).toBe(true);
        expect(hasTestID(mounted, "qh-dots")).toBe(true);
        expect(hasTestID(mounted, "qh-ceiling-hint")).toBe(false);
        // Screen readers: the clamp is the maximum, the normal value is read.
        expect(adjustable(mounted).props.accessibilityValue).toEqual({
            min: 1,
            max: 2,
            now: 1,
            text: "Up to 1, Normal: 2",
        });
        const gesture = () =>
            mounted.root.findByType(GestureDetector).props.gesture;
        await act(async () => {
            gesture().handlers.onStart({});
            // 240 px usable: far past the marker (1/24 of the track).
            gesture().handlers.onUpdate({ translationX: 200 });
            // runOnJS callbacks are queued on timers.
            jest.advanceTimersByTime(50);
        });
        expect(changes.at(-1)).toBe(2);
        expect(Math.max(...changes)).toBe(2);
        expect(hasTestID(mounted, "qh-ceiling-hint")).toBe(true);
        await act(async () => {
            gesture().handlers.onEnd({}, true);
            gesture().handlers.onFinalize({});
            jest.advanceTimersByTime(50);
        });
        expect(commits).toEqual([2]);
        // Still readable for a moment after the finger lifts.
        expect(hasTestID(mounted, "qh-ceiling-hint")).toBe(true);
        await act(async () => {
            jest.advanceTimersByTime(SLIDER_CEILING_HINT_LINGER_MS);
        });
        expect(hasTestID(mounted, "qh-ceiling-hint")).toBe(false);
        await act(async () => mounted.unmount());
    });

    test("adjust actions respect the ceiling and announce the hint when refused", async () => {
        const announce = jest
            .spyOn(AccessibilityInfo, "announceForAccessibility")
            .mockImplementation(() => {});
        const commits: number[] = [];
        const view = (stagedValue: number) => (
            <EditableNumberSlider
                testID="qh"
                layout="stacked"
                label="Speed per peer"
                valueLabel={`Up to ${stagedValue} MB/s`}
                originalValue={1}
                stagedValue={stagedValue}
                min={1}
                max={10}
                steps={[1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9, 10]}
                ceiling={2}
                marker={{ value: 2, label: "Normal: 2 MB/s" }}
                ceilingHint="Can’t be more than your normal 2 MB/s."
                scrollRef={createRef()}
                onChange={async () => {}}
                onCommit={(value) => commits.push(value)}
            />
        );
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(view(1));
        });
        const mounted = renderer!;
        const adjust = (actionName: string) =>
            act(async () =>
                adjustable(mounted).props.onAccessibilityAction({
                    nativeEvent: { actionName },
                }),
            );
        await adjust("increment");
        expect(commits).toEqual([1.5]);
        await act(async () => mounted.update(view(1.5)));
        await adjust("increment");
        expect(commits).toEqual([1.5, 2]);
        await act(async () => mounted.update(view(2)));
        expect(announce).not.toHaveBeenCalled();
        await adjust("increment");
        expect(commits).toEqual([1.5, 2]);
        expect(announce).toHaveBeenCalledWith(
            "Can’t be more than your normal 2 MB/s.",
        );
        expect(hasTestID(mounted, "qh-ceiling-hint")).toBe(true);
        expect(adjustable(mounted).props.accessibilityValue).toMatchObject({
            max: 2,
            now: 2,
            text: "Up to 2 MB/s, Normal: 2 MB/s",
        });
        await adjust("decrement");
        expect(commits).toEqual([1.5, 2, 1.5]);
        announce.mockRestore();
        await act(async () => mounted.unmount());
    });

    test("step ticks: one light haptic per step change while dragging", async () => {
        const Haptics = jest.requireMock("expo-haptics") as {
            selectionAsync: jest.Mock;
        };
        Haptics.selectionAsync.mockClear();
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(
                <EditableNumberSlider
                    testID="qh"
                    layout="stacked"
                    label="Public peers"
                    originalValue={1}
                    stagedValue={1}
                    min={1}
                    max={25}
                    scrollRef={createRef()}
                    onChange={async () => {}}
                />,
            );
        });
        const mounted = renderer!;
        await act(async () => {
            layoutTrack(mounted);
            // Let the derived geometry (frame-scheduled) follow the layout.
            jest.advanceTimersByTime(50);
        });
        const gesture = () =>
            mounted.root.findByType(GestureDetector).props.gesture;
        await act(async () => {
            gesture().handlers.onStart({});
            gesture().handlers.onUpdate({ translationX: 2 }); // same step
            gesture().handlers.onUpdate({ translationX: 10 }); // step 2
            gesture().handlers.onUpdate({ translationX: 12 }); // still 2
            gesture().handlers.onUpdate({ translationX: 30 }); // step 4
            jest.advanceTimersByTime(50);
        });
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);
        await act(async () => mounted.unmount());
    });
    const plainSlider = (onChange: (value: number) => void = () => {}) => (
        <EditableNumberSlider
            testID="qh"
            layout="stacked"
            label="Public peers"
            originalValue={1}
            stagedValue={1}
            min={1}
            max={25}
            scrollRef={createRef()}
            onChange={async (value) => onChange(value)}
        />
    );
    async function mountLaidOut(element: React.ReactElement) {
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(element);
        });
        const mounted = renderer!;
        await act(async () => {
            layoutTrack(mounted);
            jest.advanceTimersByTime(50);
        });
        const gesture = () =>
            mounted.root.findByType(GestureDetector).props.gesture;
        return { mounted, gesture };
    }

    test("onChange fires only when the step changes, not on every drag event", async () => {
        const changes: number[] = [];
        const { mounted, gesture } = await mountLaidOut(
            plainSlider((value) => changes.push(value)),
        );
        await act(async () => {
            gesture().handlers.onStart({});
            // 240 px usable, 10 px per step: 2, 4, 6 px stay on step 1.
            for (const translationX of [2, 4, 6, 10, 11, 12, 14, 30, 31])
                gesture().handlers.onUpdate({ translationX });
            jest.advanceTimersByTime(50);
        });
        expect(changes).toEqual([2, 4]);
        await act(async () => mounted.unmount());
    });

    test("no step ticks on the web", async () => {
        const Haptics = jest.requireMock("expo-haptics") as {
            selectionAsync: jest.Mock;
        };
        Haptics.selectionAsync.mockClear();
        const os = jest.replaceProperty(Platform, "OS", "web");
        try {
            const { mounted, gesture } = await mountLaidOut(plainSlider());
            await act(async () => {
                gesture().handlers.onStart({});
                gesture().handlers.onUpdate({ translationX: 10 });
                gesture().handlers.onUpdate({ translationX: 30 });
                jest.advanceTimersByTime(50);
            });
            expect(Haptics.selectionAsync).not.toHaveBeenCalled();
            await act(async () => mounted.unmount());
        } finally {
            os.restore();
        }
    });

    test("step dots show while the thumb is held and hide on release", async () => {
        const { mounted, gesture } = await mountLaidOut(plainSlider());
        const dots = () =>
            mounted.root.find(
                (node) =>
                    node.props.testID === "qh-dots" &&
                    node.props.jestAnimatedStyle !== undefined,
            );
        // Before the first change the jest style holds the initial (already
        // finished) timing object; read its current value.
        const opacity = () => {
            const value = getAnimatedStyle(dots() as never).opacity as
                | number
                | { current: number; finished?: boolean };
            return typeof value === "number" ? value : value.current;
        };
        // One dot per peer value on a 260 px track.
        expect(
            dots().findAll(
                (node) =>
                    typeof node.type === "string" &&
                    node.props.style?.width === 4,
            ).length,
        ).toBe(25);
        await act(async () => {
            jest.advanceTimersByTime(300);
        });
        expect(opacity()).toBe(0);
        await act(async () => {
            gesture().handlers.onStart({});
            jest.advanceTimersByTime(300);
        });
        expect(opacity()).toBe(1);
        await act(async () => {
            gesture().handlers.onEnd({}, true);
            gesture().handlers.onFinalize({});
            jest.advanceTimersByTime(300);
        });
        expect(opacity()).toBe(0);
        await act(async () => mounted.unmount());
    });
});
