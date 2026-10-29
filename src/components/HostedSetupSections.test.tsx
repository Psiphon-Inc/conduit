import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { AccessibilityInfo, Animated, StyleSheet, Text } from "react-native";
import { act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { apcaLc, over, parseColor } from "@/src/appearance/apcaContrast";
import { APP_SKINS } from "@/src/appearance/appSkins";
import {
    CLOUD_SETUP_SPINNER_TURN_MS,
    HostedPlanOptionButton,
    HostedPlanSelection,
    HostedSetupBackButton,
    HostedSetupSettingUp,
    PrimaryActionBlock,
} from "@/src/components/HostedSetupSections";
import {
    type HostedAuthReadiness,
    HostedAuthServiceError,
} from "@/src/hosted/auth/types";
import type { HostedPlanOption } from "@/src/hosted/planUtils";
import translationEN from "@/src/i18n/locales/en/translation.json";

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
            expect(paint().backgroundColor).toBe(skin.home.actionPrimary);
            expect(paint().borderRadius).toBe(12);
            expect(paint().borderWidth).toBe(0);
            const label = pressable.findByType(Text);
            expect(label.props.children).toBe("Sign In with Google");
            expect(StyleSheet.flatten(label.props.style).color).toBe(
                skin.home.onActionPrimary,
            );
            // No pale gradient and no Google mark (Figma `1453:6029` hides
            // the Button's Leading slot).
            expect(root.root.findAllByType(LinearGradient)).toHaveLength(0);
            expect(pressable.findAllByType(ExpoImage)).toHaveLength(0);
            await act(async () => root.unmount());
        });

        it("plan card is a checked/unchecked radio, selects its option and keeps Lc 75 text in both states", async () => {
            const option: HostedPlanOption = {
                key: "yearly-package",
                package: {} as HostedPlanOption["package"],
                title: "Friends & Family · Yearly",
                features: ["Private connections for up to 99 people"],
                priceText: "$99.99",
                badge: "Recommended",
                sortOrder: 0,
                matchedPlanId: "yearly",
                isGenericFallback: false,
            };
            const selections: string[] = [];
            const card = (selected: boolean) => (
                <AppSkinPreview skinId={skinId}>
                    <HostedPlanOptionButton
                        option={option}
                        selected={selected}
                        onSelect={(picked) => selections.push(picked.key)}
                    />
                </AppSkinPreview>
            );
            let root!: ReturnType<typeof create>;
            await act(async () => {
                root = create(card(false));
            });
            const pressable = () =>
                root.root.find(
                    (node) =>
                        node.props.testID === "plan-yearly" &&
                        typeof node.props.style === "function",
                );
            const paint = (pressed = false) =>
                StyleSheet.flatten(pressable().props.style({ pressed }));
            const page = parseColor(skin.background).rgb;
            const textOn = (surface: string) =>
                pressable()
                    .findAllByType(Text)
                    .filter((text) => text.props.children !== option.badge)
                    .map((text) =>
                        apcaLc(
                            parseColor(
                                StyleSheet.flatten(text.props.style).color,
                            ).rgb,
                            over(surface, page),
                        ),
                    );
            expect(pressable().props.accessibilityRole).toBe("radio");
            expect(pressable().props.accessibilityState).toEqual({
                checked: false,
            });
            expect(paint().borderColor).toBe(skin.subtleBorder);
            expect(paint().backgroundColor).toBe(skin.background);
            expect(Math.min(...textOn(skin.background))).toBeGreaterThan(75);
            expect(paint(true).backgroundColor).toBe(skin.bottomNav.pressed);
            await act(async () => pressable().props.onHoverIn());
            expect(paint().backgroundColor).toBe(skin.bottomNav.hover);
            await act(async () => pressable().props.onHoverOut());
            await act(async () => pressable().props.onPress());
            expect(selections).toEqual(["yearly-package"]);

            await act(async () => root.update(card(true)));
            expect(pressable().props.accessibilityState).toEqual({
                checked: true,
            });
            expect(paint().borderColor).toBe(skin.accent);
            expect(paint().borderWidth).toBe(2);
            expect(paint().backgroundColor).toBe(skin.controlSurface);
            // The old selected fill (`#7E5CB8` + `#E0E0E0`) measured Lc ≈ 60.
            expect(Math.min(...textOn(skin.controlSurface))).toBeGreaterThan(
                75,
            );
            const badge = StyleSheet.flatten(
                pressable()
                    .findAllByType(Text)
                    .find((text) => text.props.children === option.badge)?.props
                    .style,
            );
            expect(
                apcaLc(
                    parseColor(badge.color).rgb,
                    parseColor(badge.backgroundColor).rgb,
                ),
            ).toBeGreaterThan(75);
            await act(async () => root.unmount());
        });

        it("Choose a plan: the screens' title convention with room before the plans, Restore outlined in the text colour", async () => {
            const restore = jest.fn();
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
                            <HostedPlanSelection
                                offeringsLoading={false}
                                offeringsError={null}
                                offeringIdentifier="default"
                                options={[]}
                                selectedPlanKey={null}
                                onSelectPlan={() => {}}
                                onRetry={() => {}}
                            />
                            <PrimaryActionBlock
                                onboardingAction="activate_or_restore"
                                setupReady
                                authReadiness={{ status: "ready" }}
                                authPhase="authenticated"
                                actionPending={false}
                                activatePlan={null}
                                activateOfferingsLoading={false}
                                activateOfferingsError={null}
                                onSignInGoogle={() => {}}
                                onSignInApple={() => {}}
                                onSignInEmailCode={() => {}}
                                onPurchase={() => {}}
                                onRestorePurchases={restore}
                                onRecoverAccess={() => {}}
                                recoverActionPending={false}
                                onOpenManage={() => {}}
                            />
                        </I18nextProvider>
                    </AppSkinPreview>,
                );
            });
            const title = StyleSheet.flatten(
                root.root.findByProps({ testID: "hosted-plan-title" }).props
                    .style,
            );
            expect(title).toMatchObject({
                fontFamily: "JuraRegular",
                fontSize: 28,
                lineHeight: 36,
                textAlign: "left",
                color: skin.text,
            });
            expect(
                root.root.findByProps({ testID: "hosted-plan-title" }).props
                    .accessibilityRole,
            ).toBe("header");
            const row = StyleSheet.flatten(
                root.root.findByProps({ testID: "hosted-plan-title-row" }).props
                    .style,
            );
            // Title row + 14 + the column's 10 gap = 24 before the plans.
            expect(row.minHeight).toBe(44);
            expect(row.marginBottom).toBe(14);

            const restoreButton = root.root.find(
                (node) =>
                    node.props.testID === "hosted-restore" &&
                    typeof node.props.style === "function",
            );
            const paint = (pressed = false) =>
                StyleSheet.flatten(restoreButton.props.style({ pressed }));
            const label = restoreButton.findByType(Text);
            expect(label.props.children).toBe("Restore purchases");
            const labelColor = StyleSheet.flatten(label.props.style).color;
            expect(labelColor).toBe(skin.text);
            expect(paint().borderColor).toBe(labelColor);
            expect(paint().borderWidth).toBe(1.5);
            expect(paint().borderColor).not.toBe(skin.accent);
            expect(paint().backgroundColor).toBe(skin.controlSurface);
            expect(paint(true).backgroundColor).toBe(skin.bottomNav.pressed);
            const page = parseColor(skin.background).rgb;
            expect(
                apcaLc(
                    parseColor(labelColor).rgb,
                    over(skin.controlSurface, page),
                ),
            ).toBeGreaterThan(75);
            await act(async () => restoreButton.props.onPress());
            expect(restore).toHaveBeenCalledTimes(1);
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

