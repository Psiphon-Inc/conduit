import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { APP_SKINS } from "@/src/appearance/appSkins";
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import {
    appStackRouteNames,
    isNavigationTabRoot,
    isNavigationVisible,
    navigationTabForPath,
    planTabSwitch,
} from "@/src/components/nav/navigationPolicy";

jest.mock("@/src/hooks", () => ({
    useReducedMotionPreference: () => mockReduced,
}));
jest.mock("react-i18next", () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("expo-blur", () => ({
    BlurView: "BlurView",
    BlurTargetView: "BlurTargetView",
}));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
    __esModule: true,
    default: () => ({
        width: mockViewportWidth,
        height: 844,
        scale: 2,
        fontScale: 1,
    }),
}));
let mockReduced = false;
let mockViewportWidth = 390;

test.each([
    "/onboarding",
    "/hosted-setup",
    "/sso-callback",
    "/(app)/hosted-setup/payment",
    "/desktop-sign-in",
    "/(app)/desktop-sign-in",
])("navigation is hidden during %s", (path) =>
    expect(isNavigationVisible(path)).toBe(false),
);
test.each([
    ["/", "home"],
    ["/(app)", "home"],
    ["/hosted-dashboard", "dashboard"],
    ["/account", "settings"],
    ["/settings", "settings"],
])("%s retains its owning tab", (path, tab) => {
    expect(isNavigationVisible(path)).toBe(true);
    expect(navigationTabForPath(path)).toBe(tab);
});

test.each([
    ["/", true],
    ["/(app)", true],
    ["/hosted-dashboard", true],
    ["/settings", true],
    ["/(app)/settings/", true],
    ["/account", false],
    ["/appearance", false],
    ["/personal-pairing", false],
    ["/quiet-hours", false],
    ["/station-name", false],
])("%s is a tab root: %s", (path, root) =>
    expect(isNavigationTabRoot(path)).toBe(root),
);

test("navigation exposes selected tabs and real OAT action, 48px targets, and colour-only selection without a pill", async () => {
    const onSelectTab = jest.fn();
    const onOpenRyve = jest.fn();
    const nav = APP_SKINS.current.bottomNav;
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(
            <FloatingBottomNav
                activeTab="home"
                onSelectTab={onSelectTab}
                onOpenRyve={onOpenRyve}
            />,
        );
    });
    const buttons = () =>
        renderer.root.findAll(
            (node) =>
                ["tab", "button"].includes(node.props.accessibilityRole) &&
                typeof node.props.onPress === "function",
            { deep: false },
        );
    const labels = () =>
        ["nav-home", "nav-dashboard", "nav-settings"].map((id) =>
            renderer.root.findByProps({ testID: `${id}-label` }),
        );
    const labelColours = () => labels().map((text) => text.props.style.color);
    const iconColours = () =>
        renderer.root
            .findAll(
                (node) =>
                    node.props.size === 24 &&
                    typeof node.props.name === "string",
                { deep: false },
            )
            .map((icon) => icon.props.color);
    expect(buttons()).toHaveLength(4);
    expect(buttons()[0].props.accessibilityState.selected).toBe(true);
    expect(buttons()[0].props.style({ pressed: false })[0]).toMatchObject({
        minWidth: 48,
        minHeight: 48,
    });
    expect(labels()[0].props.style).toMatchObject({
        fontFamily: "JuraBold",
        fontSize: 12,
    });
    // Labels never wrap (a mid-word break at 320 in de/es/pt).
    labels().forEach((label) => expect(label.props.numberOfLines).toBe(1));
    // No selection pill: only the selected icon + label take the accent.
    expect(renderer.root.findAllByProps({ testID: "nav-selection" })).toEqual(
        [],
    );
    expect(labelColours()).toEqual([nav.active, nav.idle, nav.idle]);
    expect(iconColours()).toEqual([nav.active, nav.idle, nav.idle]);
    await act(async () => {
        buttons()[1].props.onPress();
        buttons()[3].props.onPress();
    });
    expect(onSelectTab).toHaveBeenCalledWith("dashboard");
    expect(onOpenRyve).toHaveBeenCalledTimes(1);
    await act(async () =>
        renderer.update(
            <FloatingBottomNav
                activeTab="dashboard"
                onSelectTab={onSelectTab}
                onOpenRyve={onOpenRyve}
            />,
        ),
    );
    expect(buttons()[0].props.accessibilityState.selected).toBe(false);
    expect(buttons()[1].props.accessibilityState.selected).toBe(true);
    expect(buttons()[1].props["aria-selected"]).toBe(true);
    expect(labelColours()).toEqual([nav.idle, nav.active, nav.idle]);
    expect(iconColours()).toEqual([nav.idle, nav.active, nav.idle]);
    // Hover/press keep the 8%/12% wash on the item itself.
    expect(buttons()[1].props.style({ pressed: true })[0]).toMatchObject({
        backgroundColor: nav.pressed,
    });
    await act(async () => renderer.unmount());
});

