import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import { APP_SKINS, type AppSkinId } from "@/src/appearance/appSkins";
import { RyveCloseButton } from "@/src/components/ryve/RyveHandoffModals";
import { CloseGlyph } from "@/src/components/ui/CloseGlyph";
import { HostedPromotionCloseButton } from "@/src/hosted-promotion/HostedPromotionCloseButton";
import i18nService from "@/src/i18n/i18n";

jest.mock("@/src/hosted-promotion/HostedPromotion", () => ({
    useHostedPromotion: () => ({ visible: true, dismiss: () => {} }),
}));

beforeAll(() => i18nService.initI18n());

async function mount(skin: AppSkinId, element: React.ReactElement) {
    const storage = { getItem: async () => skin, setItem: async () => {} };
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={new QueryClient()}>
                <AppAppearanceProvider storage={storage}>
                    {element}
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    // Let the stored skin load.
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return renderer;
}

const strokes = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAll(
            (node) =>
                node.props.d === "M18 6 6 18M6 6l12 12" &&
                typeof node.props.stroke === "string" &&
                typeof node.type !== "string",
        )
        .map((node) => node.props.stroke as string);

// Device walkthrough: the modal × was black on the dark skin. The shared
// glyph is the skin's primary text token: light on dark, dark on light.
test.each(["current", "classic-dark"] as const)(
    "%s close glyphs use the skin text token",
    async (skin) => {
        const text = APP_SKINS[skin].home.text;
        const renderer = await mount(
            skin,
            <>
                <CloseGlyph />
                <HostedPromotionCloseButton />
                <RyveCloseButton
                    testID="ryve-claim-close"
                    color={text}
                    onPress={() => {}}
                />
            </>,
        );
        const found = strokes(renderer);
        expect(found).toHaveLength(3);
        expect(new Set(found)).toEqual(new Set([text]));
        await act(async () => renderer.unmount());
    },
);