it("plan list is a radiogroup of plan radios with one checked", async () => {
    const i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    const plan = (key: string): HostedPlanOption => ({
        key,
        package: {} as HostedPlanOption["package"],
        title: key,
        features: [],
        priceText: "$1.00",
        badge: null,
        sortOrder: 0,
        matchedPlanId: key,
        isGenericFallback: false,
    });
    let root!: ReturnType<typeof create>;
    await act(async () => {
        root = create(
            <I18nextProvider i18n={i18n}>
                <HostedPlanSelection
                    offeringsLoading={false}
                    offeringsError={null}
                    offeringIdentifier="default"
                    options={[plan("yearly"), plan("monthly")]}
                    selectedPlanKey="monthly"
                    onSelectPlan={() => {}}
                    onRetry={() => {}}
                />
            </I18nextProvider>,
        );
    });
    const group = root.root.find(
        (node) =>
            node.props.accessibilityRole === "radiogroup" &&
            typeof node.type !== "string",
    );
    expect(group.props.accessibilityLabel).toBe("Choose a plan");
    const radios = group.findAll(
        (node) =>
            node.props.accessibilityRole === "radio" &&
            typeof node.props.onPress === "function",
        { deep: false },
    );
    expect(radios.map((radio) => radio.props.testID)).toEqual([
        "plan-yearly",
        "plan-monthly",
    ]);
    expect(
        radios.map((radio) => radio.props.accessibilityState.checked),
    ).toEqual([false, true]);
    await act(async () => root.unmount());
});

