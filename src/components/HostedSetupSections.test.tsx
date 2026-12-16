import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import {
    AccessibilityInfo,
    Animated,
    Platform,
    StyleSheet,
    Text,
} from "react-native";
import { act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { apcaLc, over, parseColor } from "@/src/appearance/apcaContrast";
import { APP_SKINS } from "@/src/appearance/appSkins";
import { CloudSetupCloseButton } from "@/src/components/CloudSetupFrame";
import {
    CLOUD_SETUP_SPINNER_TURN_MS,
    HostedPlanOptionButton,
    HostedPlanSelection,
    HostedSetupPlanStep,
    HostedSetupSettingUp,
    HostedSetupSignInStep,
    PrimaryActionBlock,
} from "@/src/components/HostedSetupSections";
import {
    type HostedAuthReadiness,
    HostedAuthServiceError,
} from "@/src/hosted/auth/types";
import type { HostedPlanOption } from "@/src/hosted/planUtils";
import translationEN from "@/src/i18n/locales/en/translation.json";

jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));

async function englishI18n() {
    const i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    return i18n;
}

/** No-op action handlers for the step components. */
const ACTIONS = {
    setupReady: true,
    authReadiness: { status: "ready" } as HostedAuthReadiness,
    authPhase: "signed_out",
    actionPending: false,
    activatePlan: null,
    activateOfferingsLoading: false,
    activateOfferingsError: null,
    onSignInGoogle: () => {},
    onSignInApple: () => {},
    onSignInEmailCode: () => {},
    onPurchase: () => {},
    onRestorePurchases: () => {},
    onRecoverAccess: () => {},
    recoverActionPending: false,
    onOpenManage: () => {},
};

