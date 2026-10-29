import { router } from "expo-router";
import React from "react";
import {
    Animated,
    BackHandler,
    Modal,
    Platform,
    StyleSheet,
    Text,
} from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { apcaLc, over, parseColor } from "@/src/appearance/apcaContrast";
import { APP_SKINS } from "@/src/appearance/appSkins";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import {
    BUTTON_HOVER_ALPHA,
    BUTTON_LABEL_FONT,
    BUTTON_PRESS_ALPHA,
    Button,
} from "@/src/components/ui/Button";
import { GlassSurface } from "@/src/components/ui/GlassSurface";
import { ListRow } from "@/src/components/ui/ListRow";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import { SegmentedControl } from "@/src/components/ui/SegmentedControl";
import {
    ToastProvider,
    useToast,
    useToastHold,
} from "@/src/components/ui/Toast";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";

const mounted: ReactTestRenderer[] = [];
// Public router boundary: native-navigation's ESM UI is not needed by these component tests.
jest.mock("expo-router", () => ({
    router: { canGoBack: jest.fn(), back: jest.fn(), replace: jest.fn() },
}));
function controls(renderer: ReactTestRenderer) {
    return renderer.root.findAll(
        (node) =>
            ["button", "radio"].includes(node.props.accessibilityRole) &&
            typeof node.props.onPress === "function",
        { deep: false },
    );
}
async function render(children: React.ReactElement) {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(children);
    });
    if (!renderer) throw new Error("UI test did not mount");
    mounted.push(renderer);
    return renderer;
}
afterEach(async () => {
    await act(async () =>
        mounted.splice(0).forEach((renderer) => renderer.unmount()),
    );
    jest.useRealTimers();
});

test.each(["primary", "secondary", "destructive", "ghost"] as const)(
    "%s button exposes disabled/loading state and blocks duplicate actions",
    async (variant) => {
        const actions: string[] = [];
        const renderer = await render(
            <Button
                variant={variant}
                label="Save"
                onPress={() => actions.push("save")}
            />,
        );
        const button = () => controls(renderer)[0];
        expect(button().props.accessibilityRole).toBe("button");
        expect(button().props.accessibilityLabel).toBe("Save");
        await act(async () => button().props.onPress());
        expect(actions).toEqual(["save"]);
        for (const state of ["disabled", "loading"] as const) {
            await act(async () =>
                renderer.update(
                    <Button
                        variant={variant}
                        label="Save"
                        disabled={state === "disabled"}
                        loading={state === "loading"}
                        onPress={() => actions.push("duplicate")}
                    />,
                ),
            );
            expect(button().props.accessibilityState).toEqual({
                disabled: true,
                busy: state === "loading",
            });
            await act(async () => button().props.onPress());
            expect(actions).toEqual(["save"]);
        }
    },
);

test.each(["current", "classic-dark"] as const)(
    "headers, surfaces, rows and radio selection use %s paint and roles",
    async (skinId) => {
        const selections: string[] = [];
        const renderer = await render(
            <AppSkinPreview skinId={skinId}>
                <ScreenHeader title="Title" />
                <GlassSurface testID="glass">
                    <ListRow label="Static" value="Value" />
                    <ListRow
                        label="Action"
                        onPress={() => selections.push("row")}
                    />
                </GlassSurface>
                <SegmentedControl
                    label="Period"
                    options={[
                        { value: "first", label: "First" },
                        { value: "second", label: "Second" },
                        { value: "blocked", label: "Blocked", disabled: true },
                    ]}
                    value="first"
                    onChange={(value) => selections.push(value)}
                />
            </AppSkinPreview>,
        );
        expect(
            renderer.root.findByProps({ accessibilityRole: "header" }).props
                .children,
        ).toBe("Title");
        expect(
            renderer.root.findByProps({
                testID: "glass",
                style: renderer.root.findAllByProps({ testID: "glass" })[1]
                    .props.style,
            }).props.style[0].backgroundColor,
        ).toBe(APP_SKINS[skinId].panelSurface);
        const buttons = controls(renderer);
        expect(buttons.map((button) => button.props.accessibilityRole)).toEqual(
            ["button", "radio", "radio", "radio"],
        );
        expect(buttons[1].props.accessibilityState.checked).toBe(true);
        expect(buttons[3].props.accessibilityState.disabled).toBe(true);
        await act(async () => {
            buttons[0].props.onPress();
            buttons[2].props.onPress();
            buttons[3].props.onPress();
        });
        expect(selections).toEqual(["row", "second"]);
    },
);

