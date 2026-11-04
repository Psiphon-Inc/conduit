import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import { CloudSetupArt } from "@/src/components/CloudSetupArt";

jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
    __esModule: true,
    default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

const storage = (skin: string) => ({
    getItem: async () => skin,
    setItem: async () => {},
});

const mounted: ReactTestRenderer[] = [];
afterEach(async () => {
    for (const renderer of mounted.splice(0))
        await act(async () => renderer.unmount());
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
    mounted.push(renderer);
    return renderer;
}

const byTestID = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) => node.props.testID === testID && typeof node.type === "string",
    )[0] ?? null;

/** Flattened style of the first host node with `testID`. */
function styleOf(renderer: ReactTestRenderer, testID: string) {
    const node = renderer.root.findAll(
        (candidate) => candidate.props.testID === testID,
    )[0];
    const style = [node?.props.style].flat(Infinity).filter(Boolean);
    return Object.assign({}, ...style) as Record<string, number>;
}

describe("Cloud setup sign-in illustration", () => {
    it("is decorative: no touches, hidden from assistive technology", async () => {
        const renderer = await mount(
            <CloudSetupArt slot={{ top: 230, height: 500 }} />,
        );
        const layer = byTestID(renderer, "cloud-setup-art");
        expect(layer?.props.pointerEvents).toBe("none");
        expect(layer?.props.importantForAccessibility).toBe(
            "no-hide-descendants",
        );
        expect(layer?.props.accessibilityElementsHidden).toBe(true);
    });

    it("keeps the hand and orb inside the room between card and footer, never scaled up", async () => {
        const slot = { top: 230, height: 500 };
        const renderer = await mount(<CloudSetupArt slot={slot} />);
        const hand = styleOf(renderer, "cloud-setup-art-hand");
        const orb = styleOf(renderer, "cloud-setup-art-orb");
        // Figma size at scale 1 (the room is larger than needed).
        expect(hand.width).toBeCloseTo(372.3);
        expect(hand.top).toBeGreaterThanOrEqual(slot.top);
        // The orb ends 82.5 above the footer, as drawn.
        expect(orb.top + 147).toBeCloseTo(slot.top + slot.height - 82.5);
    });

    it("scales the hand and orb into a smaller room", async () => {
        const slot = { top: 230, height: 300 };
        const renderer = await mount(<CloudSetupArt slot={slot} />);
        const hand = styleOf(renderer, "cloud-setup-art-hand");
        expect(hand.width).toBeLessThan(372.3);
        expect(hand.top).toBeGreaterThanOrEqual(slot.top - 0.01);
        expect(hand.top + hand.height).toBeLessThanOrEqual(
            slot.top + slot.height,
        );
    });

    it("drops the hand and orb when there is too little room; the clouds stay", async () => {
        for (const slot of [{ top: 400, height: 120 }, null]) {
            const renderer = await mount(<CloudSetupArt slot={slot} />);
            expect(byTestID(renderer, "cloud-setup-art")).not.toBeNull();
            expect(byTestID(renderer, "cloud-setup-art-hand")).toBeNull();
            expect(byTestID(renderer, "cloud-setup-art-orb")).toBeNull();
        }
    });
});
