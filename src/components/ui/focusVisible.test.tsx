import { Platform, Pressable, type ViewStyle } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { isFocusVisible } from "@/src/components/ui/focusVisible";

/** A DOM-like focus target whose `:focus-visible` match the test controls. */
function focusTarget(visible: boolean) {
    return {
        matches: (selector: string) => {
            if (selector !== ":focus-visible")
                throw new Error(`unexpected selector ${selector}`);
            return visible;
        },
    };
}

const KEYBOARD_FOCUS = { target: focusTarget(true) };
const POINTER_FOCUS = { target: focusTarget(false) };

function withPlatform(os: typeof Platform.OS, run: () => Promise<void>) {
    return async () => {
        const original = Platform.OS;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
        try {
            await run();
        } finally {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: original,
            });
        }
    };
}

function Control() {
    const { focusStyle, hovered, ...interaction } =
        useControlInteraction("#123456");
    return (
        <Pressable
            testID="control"
            {...interaction}
            style={[{ opacity: hovered ? 1 : 0.5 }, focusStyle]}
        />
    );
}

async function renderControl(): Promise<ReactTestRenderer> {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Control />);
    });
    if (!renderer) throw new Error("control did not render");
    return renderer;
}

function control(renderer: ReactTestRenderer) {
    // The outermost match is the Pressable itself (its host view repeats the testID).
    const [pressable] = renderer.root.findAllByProps({ testID: "control" });
    if (!pressable) throw new Error("control missing");
    return pressable;
}

function ring(renderer: ReactTestRenderer): ViewStyle {
    const [, focusStyle] = control(renderer).props.style as [
        ViewStyle,
        ViewStyle,
    ];
    return focusStyle;
}

const RING: ViewStyle = {
    outlineWidth: 2,
    outlineColor: "#123456",
    outlineStyle: "solid",
    outlineOffset: 2,
};

describe("isFocusVisible", () => {
    test("follows the target's :focus-visible match", () => {
        expect(isFocusVisible(focusTarget(true))).toBe(true);
        expect(isFocusVisible(focusTarget(false))).toBe(false);
    });

    test("treats focus it cannot check as visible, so the ring is never lost", () => {
        expect(isFocusVisible(undefined)).toBe(true);
        expect(isFocusVisible(42)).toBe(true);
        expect(isFocusVisible({})).toBe(true);
        expect(
            isFocusVisible({
                matches: () => {
                    throw new SyntaxError("unsupported selector");
                },
            }),
        ).toBe(true);
    });
});

describe("useControlInteraction on web", () => {
    test(
        "keyboard focus paints the ring and blur clears it",
        withPlatform("web", async () => {
            const renderer = await renderControl();
            expect(ring(renderer)).toEqual({});
            await act(async () =>
                control(renderer).props.onFocus(KEYBOARD_FOCUS),
            );
            expect(ring(renderer)).toEqual(RING);
            await act(async () => control(renderer).props.onBlur());
            expect(ring(renderer)).toEqual({});
            await act(async () => renderer.unmount());
        }),
    );

    test(
        "a mouse click or touch tap focuses without painting the ring",
        withPlatform("web", async () => {
            const renderer = await renderControl();
            await act(async () =>
                control(renderer).props.onFocus(POINTER_FOCUS),
            );
            expect(ring(renderer)).toEqual({});
            // Moving on with the keyboard focuses the next control visibly.
            await act(async () => control(renderer).props.onBlur());
            await act(async () =>
                control(renderer).props.onFocus(KEYBOARD_FOCUS),
            );
            expect(ring(renderer)).toEqual(RING);
            // A later pointer focus does not inherit the previous ring.
            await act(async () => control(renderer).props.onBlur());
            await act(async () =>
                control(renderer).props.onFocus(POINTER_FOCUS),
            );
            expect(ring(renderer)).toEqual({});
            await act(async () => renderer.unmount());
        }),
    );
});

test(
    "native never paints the web ring, whatever the focus source",
    withPlatform("android", async () => {
        const renderer = await renderControl();
        await act(async () => control(renderer).props.onFocus(KEYBOARD_FOCUS));
        expect(ring(renderer)).toEqual({});
        await act(async () => control(renderer).props.onFocus(POINTER_FOCUS));
        expect(ring(renderer)).toEqual({});
        await act(async () => renderer.unmount());
    }),
);