function ToastControls() {
    const { showToast, dismissToast } = useToast();
    return (
        <>
            <Button
                label="Short"
                onPress={() => showToast("Short message", { durationMs: -1 })}
            />
            <Button
                label="Long"
                onPress={() => showToast("Long message", { durationMs: 1e20 })}
            />
            <Button label="Dismiss" onPress={dismissToast} />
        </>
    );
}

test.each(["web", "android"] as const)(
    "toast uses a platform-appropriate animation driver on %s",
    async (os) => {
        jest.useFakeTimers();
        const original = Platform.OS;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
        const timing = jest.spyOn(Animated, "timing");
        try {
            const renderer = await render(
                <ToastProvider>
                    <ToastControls />
                </ToastProvider>,
            );
            await act(async () => controls(renderer)[0].props.onPress());
            expect(timing).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    duration: 200,
                    useNativeDriver: os !== "web",
                }),
            );
            await act(async () => controls(renderer)[2].props.onPress());
            expect(timing).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    duration: 150,
                    useNativeDriver: os !== "web",
                }),
            );
        } finally {
            timing.mockRestore();
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: original,
            });
        }
    },
);

test("toast defaults to 4 seconds or 6 seconds with an action, then exits over 150ms", async () => {
    jest.useFakeTimers();
    const action = jest.fn();
    function FeatureActions() {
        const { showToast } = useToast();
        return (
            <>
                <Button label="Standard" onPress={() => showToast("Saved")} />
                <Button
                    label="Action"
                    onPress={() =>
                        showToast("Updated", {
                            action: { label: "Undo", onPress: action },
                        })
                    }
                />
            </>
        );
    }
    const renderer = await render(
        <ToastProvider>
            <FeatureActions />
        </ToastProvider>,
    );
    const messages = () =>
        renderer.root.findAllByType(Text).map((node) => node.props.children);
    await act(async () => controls(renderer)[0].props.onPress());
    await act(async () => jest.advanceTimersByTime(3999));
    expect(messages()).toContain("Saved");
    await act(async () => jest.advanceTimersByTime(1));
    expect(messages()).toContain("Saved");
    await act(async () => jest.advanceTimersByTime(150));
    expect(messages()).not.toContain("Saved");
    await act(async () => controls(renderer)[1].props.onPress());
    await act(async () => jest.advanceTimersByTime(5999));
    expect(messages()).toContain("Updated");
    await act(async () => controls(renderer)[2].props.onPress());
    expect(action).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(150));
    expect(messages()).not.toContain("Updated");
});

