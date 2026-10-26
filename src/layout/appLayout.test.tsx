import { Text } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    NavigationClearanceProvider,
    useNavigationClearance,
    useNavigationScrollPadding,
} from "@/src/layout/NavigationClearance";
import {
    LAYOUT_WIDE_MIN_WIDTH,
    resolveLayoutMode,
} from "@/src/layout/appLayout";

test.each([
    390,
    720,
    LAYOUT_WIDE_MIN_WIDTH - 1,
    LAYOUT_WIDE_MIN_WIDTH,
    LAYOUT_WIDE_MIN_WIDTH + 1,
    1024,
    1440,
])("layout resolves %d pixels across platforms", (width) => {
    for (const platform of ["web", "android", "ios"]) {
        const wide = width >= LAYOUT_WIDE_MIN_WIDTH;
        expect(resolveLayoutMode(width, platform)).toEqual({
            mode: wide ? "wide" : "compact",
            navigationPlacement:
                wide && platform === "web" ? "sidebar" : "bottom",
            contentMaxWidth: wide ? 1096 : 672,
        });
    }
});

function ClearanceProbe() {
    return (
        <Text style={useNavigationScrollPadding()}>
            {useNavigationClearance()}
        </Text>
    );
}

test("clearance defaults to safe area, and accepts the shell's measured total including zero", async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <SafeAreaInsetsContext.Provider
                value={{ top: 0, left: 0, right: 0, bottom: 24 }}
            >
                <ClearanceProbe />
            </SafeAreaInsetsContext.Provider>,
        );
    });
    if (!renderer) throw new Error("Clearance test did not mount");
    expect(renderer.root.findByType(Text).props.children).toBe(112);
    for (const bottom of [120, 0]) {
        const mounted = renderer;
        await act(async () =>
            mounted.update(
                <NavigationClearanceProvider bottom={bottom}>
                    <ClearanceProbe />
                </NavigationClearanceProvider>,
            ),
        );
        expect(renderer.root.findByType(Text).props.children).toBe(bottom);
        expect(renderer.root.findByType(Text).props.style.paddingBottom).toBe(
            bottom,
        );
    }
    const mounted = renderer;
    await act(async () => mounted.unmount());
});
