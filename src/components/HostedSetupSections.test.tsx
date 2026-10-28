import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { StyleSheet, Text } from "react-native";
import { act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS } from "@/src/appearance/appSkins";
import {
    HostedSetupBackButton,
    PrimaryActionBlock,
} from "@/src/components/HostedSetupSections";
import {
    type HostedAuthReadiness,
    HostedAuthServiceError,
} from "@/src/hosted/auth/types";
import translationEN from "@/src/i18n/locales/en/translation.json";
import { palette } from "@/src/styles";

it("keeps SDK loading/failure recoverable and enables sign-in only when ready", async () => {
    const i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    let retries = 0;
    const error = new HostedAuthServiceError({
        code: "unavailable",
        message: "private SDK diagnostic",
        userMessage: "Check your connection and try again.",
    });
    const render = (authReadiness: HostedAuthReadiness) => (
        <I18nextProvider i18n={i18n}>
            <PrimaryActionBlock
                onboardingAction="sign_in"
                setupReady
                authReadiness={authReadiness}
                authPhase="signed_out"
                actionPending={false}
                activatePlan={null}
                activateOfferingsLoading={false}
                activateOfferingsError={null}
                onSignInGoogle={() => {}}
                onSignInApple={() => {}}
                onSignInEmailCode={() => {}}
                onPurchase={() => {}}
                onRestorePurchases={() => {}}
                onRecoverAccess={() => {}}
                recoverActionPending={false}
                onOpenManage={() => {}}
            />
        </I18nextProvider>
    );
    let root!: ReturnType<typeof create>;
    await act(async () => {
        root = create(render({ status: "loading" }));
    });
    expect(
        root.root.findByProps({ testID: "signin-google" }).props.disabled,
    ).toBe(true);
    expect(JSON.stringify(root.toJSON())).toContain("Loading sign-in...");
    await act(async () => {
        root.update(
            render({
                status: "failed",
                error,
                retry: () => {
                    retries += 1;
                },
            }),
        );
    });
    expect(
        root.root.findByProps({ testID: "signin-google" }).props.disabled,
    ).toBe(true);
    expect(JSON.stringify(root.toJSON())).toContain(error.userMessage);
    expect(JSON.stringify(root.toJSON())).toContain("Retry sign-in");
    expect(JSON.stringify(root.toJSON())).not.toContain(error.message);
    await act(async () => {
        root.root.findByProps({ testID: "retry-signin-load" }).props.onPress();
    });
    expect(retries).toBe(1);
    await act(async () => {
        root.update(render({ status: "ready" }));
    });
    expect(
        root.root.findByProps({ testID: "signin-google" }).props.disabled,
    ).toBe(false);
    expect(
        root.root.findAllByProps({ testID: "retry-signin-load" }),
    ).toHaveLength(0);
    await act(async () => root.unmount());
});

describe.each(["current", "classic-dark"] as const)(
    "%s hosted setup paint (F8)",
    (skinId) => {
        const skin = APP_SKINS[skinId];

        it("Sign in with Google is the design's solid action fill with a white label", async () => {
            const i18n = createInstance();
            await i18n.init({
                lng: "en",
                resources: { en: { translation: translationEN } },
            });
            let root!: ReturnType<typeof create>;
            await act(async () => {
                root = create(
                    <AppSkinPreview skinId={skinId}>
                        <I18nextProvider i18n={i18n}>
                            <PrimaryActionBlock
                                onboardingAction="sign_in"
                                setupReady
                                authReadiness={{ status: "ready" }}
                                authPhase="signed_out"
                                actionPending={false}
                                activatePlan={null}
                                activateOfferingsLoading={false}
                                activateOfferingsError={null}
                                onSignInGoogle={() => {}}
                                onSignInApple={() => {}}
                                onSignInEmailCode={() => {}}
                                onPurchase={() => {}}
                                onRestorePurchases={() => {}}
                                onRecoverAccess={() => {}}
                                recoverActionPending={false}
                                onOpenManage={() => {}}
                            />
                        </I18nextProvider>
                    </AppSkinPreview>,
                );
            });
            const pressable = root.root.find(
                (node) =>
                    node.props.testID === "signin-google" &&
                    typeof node.props.style === "function",
            );
            const paint = () =>
                StyleSheet.flatten(pressable.props.style({ pressed: false }));
            expect(paint().backgroundColor).toBe(skin.action);
            expect(paint().borderRadius).toBe(12);
            const label = pressable.findByType(Text);
            expect(label.props.children).toBe("Sign In with Google");
            expect(StyleSheet.flatten(label.props.style).color).toBe(
                palette.white,
            );
            // No pale gradient and no Google mark chip (Figma `1453:6029`).
            expect(root.root.findAllByType(LinearGradient)).toHaveLength(0);
            expect(pressable.findAllByType(ExpoImage)).toHaveLength(0);
            await act(async () => pressable.props.onHoverIn());
            expect(paint().borderWidth).toBe(2);
            await act(async () => root.unmount());
        });

        it("Back uses the primary text token with hover 8% / press 12% paint", async () => {
            let root!: ReturnType<typeof create>;
            await act(async () => {
                root = create(
                    <AppSkinPreview skinId={skinId}>
                        <HostedSetupBackButton onPress={() => {}} />
                    </AppSkinPreview>,
                );
            });
            const back = root.root.find(
                (node) =>
                    node.props.accessibilityLabel === "Back" &&
                    typeof node.props.style === "function",
            );
            const paint = (pressed: boolean) =>
                StyleSheet.flatten(back.props.style({ pressed }))
                    .backgroundColor;
            expect(
                StyleSheet.flatten(back.findByType(Text).props.style).color,
            ).toBe(skin.home.text);
            expect(paint(false)).toBe("transparent");
            expect(paint(true)).toBe(skin.bottomNav.pressed);
            await act(async () => back.props.onHoverIn());
            expect(paint(false)).toBe(skin.bottomNav.hover);
            await act(async () => root.unmount());
        });
    },
);