test("toast bounds timers, replaces messages, respects clearance and cleans up", async () => {
    jest.useFakeTimers();
    const renderer = await render(
        <NavigationClearanceProvider bottom={123}>
            <ToastProvider>
                <ToastControls />
            </ToastProvider>
        </NavigationClearanceProvider>,
    );
    const buttons = controls(renderer);
    const messages = () =>
        renderer.root.findAllByType(Text).map((text) => text.props.children);
    await act(async () => buttons[0].props.onPress());
    expect(messages()).toContain("Short message");
    const region = renderer.root.findByProps({ testID: "toast-region" });
    expect(region.props.accessibilityLiveRegion).toBe("polite");
    expect(region.props.style.bottom).toBe(123);
    await act(async () => jest.advanceTimersByTime(1999));
    expect(messages()).toContain("Short message");
    await act(async () => buttons[1].props.onPress());
    await act(async () => jest.advanceTimersByTime(9999));
    expect(messages()).toContain("Long message");
    expect(messages()).not.toContain("Short message");
    await act(async () => jest.advanceTimersByTime(1));
    await act(async () => jest.advanceTimersByTime(150));
    expect(messages()).not.toContain("Long message");
    await act(async () => buttons[0].props.onPress());
    await act(async () => buttons[2].props.onPress());
    await act(async () => jest.advanceTimersByTime(150));
    expect(messages()).not.toContain("Short message");
    // Observe resource release, not unrelated React Native preset microtasks.
    const scheduled = jest.spyOn(global, "setTimeout");
    const cleared = jest.spyOn(global, "clearTimeout");
    await act(async () => buttons[1].props.onPress());
    const timerIndex = scheduled.mock.calls.findIndex(
        ([, duration]) => duration === 10000,
    );
    expect(timerIndex).toBeGreaterThanOrEqual(0);
    const timer = scheduled.mock.results[timerIndex].value;
    await act(async () => renderer.unmount());
    expect(cleared).toHaveBeenCalledWith(timer);
    scheduled.mockRestore();
    cleared.mockRestore();
});

test.each([true, false])(
    "ScreenHeader uses public router history or fallback (%s)",
    async (canGoBack) => {
        jest.mocked(router.canGoBack).mockReturnValue(canGoBack);
        jest.mocked(router.back).mockClear();
        jest.mocked(router.replace).mockClear();
        const renderer = await render(
            <ScreenHeader
                title="Account"
                back={{ label: "Settings", fallbackHref: "/settings" }}
            />,
        );
        await act(async () => controls(renderer)[0].props.onPress());
        expect(router.back).toHaveBeenCalledTimes(canGoBack ? 1 : 0);
        if (!canGoBack)
            expect(router.replace).toHaveBeenCalledWith("/settings");
    },
);

test.each(["current", "classic-dark"] as const)(
    "disabled primary is distinct from secondary in %s",
    async (skinId) => {
        const renderer = await render(
            <AppSkinPreview skinId={skinId}>
                <Button label="Disabled" disabled onPress={() => {}} />
                <Button
                    label="Secondary"
                    variant="secondary"
                    onPress={() => {}}
                />
            </AppSkinPreview>,
        );
        const [disabled, secondary] = controls(renderer);
        const disabledStyle = disabled.props.style({ pressed: false })[0];
        const secondaryStyle = secondary.props.style({ pressed: false })[0];
        expect(disabledStyle.backgroundColor).not.toBe(
            secondaryStyle.backgroundColor,
        );
        expect(disabledStyle.borderStyle).toBe("dashed");
        expect(renderer.root.findAllByType(Text)[0].props.style[1].color).toBe(
            APP_SKINS[skinId].text,
        );
    },
);

test.each(["current", "classic-dark"] as const)(
    "%s primary is the Figma Button primary with a visible hover/press wash",
    async (skinId) => {
        const skin = APP_SKINS[skinId];
        const renderer = await render(
            <AppSkinPreview skinId={skinId}>
                <Button label="Continue" testID="primary" onPress={() => {}} />
            </AppSkinPreview>,
        );
        const button = () => controls(renderer)[0];
        const style = () =>
            StyleSheet.flatten(button().props.style({ pressed: false }));
        const label = () =>
            StyleSheet.flatten(renderer.root.findByType(Text).props.style);
        expect(style()).toMatchObject({
            backgroundColor: skin.home.actionPrimary,
            borderRadius: 12,
            borderWidth: 0,
            minHeight: 48,
        });
        expect(label()).toEqual({
            ...BUTTON_LABEL_FONT,
            color: skin.home.onActionPrimary,
        });
        const fill = parseColor(skin.home.actionPrimary).rgb;
        const ink = parseColor(skin.home.onActionPrimary).rgb;
        expect(apcaLc(ink, fill)).toBeGreaterThan(85);
        // State layer: label colour at 8% (hover) / 12% (press) over the
        // fill; idle has none. Must change the fill visibly on both skins.
        const layers = () =>
            renderer.root
                .findAll(
                    (node) =>
                        node.props.pointerEvents === "none" &&
                        node.props.style?.position === "absolute",
                )
                .map((node) => node.props.style.backgroundColor);
        expect(layers()).toEqual([]);
        await act(async () => button().props.onHoverIn());
        const [hover] = layers();
        expect(parseColor(hover).alpha).toBe(BUTTON_HOVER_ALPHA);
        expect(style().borderWidth).toBe(0);
        await act(async () => button().props.onHoverOut());
        // Pressed is Pressable-internal: render its children for that state.
        const pressedRenderer = await render(
            <AppSkinPreview skinId={skinId}>
                {button().props.children({ pressed: true, hovered: false })}
            </AppSkinPreview>,
        );
        const pressedLayer = pressedRenderer.root.find(
            (node) => node.props.pointerEvents === "none",
        ).props.style.backgroundColor;
        expect(parseColor(pressedLayer).alpha).toBe(BUTTON_PRESS_ALPHA);
        for (const wash of [hover, pressedLayer]) {
            const washed = over(wash, fill);
            expect(
                Math.max(...washed.map((channel, i) => channel - fill[i])),
            ).toBeGreaterThanOrEqual(10);
            expect(apcaLc(ink, washed)).toBeGreaterThan(75);
        }
    },
);

