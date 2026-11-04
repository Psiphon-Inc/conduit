import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import { OnboardingArt } from "@/src/components/onboarding/OnboardingArt";

const storage = (skin: string) => ({
    getItem: async () => skin,
    setItem: async () => {},
});

async function mount(
    element: React.ReactElement,
    skin = "current",
): Promise<ReactTestRenderer> {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={new QueryClient()}>
                <AppAppearanceProvider storage={storage(skin)}>
                    {element}
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

/** Flattened style of the first host node with `testID`. */
function styleOf(renderer: ReactTestRenderer, testID: string) {
    const node = renderer.root.findAll(
        (candidate) => candidate.props.testID === testID,
    )[0];
    const style = [node?.props.style].flat(Infinity).filter(Boolean);
    return Object.assign({}, ...style) as Record<string, number>;
}

describe("onboarding page art", () => {
    it.each(["privacy", "notifications"] as const)(
        "%s: scales with the panel (207.5 of 268) and places its badge",
        async (kind) => {
            const renderer = await mount(
                <OnboardingArt kind={kind} panelHeight={134} />,
            );
            const art = styleOf(renderer, `onboarding-art-${kind}`);
            expect(art.height).toBeCloseTo(207.5 / 2, 0);
            const badge = styleOf(renderer, `onboarding-art-${kind}-badge`);
            expect(badge.left + badge.width).toBeLessThanOrEqual(
                art.width + 0.01,
            );
            expect(badge.top + badge.height).toBeLessThanOrEqual(
                art.height + 0.01,
            );
        },
    );
});
