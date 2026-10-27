import React from "react";
import { Animated, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS } from "@/src/appearance/appSkins";
import { SegmentedControl } from "@/src/components/ui/SegmentedControl";
import {
    SEGMENTED_CONTROL_GEOMETRY,
    SEGMENTED_CONTROL_SLIDE_MS,
    segmentedControlHitSlop,
} from "@/src/components/ui/segmentedControlProps";
import { useReducedMotionPreference } from "@/src/hooks";

jest.mock("@/src/hooks", () => ({
    useReducedMotionPreference: jest.fn(() => false),
}));

const OPTIONS = [
    { value: "48h", label: "48h", testID: "window-48h" },
    { value: "7d", label: "7d", testID: "window-7d" },
    { value: "30d", label: "30d", testID: "window-30d", disabled: true },
] as const;

type Window = (typeof OPTIONS)[number]["value"];

const mounted: ReactTestRenderer[] = [];
afterEach(async () => {
    await act(async () => mounted.splice(0).forEach((r) => r.unmount()));
    jest.restoreAllMocks();
    (useReducedMotionPreference as jest.Mock).mockReturnValue(false);
});

async function render(element: React.ReactElement) {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(element);
    });
    if (!renderer) throw new Error("not mounted");
    mounted.push(renderer);
    return renderer;
}

function Control({
    value,
    onChange = () => {},
    size,
    skinId = "current",
}: {
    value: Window;
    onChange?: (value: Window) => void;
    size?: "default" | "small";
    skinId?: "current" | "classic-dark";
}) {
    return (
        <AppSkinPreview skinId={skinId}>
            <SegmentedControl
                testID="window"
                label="Period"
                options={OPTIONS}
                value={value}
                onChange={onChange}
                size={size}
            />
        </AppSkinPreview>
    );
}

async function layout(renderer: ReactTestRenderer, width: number) {
    const group = renderer.root.find(
        (node) =>
            node.props.testID === "window" &&
            typeof node.props.onLayout === "function",
    );
    await act(async () =>
        group.props.onLayout({ nativeEvent: { layout: { width } } }),
    );
}

function styleOf(node: { props: { style?: unknown } }) {
    return Object.assign(
        {},
        ...[node.props.style].flat(Infinity as 1).filter(Boolean),
    ) as Record<string, unknown>;
}

test.each(["current", "classic-dark"] as const)(
    "%s skin paints the connected glass track, thumb and option labels",
    async (skinId) => {
        const paint = APP_SKINS[skinId].segmentedControl;
        const renderer = await render(<Control value="7d" skinId={skinId} />);
        await layout(renderer, 328);
        const thumb = renderer.root.find(
            (node) =>
                node.props.testID === "window-thumb" &&
                typeof node.type !== "string",
        );
        const thumbStyle = styleOf(thumb);
        expect(thumbStyle.backgroundColor).toBe(paint.thumbSurface);
        expect(thumbStyle.boxShadow).toBe(`0px 2px 6px ${paint.thumbShadow}`);
        expect(thumbStyle.width).toBe((328 - 8) / 3);
        const track = renderer.root.find(
            (node) =>
                styleOf(node).borderColor === paint.trackBorder &&
                typeof node.type !== "string",
        );
        expect(styleOf(track)).toMatchObject({
            height: 40,
            borderRadius: 12,
            borderWidth: 1,
            backgroundColor: paint.trackSurface,
        });
        const labels = renderer.root
            .findAllByType(Text)
            .map((text) => styleOf(text));
        expect(labels.map((label) => label.color)).toEqual([
            paint.idleText,
            paint.selectedText,
            paint.disabledText,
        ]);
        expect(labels.map((label) => label.fontFamily)).toEqual([
            "JuraMedium",
            "JuraBold",
            "JuraMedium",
        ]);
        expect(labels.every((label) => label.color !== "#FFFFFF")).toBe(true);
    },
);

test("radios expose state, test IDs and 44pt targets at both sizes", async () => {
    const changes: string[] = [];
    for (const size of ["default", "small"] as const) {
        const renderer = await render(
            <Control
                value="48h"
                size={size}
                onChange={(next) => changes.push(next)}
            />,
        );
        const radios = renderer.root.findAll(
            (node) =>
                node.props.accessibilityRole === "radio" &&
                typeof node.props.onPress === "function",
            { deep: false },
        );
        expect(radios.map((radio) => radio.props.testID)).toEqual([
            "window-48h",
            "window-7d",
            "window-30d",
        ]);
        expect(radios[0].props.accessibilityState).toEqual({
            checked: true,
            disabled: false,
        });
        expect(radios[2].props.accessibilityState.disabled).toBe(true);
        for (const radio of radios) {
            expect(styleOf(radio).minHeight).toBeGreaterThanOrEqual(44);
        }
        await act(async () => {
            radios[1].props.onPress();
            radios[2].props.onPress();
        });
        const visualHeight = SEGMENTED_CONTROL_GEOMETRY[size].height;
        expect(visualHeight).toBe(size === "small" ? 32 : 40);
        expect(segmentedControlHitSlop(size)).toBe(size === "small" ? 10 : 6);
    }
    expect(changes).toEqual(["7d", "7d"]);
});

test("selection slides the thumb for 200ms, instantly with Reduce Motion", async () => {
    const timing = jest.spyOn(Animated, "timing");
    const renderer = await render(<Control value="48h" />);
    await layout(renderer, 300);
    await act(async () => renderer.update(<Control value="7d" />));
    expect(timing).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
            toValue: 1,
            duration: SEGMENTED_CONTROL_SLIDE_MS,
        }),
    );

    timing.mockClear();
    (useReducedMotionPreference as jest.Mock).mockReturnValue(true);
    await act(async () => renderer.update(<Control value="48h" />));
    expect(timing).not.toHaveBeenCalled();
});
