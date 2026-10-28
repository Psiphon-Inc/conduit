import { Animated, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import {
    isNavigationTabRoot,
    isNavigationVisible,
    navigationTabForPath,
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

test("navigation exposes selected tabs and real OAT action, 48px targets, 200ms selection and instant reduced motion", async () => {
    const onSelectTab = jest.fn();
    const onOpenRyve = jest.fn();
    const timing = jest.spyOn(Animated, "timing");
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
    await act(async () => {
        buttons()[1].props.onPress();
        buttons()[3].props.onPress();
    });
    expect(onSelectTab).toHaveBeenCalledWith("dashboard");
    expect(onOpenRyve).toHaveBeenCalledTimes(1);
    const measured = ["nav-home", "nav-dashboard"].map((testID) =>
        renderer.root.findByProps({ testID }),
    );
    await act(async () =>
        measured[0].props.onLayout({
            nativeEvent: { layout: { x: 0, y: 0, width: 48, height: 48 } },
        }),
    );
    await act(async () =>
        measured[1].props.onLayout({
            nativeEvent: { layout: { x: 63, y: 0, width: 72, height: 48 } },
        }),
    );
    await act(async () =>
        renderer.update(
            <FloatingBottomNav
                activeTab="dashboard"
                onSelectTab={onSelectTab}
                onOpenRyve={onOpenRyve}
            />,
        ),
    );
    expect(timing).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ duration: 200, toValue: 55 }),
    );
    mockReduced = true;
    await act(async () =>
        renderer.update(
            <FloatingBottomNav
                activeTab="home"
                onSelectTab={onSelectTab}
                onOpenRyve={onOpenRyve}
            />,
        ),
    );
    expect(timing).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ duration: 0, toValue: -8 }),
    );
    await act(async () => renderer.unmount());
    timing.mockRestore();
    mockReduced = false;
});
