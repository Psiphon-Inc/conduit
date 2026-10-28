import { Text } from "react-native";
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
let mockReduced = false;

test.each([
    "/onboarding",
    "/hosted-setup",
    "/sso-callback",
    "/(app)/hosted-setup/payment",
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
    const labelColours = () =>
        renderer.root
            .findAllByType(Text)
            .slice(0, 3)
            .map((text) => text.props.style.color);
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
    expect(renderer.root.findAllByType(Text)[0].props.style).toMatchObject({
        fontFamily: "JuraBold",
        fontSize: 12,
    });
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
