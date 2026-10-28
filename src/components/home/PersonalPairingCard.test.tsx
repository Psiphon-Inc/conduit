import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import { PersonalPairingCard } from "@/src/components/home/PersonalPairingCard";
import i18nService from "@/src/i18n/i18n";

beforeAll(() => i18nService.initI18n());

const storage = {
    getItem: async () => "current",
    setItem: async () => {},
};

test("Personal Pairing card shows n / m, announces both numbers and opens the page", async () => {
    const onPress = jest.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={new QueryClient()}>
                <AppAppearanceProvider storage={storage}>
                    <PersonalPairingCard
                        pool={{ connected: 38, cap: 104 }}
                        onPress={onPress}
                    />
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    const button = renderer.root.find(
        (node) =>
            node.props.testID === "home-personal-pairing" &&
            typeof node.props.onPress === "function",
    );
    expect(button.props.accessibilityRole).toBe("button");
    expect(button.props.accessibilityLabel).toBe(
        "Personal Pairing: 38 of 104 personal connections across your stations. Opens Personal Pairing.",
    );
    const texts = renderer.root
        .findAllByType(Text)
        .map((text) => text.props.children);
    expect(texts).toEqual(
        expect.arrayContaining(["Personal Pairing", "38", "/ 104"]),
    );
    await act(async () => button.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
});