test("long labels at 320 shrink together onto one line, never below 75%", async () => {
    mockViewportWidth = 320;
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(
            <FloatingBottomNav
                activeTab="home"
                onSelectTab={jest.fn()}
                onOpenRyve={jest.fn()}
            />,
        );
    });
    const ids = ["nav-home", "nav-dashboard", "nav-settings"];
    const label = (id: string) =>
        renderer.root.findByProps({ testID: `${id}-label` });
    // Before measuring: the default 12px.
    expect(label("nav-settings").props.style.fontSize).toBe(12);
    // Longer than German (66 / 64 / 87 at 12px), e.g. a long Settings word.
    const widths = [70, 72, 110];
    await act(async () => {
        ids.forEach((id, i) =>
            renderer.root
                .findByProps({ testID: `${id}-label-measure` })
                .props.onLayout({
                    nativeEvent: {
                        layout: { x: 0, y: 0, width: widths[i], height: 14 },
                    },
                }),
        );
    });
    const sizes = ids.map((id) => label(id).props.style.fontSize);
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBeLessThan(12);
    expect(sizes[0]).toBeGreaterThanOrEqual(9);
    ids.forEach((id) => {
        expect(label(id).props.numberOfLines).toBe(1);
        expect(label(id).props.style.lineHeight).toBe(14);
    });
    // The measuring copies stay out of the accessibility tree and carry the
    // visible labels' colour (a contrast sampler must never read black).
    ids.forEach((id) => {
        const measure = renderer.root.findByProps({
            testID: `${id}-label-measure`,
        });
        expect(measure.props.accessible).toBe(false);
        expect(measure.props.style.color).toBe(label(id).props.style.color);
    });
    await act(async () => renderer.unmount());
    mockViewportWidth = 390;
});

test.each([
    [["index"], "settings", [{ type: "push", tab: "settings" }]],
    [["index", "hosted-setup", "settings"], "home", [{ type: "dismissAll" }]],
    [
        ["index", "hosted-setup", "index"],
        "dashboard",
        [{ type: "dismissAll" }, { type: "push", tab: "dashboard" }],
    ],
    [
        ["settings"],
        "dashboard",
        [
            { type: "replace", tab: "home" },
            { type: "push", tab: "dashboard" },
        ],
    ],
    [null, "home", [{ type: "dismissTo", tab: "home" }]],
] as const)("tab switch from %j to %s → %j", (stack, target, steps) => {
    expect(planTabSwitch(stack, target)).toEqual(steps);
});

test("the (app) stack is read from the root navigation state", () => {
    expect(
        appStackRouteNames({
            routes: [
                {
                    name: "(app)",
                    state: {
                        routes: [{ name: "index" }, { name: "settings" }],
                    },
                },
            ],
        }),
    ).toEqual(["index", "settings"]);
    expect(appStackRouteNames(undefined)).toBeNull();
    expect(appStackRouteNames({ routes: [{ name: "(app)" }] })).toBeNull();
});