test.each(["current", "classic-dark"] as const)(
    "%s disabled and loading primary stay readable (Lc ≥ 30) and distinct from enabled",
    async (skinId) => {
        const skin = APP_SKINS[skinId];
        const renderer = await render(
            <AppSkinPreview skinId={skinId}>
                <Button label="Disabled" disabled onPress={() => {}} />
                <Button label="Loading" loading onPress={() => {}} />
            </AppSkinPreview>,
        );
        for (const [index, button] of controls(renderer).entries()) {
            const style = StyleSheet.flatten(
                button.props.style({ pressed: false }),
            );
            const text = StyleSheet.flatten(
                renderer.root.findAllByType(Text)[index].props.style,
            );
            expect(style.backgroundColor).toBe(skin.disabledPrimarySurface);
            expect(style.backgroundColor).not.toBe(skin.home.actionPrimary);
            expect(style.borderWidth).toBe(1);
            expect(
                apcaLc(
                    parseColor(text.color).rgb,
                    parseColor(style.backgroundColor).rgb,
                ),
            ).toBeGreaterThanOrEqual(30);
        }
    },
);

function ModalControls() {
    const modal = useModal();
    return (
        <>
            <Text testID="modal-open">{String(modal.isOpen)}</Text>
            <Button
                label="Open"
                onPress={() =>
                    modal.openModal(<Text>Pending</Text>, {
                        dismissible: false,
                    })
                }
            />
            <Button label="Scrim" onPress={modal.closeModal} />
            <Button label="Pop" onPress={modal.popModal} />
            <Button label="Complete" onPress={modal.completeModal} />
            <Button
                label="Ordinary"
                onPress={() => modal.openModal(<Text>Ordinary</Text>)}
            />
        </>
    );
}

test("nondismissible modal ignores ordinary close, pop and native request-close, but completion releases it", async () => {
    const renderer = await render(
        <ModalProvider>
            <ModalControls />
            <ModalHost />
        </ModalProvider>,
    );
    const buttons = controls(renderer);
    const isOpen = () =>
        renderer.root.findByProps({ testID: "modal-open" }).props.children;
    await act(async () => buttons[0].props.onPress());
    await act(async () => {
        buttons[1].props.onPress();
        buttons[2].props.onPress();
        renderer.root.findByType(Modal).props.onRequestClose();
    });
    expect(isOpen()).toBe("true");
    await act(async () => buttons[3].props.onPress());
    expect(isOpen()).toBe("false");
    await act(async () => buttons[4].props.onPress());
    await act(async () => buttons[1].props.onPress());
    expect(isOpen()).toBe("false");
});