describe("Sign in (S3 step 2, Figma 1453:6029)", () => {
    const originalOs = Platform.OS;
    beforeEach(() => {
        Platform.OS = "android";
    });
    afterEach(() => {
        Platform.OS = originalOs;
    });

    async function renderSignIn(step: number | null, onClose = jest.fn()) {
        const i18n = await englishI18n();
        let root!: ReturnType<typeof create>;
        await act(async () => {
            root = create(
                <I18nextProvider i18n={i18n}>
                    <HostedSetupSignInStep
                        step={step}
                        headline={
                            translationEN
                                .HOSTED_ONBOARDING_SIGN_IN_NEW_HEADLINE_I18N
                                .string
                        }
                        body={`${translationEN.HOSTED_ONBOARDING_SIGN_IN_NEW_DETAIL_I18N.string} ${translationEN.HOSTED_ONBOARDING_SIGN_IN_NEW_HELPER_I18N.string}`}
                        onClose={onClose}
                        setupIncomplete={false}
                        statusMessages={[]}
                        actions={ACTIONS}
                    />
                </I18nextProvider>,
            );
        });
        return root;
    }

    it("shows the Figma copy in order: step pill, title, glass card, Sign in with Google, privacy note", async () => {
        const onClose = jest.fn();
        const root = await renderSignIn(1, onClose);
        expect(
            root.root.findAllByType(Text).map((text) => text.props.children),
        ).toEqual([
            "Step 1 of 2",
            "Set up Conduit Cloud",
            "Sign in so your Cloud station is linked to your account. You can then check on it, change it and share it from any device.",
            "Sign in with Google",
            "Conduit only uses your account to link your Cloud station. It never sees what people do online.",
        ]);
        expect(
            root.root.findByProps({ testID: "hosted-setup-explanation" }).props
                .children,
        ).toContain("Sign in so your Cloud station");
        await act(async () =>
            root.root
                .find(
                    (node) =>
                        node.props.testID === "hosted-setup-close" &&
                        typeof node.props.onPress === "function",
                )
                .props.onPress(),
        );
        expect(onClose).toHaveBeenCalledTimes(1);
        await act(async () => root.unmount());
    });

    it("iOS also offers Sign in with Apple", async () => {
        Platform.OS = "ios";
        const root = await renderSignIn(1);
        expect(
            root.root.findAllByType(Text).map((text) => text.props.children),
        ).toContain("Sign in with Apple");
        await act(async () => root.unmount());
    });

    it("a returning sign-in has no step pill", async () => {
        const root = await renderSignIn(null);
        expect(
            root.root.findAllByProps({ testID: "cloud-setup-step" }),
        ).toEqual([]);
        await act(async () => root.unmount());
    });

    it("renders E2E ticket input when EXPO_PUBLIC_E2E is set and submits via onSignInTicket", async () => {
        const previousE2E = process.env.EXPO_PUBLIC_E2E;
        process.env.EXPO_PUBLIC_E2E = "true";
        const onSignInEmailCode = jest.fn();
        const onSignInTicket = jest.fn();
        const i18n = await englishI18n();
        let root!: ReturnType<typeof create>;
        try {
            await act(async () => {
                root = create(
                    <I18nextProvider i18n={i18n}>
                        <HostedSetupSignInStep
                            step={1}
                            headline={
                                translationEN
                                    .HOSTED_ONBOARDING_SIGN_IN_NEW_HEADLINE_I18N
                                    .string
                            }
                            body={
                                translationEN
                                    .HOSTED_ONBOARDING_SIGN_IN_NEW_DETAIL_I18N
                                    .string
                            }
                            onClose={() => {}}
                            setupIncomplete={false}
                            statusMessages={[]}
                            actions={{
                                ...ACTIONS,
                                onSignInEmailCode,
                                onSignInTicket,
                            }}
                        />
                    </I18nextProvider>,
                );
            });

            const ticketInput = root.root.find(
                (node) =>
                    node.props.testID === "e2e-ticket-input" &&
                    typeof node.props.accessibilityLabel === "string",
            );
            expect(ticketInput.props.secureTextEntry).toBe(true);
            expect(ticketInput.props.accessibilityLabel).toBe(
                "e2e-ticket-input",
            );

            const findSubmit = () =>
                root.root.find(
                    (node) =>
                        node.props.testID === "e2e-signin-submit" &&
                        typeof node.props.onPress === "function",
                );
            expect(findSubmit().props.disabled).toBe(true);

            await act(async () => {
                ticketInput.props.onChangeText("  synthetic-ticket-123  ");
            });
            expect(findSubmit().props.disabled).toBe(false);

            await act(async () => {
                findSubmit().props.onPress();
            });
            expect(onSignInTicket).toHaveBeenCalledWith("synthetic-ticket-123");
            expect(onSignInEmailCode).not.toHaveBeenCalled();

            await act(async () => root.unmount());
        } finally {
            if (previousE2E === undefined) {
                delete process.env.EXPO_PUBLIC_E2E;
            } else {
                process.env.EXPO_PUBLIC_E2E = previousE2E;
            }
        }
    });
});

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
    "%s hosted setup paint",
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
            expect(label.props.children).toBe("Sign in with Google");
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
                        typeof node.props.children === "function",
                );
            const paint = () => StyleSheet.flatten(pressable().props.style);
            /** The wash layer the card renders for a press state. */
            const washFor = async (pressed: boolean) => {
                let tree!: ReturnType<typeof create>;
                await act(async () => {
                    tree = create(
                        <AppSkinPreview skinId={skinId}>
                            {pressable().props.children({ pressed })}
                        </AppSkinPreview>,
                    );
                });
                const wash = tree.root.findAll(
                    (node) =>
                        node.props.testID === "plan-yearly-wash" &&
                        typeof node.type !== "string",
                );
                const color = wash.length
                    ? StyleSheet.flatten(wash[0].props.style).backgroundColor
                    : null;
                await act(async () => tree.unmount());
                return color;
            };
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
            // Figma `1453:6067`: the setup glass card, 0.5px card border.
            expect(paint().borderColor).toBe(skin.home.cardBorder);
            expect(paint().borderWidth).toBe(0.5);
            expect(paint().borderRadius).toBe(24);
            expect(paint().backgroundColor).toBe(skin.home.cardSurface);
            expect(Math.min(...textOn(skin.home.cardSurface))).toBeGreaterThan(
                75,
            );
            // The glass goes through `useGlassCardSurface(24)`; press
            // 12% / hover 8% are a wash layer over it, the fill unchanged.
            expect(await washFor(false)).toBeNull();
            expect(await washFor(true)).toBe(skin.bottomNav.pressed);
            await act(async () => pressable().props.onHoverIn());
            expect(await washFor(false)).toBe(skin.bottomNav.hover);
            expect(paint().backgroundColor).toBe(skin.home.cardSurface);
            await act(async () => pressable().props.onHoverOut());
            expect(await washFor(false)).toBeNull();
            await act(async () => pressable().props.onPress());
            expect(selections).toEqual(["yearly-package"]);

            await act(async () => root.update(card(true)));
            expect(pressable().props.accessibilityState).toEqual({
                checked: true,
            });
            // Web screen readers: react-native-web needs `aria-checked`.
            expect(pressable().props["aria-checked"]).toBe(true);
            // Figma `1453:6057`: 2px accent border, same glass; the padding
            // shrinks by the border growth so nothing moves.
            expect(paint().borderColor).toBe(skin.accent);
            expect(paint().borderWidth).toBe(2);
            expect(paint().padding).toBe(14.5);
            expect(paint().backgroundColor).toBe(skin.home.cardSurface);
            // The old selected fill (`#7E5CB8` + `#E0E0E0`) measured Lc ≈ 60.
            expect(Math.min(...textOn(skin.home.cardSurface))).toBeGreaterThan(
                75,
            );
            // Price split as in Figma: “$99.99” + “/ year”.
            const texts = pressable()
                .findAllByType(Text)
                .map((text) => text.props.children);
            expect(texts).toEqual(
                expect.arrayContaining([
                    "Friends & Family · Yearly",
                    "$99.99",
                    ["/ ", "year"],
                    "Private connections for up to 99 people",
                ]),
            );
            const badgeText = pressable()
                .findAllByType(Text)
                .find((text) => text.props.children === option.badge);
            const badgeColor = StyleSheet.flatten(badgeText?.props.style).color;
            const badgePill = StyleSheet.flatten(
                badgeText?.parent?.props.style,
            );
            expect(
                apcaLc(
                    parseColor(badgeColor).rgb,
                    parseColor(badgePill.backgroundColor).rgb,
                ),
            ).toBeGreaterThan(75);
            await act(async () => root.unmount());
        });

        it("Choose a plan (S3 step 4): Step 2 of 2, the screens' title convention with room before the plans, Restore outlined in the text colour", async () => {
            const restore = jest.fn();
            const i18n = await englishI18n();
            let root!: ReturnType<typeof create>;
            await act(async () => {
                root = create(
                    <AppSkinPreview skinId={skinId}>
                        <I18nextProvider i18n={i18n}>
                            <HostedSetupPlanStep
                                step={2}
                                onClose={() => {}}
                                selection={{
                                    offeringsLoading: false,
                                    offeringsError: null,
                                    offeringIdentifier: "default",
                                    options: [],
                                    selectedPlanKey: null,
                                    onSelectPlan: () => {},
                                    onRetry: () => {},
                                }}
                                setupIncomplete={false}
                                statusMessages={[
                                    {
                                        text: translationEN
                                            .CLOUD_SETUP_PURCHASE_CANCELLED_I18N
                                            .string,
                                    },
                                ]}
                                actions={{
                                    ...ACTIONS,
                                    authPhase: "authenticated",
                                    onRestorePurchases: restore,
                                }}
                            />
                        </I18nextProvider>
                    </AppSkinPreview>,
                );
            });
            const copy = root.root
                .findAllByType(Text)
                .map((text) => text.props.children);
            expect(copy).toEqual(
                expect.arrayContaining([
                    "Step 2 of 2",
                    "Choose a plan",
                    "Purchase cancelled. You haven’t been charged.",
                    "Continue",
                    "Restore purchases",
                    "Terms of Use",
                    "Privacy Policy",
                ]),
            );
            const title = StyleSheet.flatten(
                root.root.findByProps({ testID: "hosted-plan-title" }).props
                    .style,
            );
            expect(title).toMatchObject({
                fontFamily: "JuraRegular",
                fontSize: 28,
                lineHeight: 36,
                textAlign: "left",
                color: skin.home.text,
            });
            expect(
                root.root.findByProps({ testID: "hosted-plan-title" }).props
                    .accessibilityRole,
            ).toBe("header");
            const row = StyleSheet.flatten(
                root.root.findByProps({ testID: "hosted-plan-title-row" }).props
                    .style,
            );
            expect(row.minHeight).toBe(44);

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
            expect(labelColor).toBe(skin.home.text);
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

        it("close × is a 44px “Close” button with the text-colour glyph and hover 8% / press 12% paint", async () => {
            const close = jest.fn();
            const i18n = await englishI18n();
            let root!: ReturnType<typeof create>;
            await act(async () => {
                root = create(
                    <AppSkinPreview skinId={skinId}>
                        <I18nextProvider i18n={i18n}>
                            <CloudSetupCloseButton onPress={close} />
                        </I18nextProvider>
                    </AppSkinPreview>,
                );
            });
            const button = root.root.find(
                (node) =>
                    node.props.testID === "hosted-setup-close" &&
                    typeof node.props.style === "function",
            );
            expect(button.props.accessibilityLabel).toBe("Close");
            const paint = (pressed: boolean) =>
                StyleSheet.flatten(button.props.style({ pressed }));
            expect(paint(false)).toMatchObject({
                width: 44,
                height: 44,
                backgroundColor: "transparent",
            });
            expect(paint(true).backgroundColor).toBe(skin.bottomNav.pressed);
            await act(async () => button.props.onHoverIn());
            expect(paint(false).backgroundColor).toBe(skin.bottomNav.hover);
            await act(async () => button.props.onPress());
            expect(close).toHaveBeenCalledTimes(1);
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

    it("shows the exact Cloud setup copy with Go to Home as the only action", async () => {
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