describe("Cloud station setting-up step", () => {
    afterEach(() => jest.restoreAllMocks());

    async function renderSettingUp(reducedMotion: boolean) {
        jest.spyOn(
            AccessibilityInfo,
            "isReduceMotionEnabled",
        ).mockResolvedValue(reducedMotion);
        const loop = jest.spyOn(Animated, "loop");
        const i18n = createInstance();
        await i18n.init({
            lng: "en",
            resources: { en: { translation: translationEN } },
        });
        const goHome = jest.fn();
        let root!: ReturnType<typeof create>;
        await act(async () => {
            root = create(
                <I18nextProvider i18n={i18n}>
                    <HostedSetupSettingUp onGoHome={goHome} />
                </I18nextProvider>,
            );
        });
        return { root, goHome, loop };
    }

    it("shows the exact copy with Go to Home as the only action", async () => {
        const { root, goHome } = await renderSettingUp(false);
        const texts = root.root
            .findAllByType(Text)
            .map((text) => text.props.children);
        expect(texts).toEqual([
            "Setting up your Cloud station…",
            "This can take a few minutes. You can close this screen. We'll let you know on Home when it's ready.",
            "Go to Home",
        ]);
        const title = root.root.findAllByType(Text)[0];
        expect(title.props.accessibilityRole).toBe("header");
        const buttons = root.root.findAll(
            (node) =>
                node.props.accessibilityRole === "button" &&
                typeof node.props.onPress === "function" &&
                typeof node.type !== "string",
        );
        expect(buttons.map((button) => button.props.testID)).toEqual([
            "hosted-setup-go-home",
        ]);
        await act(async () => buttons[0].props.onPress());
        expect(goHome).toHaveBeenCalledTimes(1);
        await act(async () => root.unmount());
    });

    it("turns the spinner once per second, and holds it still under Reduce Motion", async () => {
        const controls: { start: jest.Mock; stop: jest.Mock }[] = [];
        const fakeLoop = () => {
            const control = {
                start: jest.fn(),
                stop: jest.fn(),
                reset: jest.fn(),
            };
            controls.push(control);
            return control;
        };
        const timing = jest.spyOn(Animated, "timing");
        const moving = await renderSettingUp(false);
        expect(CLOUD_SETUP_SPINNER_TURN_MS).toBe(1000);
        expect(timing.mock.calls[0][1]).toMatchObject({
            toValue: 1,
            duration: 1000,
        });
        expect(moving.loop).toHaveBeenCalledTimes(1);
        expect(
            moving.root.root.findByProps({ testID: "hosted-setup-spinner" })
                .props.accessible,
        ).toBe(false);
        await act(async () => moving.root.unmount());
        jest.restoreAllMocks();

        jest.spyOn(Animated, "loop").mockImplementation(
            fakeLoop as unknown as typeof Animated.loop,
        );
        const still = await renderSettingUp(true);
        // The first frame runs before the preference resolves; once it says
        // Reduce Motion the loop stops and no new one starts.
        expect(controls).toHaveLength(1);
        for (const control of controls) expect(control.stop).toHaveBeenCalled();
        await act(async () => still.root.unmount());
    });
});