test("Android modal consumes hardware Back without dismissing a pending action", async () => {
    const platform = Platform.OS;
    const subscribed = jest.spyOn(BackHandler, "addEventListener");
    Object.defineProperty(Platform, "OS", {
        value: "android",
        configurable: true,
    });
    try {
        const renderer = await render(
            <ModalProvider>
                <ModalControls />
                <ModalHost />
            </ModalProvider>,
        );
        await act(async () => controls(renderer)[0].props.onPress());
        const registration = subscribed.mock.calls.find(
            ([event]) => event === "hardwareBackPress",
        );
        if (!registration)
            throw new Error("Modal hardware Back listener was not registered");
        expect(
            registration[1]({ type: "hardwareBackPress", timeStamp: 0 }),
        ).toBe(true);
        expect(
            renderer.root.findByProps({ testID: "modal-open" }).props.children,
        ).toBe("true");
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
        await act(async () => renderer.unmount());
    } finally {
        Object.defineProperty(Platform, "OS", {
            value: platform,
            configurable: true,
        });
        subscribed.mockRestore();
    }
});

test.each(["current", "classic-dark"] as const)(
    "destructive is the Danger outline with opaque danger text in %s, also while loading",
    async (skinId) => {
        const renderer = await render(
            <AppSkinPreview skinId={skinId}>
                <Button
                    label="Delete"
                    variant="destructive"
                    onPress={() => {}}
                />
            </AppSkinPreview>,
        );
        const danger = APP_SKINS[skinId].home.errorText;
        const paint = () => {
            const [button] = controls(renderer);
            return {
                style: button.props.style({ pressed: false })[0],
                text: renderer.root.findAllByType(Text)[0].props.style[1].color,
            };
        };
        expect(paint().style).toMatchObject({
            backgroundColor: "transparent",
            borderColor: danger,
            borderWidth: 1.5,
            borderRadius: 12,
            minHeight: 48,
        });
        expect(paint().text).toBe(danger);
        await act(async () =>
            renderer.update(
                <AppSkinPreview skinId={skinId}>
                    <Button
                        label="Delete"
                        variant="destructive"
                        loading
                        onPress={() => {}}
                    />
                </AppSkinPreview>,
            ),
        );
        expect(paint().style.borderColor).toBe(danger);
        expect(paint().text).toBe(danger);
    },
);

test.each([true, false])(
    "ScreenHeader subpage back row is one labelled 44px control using router history or fallback (%s)",
    async (canGoBack) => {
        jest.mocked(router.canGoBack).mockReturnValue(canGoBack);
        jest.mocked(router.back).mockClear();
        jest.mocked(router.replace).mockClear();
        const renderer = await render(
            <AppSkinPreview skinId="current">
                <ScreenHeader
                    variant="subpage"
                    title="Station name"
                    back={{
                        label: "Settings",
                        accessibilityLabel: "Back to Settings",
                        fallbackHref: "/settings",
                        testID: "station-name-back",
                    }}
                />
            </AppSkinPreview>,
        );
        const [back] = controls(renderer);
        expect(back.props.testID).toBe("station-name-back");
        expect(back.props.accessibilityLabel).toBe("Back to Settings");
        expect(back.props.style({ pressed: false })[0].minHeight).toBe(44);
        const texts = renderer.root
            .findAllByType(Text)
            .map((node) => node.props.children);
        expect(texts).toEqual(["Settings", "Station name"]);
        expect(
            renderer.root.findByProps({ accessibilityRole: "header" }).props
                .style.color,
        ).toBe(APP_SKINS.current.home.text);
        await act(async () => back.props.onPress());
        expect(router.back).toHaveBeenCalledTimes(canGoBack ? 1 : 0);
        if (!canGoBack)
            expect(router.replace).toHaveBeenCalledWith("/settings");
    },
);

test.each(["current", "classic-dark"] as const)(
    "error toasts show an alert glyph in the danger token and announce assertively in %s; success stays the default",
    async (skinId) => {
        jest.useFakeTimers();
        function Actions() {
            const { showToast } = useToast();
            return (
                <>
                    <Button label="Ok" onPress={() => showToast("Saved")} />
                    <Button
                        label="Fail"
                        onPress={() =>
                            showToast("Couldn’t send", {
                                tone: "error",
                                action: {
                                    label: "Try again",
                                    onPress: () => {},
                                },
                            })
                        }
                    />
                </>
            );
        }
        const renderer = await render(
            <AppSkinPreview skinId={skinId}>
                <ToastProvider>
                    <Actions />
                </ToastProvider>
            </AppSkinPreview>,
        );
        const message = () =>
            renderer.root.findAll(
                (node) =>
                    node.props.testID === "toast-message" &&
                    typeof node.type === "string",
            )[0] ??
            renderer.root.findAll(
                (node) => node.props.testID === "toast-message",
            )[0];
        const has = (testID: string) =>
            renderer.root.findAll((node) => node.props.testID === testID)
                .length > 0;
        await act(async () => controls(renderer)[0].props.onPress());
        expect(has("toast-success-glyph")).toBe(true);
        expect(has("toast-error-glyph")).toBe(false);
        expect(message().props.role).toBeUndefined();
        // A confirmation is announced by the polite status region.
        expect(
            renderer.root
                .findAll((node) => node.props.testID === "toast-region")[0]
                .findAll((node) => node.props.testID === "toast-message")
                .length,
        ).toBeGreaterThan(0);
        await act(async () => controls(renderer)[1].props.onPress());
        expect(has("toast-error-glyph")).toBe(true);
        expect(has("toast-success-glyph")).toBe(false);
        expect(message().props.role).toBe("alert");
        expect(message().props.accessibilityLiveRegion).toBe("assertive");
        // One live region per tone, never nested (finding): the alert
        // is outside the polite status region, which is then empty.
        const region = (testID: string) =>
            renderer.root.findAll(
                (node) =>
                    node.props.testID === testID &&
                    typeof node.type === "string",
            )[0] ??
            renderer.root.findAll((node) => node.props.testID === testID)[0];
        const holds = (testID: string) =>
            region(testID).findAll(
                (node) => node.props.testID === "toast-message",
            ).length > 0;
        expect(holds("toast-region")).toBe(false);
        expect(holds("toast-alert-region")).toBe(true);
        expect(region("toast-alert-region").props.role).toBeUndefined();
        expect(
            region("toast-alert-region").props.accessibilityLiveRegion,
        ).toBeUndefined();
        const glyph = renderer.root
            .findAllByType(Text)
            .find((node) => node.props.children === "!");
        expect(glyph?.props.style.color).toBe(APP_SKINS[skinId].home.errorText);
    },
);

test("toasts wait while held (Home tour visible) and show when the hold ends", async () => {
    jest.useFakeTimers();
    function Holder({ active }: { active: boolean }) {
        useToastHold(active);
        return null;
    }
    function FeatureActions() {
        const { showToast } = useToast();
        return (
            <>
                <Button
                    label="Show first"
                    onPress={() => showToast("Before")}
                />
                <Button
                    label="Show second"
                    onPress={() => showToast("Conduit Cloud is on")}
                />
            </>
        );
    }
    const tree = (active: boolean) => (
        <ToastProvider>
            <Holder active={active} />
            <FeatureActions />
        </ToastProvider>
    );
    const renderer = await render(tree(false));
    const messages = () =>
        renderer.root.findAllByType(Text).map((node) => node.props.children);

    // A toast already up when the tour appears is dismissed.
    await act(async () => controls(renderer)[0].props.onPress());
    expect(messages()).toContain("Before");
    await act(async () => renderer.update(tree(true)));
    await act(async () => jest.advanceTimersByTime(150));
    expect(messages()).not.toContain("Before");

    // Requested during the tour: held, not shown...
    await act(async () => controls(renderer)[1].props.onPress());
    await act(async () => jest.advanceTimersByTime(5000));
    expect(messages()).not.toContain("Conduit Cloud is on");

    // ...then shown once the tour ends, for its full duration.
    await act(async () => renderer.update(tree(false)));
    expect(messages()).toContain("Conduit Cloud is on");
    await act(async () => jest.advanceTimersByTime(3999));
    expect(messages()).toContain("Conduit Cloud is on");
});
