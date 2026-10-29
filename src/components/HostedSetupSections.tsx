/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { Image as ExpoImage } from "expo-image";
import * as Linking from "expo-linking";
import React from "react";
import { useTranslation } from "react-i18next";
import {
    Animated,
    Easing,
    Platform,
    Pressable,
    Text,
    TextInput,
    type TextInputProps,
    type TextStyle,
    View,
} from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { isE2E } from "@/src/common/e2e";
import { BUTTON_LABEL_FONT, Button } from "@/src/components/ui/Button";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import {
    APPLE_STANDARD_EULA_URL,
    PRIVACY_POLICY_URL,
    TERMS_OF_USE_URL,
} from "@/src/constants";
import { useReducedMotionPreference } from "@/src/hooks";
import type { HostedAuthReadiness } from "@/src/hosted/auth/types";
import { HostedOnboardingPrimaryAction } from "@/src/hosted/experience/onboarding";
import {
    HostedPlanOption,
    formatHostedPlanPrice,
} from "@/src/hosted/planUtils";
import { palette } from "@/src/styles";

type ActionButtonVariant = "primary" | "secondary" | "outline";

const APPLE_SIGN_IN_ICON = require("@/assets/images/apple.png");

export function HostedPlanSelection({
    offeringsLoading,
    offeringsError,
    options,
    selectedPlanKey,
    onSelectPlan,
    onRetry,
}: {
    offeringsLoading: boolean;
    offeringsError: string | null;
    offeringIdentifier: string | null;
    options: HostedPlanOption[];
    selectedPlanKey: string | null;
    onSelectPlan: (option: HostedPlanOption) => void;
    onRetry: () => void;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    return (
        <View style={[ss.column]}>
            {/* : the other screens' title convention (ScreenHeader,
                Figma `1453:6048`): Jura Regular 28/36, left-aligned in a
                44px title row, with more room before the plans. */}
            <View
                testID="hosted-plan-title-row"
                style={{
                    minHeight: 44,
                    justifyContent: "center",
                    marginBottom: 14,
                }}
            >
                <Text
                    testID="hosted-plan-title"
                    accessibilityRole="header"
                    style={{
                        fontFamily: "JuraRegular",
                        fontSize: 28,
                        lineHeight: 36,
                        textAlign: "left",
                        color: skin.text,
                    }}
                >
                    {t("CHOOSE_A_PLAN_I18N.string")}
                </Text>
            </View>
            {offeringsLoading ? (
                <StatusText>Loading plan options from RevenueCat...</StatusText>
            ) : null}
            {options.length > 0 ? (
                <View
                    testID="hosted-plan-options"
                    accessibilityRole="radiogroup"
                    accessibilityLabel={t("CHOOSE_A_PLAN_I18N.string")}
                    style={[ss.column]}
                >
                    {options.map((option) => (
                        <HostedPlanOptionButton
                            key={option.key}
                            option={option}
                            selected={selectedPlanKey === option.key}
                            onSelect={onSelectPlan}
                        />
                    ))}
                </View>
            ) : null}
            {offeringsError ? <StatusText>{offeringsError}</StatusText> : null}
            {offeringsError ? (
                <ActionButton
                    label={t("RETRY_PLAN_LOAD_I18N.string")}
                    onPress={onRetry}
                    variant="secondary"
                />
            ) : null}
        </View>
    );
}

/**
 * Plan card (Figma choose-a-plan `1453:6048`), a radio in the plan
 * `radiogroup` (the design draws a radio, `1453:6059`): checked is the control surface
 * with a 2px `border-strong` (accent) outline and primary text, not the old
 * `#7E5CB8` fill whose `#E0E0E0` text measured APCA Lc ≈ 60; the badge is the
 * action pill (`home.onActionPrimary` on `home.actionPrimary`). Shared hover
 * 8% / press 12% paint and accent focus ring.
 */
export function HostedPlanOptionButton({
    option,
    selected,
    onSelect,
}: {
    option: HostedPlanOption;
    selected: boolean;
    onSelect: (option: HostedPlanOption) => void;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const textColor = skin.text;
    return (
        <Pressable
            {...interaction}
            testID={`plan-${option.matchedPlanId ?? option.key}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            onPress={() => {
                onSelect(option);
            }}
            style={({ pressed }) => [
                {
                    borderWidth: 2,
                    borderColor: selected ? skin.accent : skin.subtleBorder,
                    borderRadius: 14,
                    paddingHorizontal: 14,
                    paddingVertical: 12,
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : selected
                            ? skin.controlSurface
                            : skin.background,
                    gap: 6,
                },
                focusStyle,
            ]}
        >
            <View
                style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                }}
            >
                <Text
                    style={[ss.bodyFont, { color: textColor, flexShrink: 1 }]}
                >
                    {option.title}
                </Text>
                {option.badge ? (
                    <Text
                        style={[
                            ss.tinyFont,
                            {
                                color: skin.home.onActionPrimary,
                                backgroundColor: skin.home.actionPrimary,
                                borderRadius: 9,
                                overflow: "hidden",
                                paddingHorizontal: 8,
                                paddingVertical: 2,
                            },
                        ]}
                    >
                        {option.badge}
                    </Text>
                ) : null}
            </View>
            {option.features.map((feature) => (
                <Text
                    key={`${option.key}-${feature}`}
                    style={[ss.bodyFont, { fontSize: 16, color: textColor }]}
                >
                    - {feature}
                </Text>
            ))}
            <View
                style={{
                    width: "100%",
                    justifyContent: "flex-end",
                    alignItems: "flex-end",
                }}
            >
                <Text style={[ss.bodyFont, { color: textColor }]}>
                    {formatHostedPlanPrice(option)}
                </Text>
            </View>
        </Pressable>
    );
}

/**
 * Cloud station setting-up step (; Figma `1507:8979`, component
 * `1507:8957`): an empty 44px close row, the title, the body on a glass card
 * (white ≈40% light, opaque panel dark, radius 24) and a 56px spinner centred
 * in the remaining space, with Go to Home as the only action. Leaving never
 * cancels setup: readiness is observed globally and Home's toast says when
 * the station is on (`CloudStationReadyToast`).
 */
export function HostedSetupSettingUp({
    onGoHome,
}: {
    readonly onGoHome: () => void;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    return (
        <View
            testID="hosted-setup-setting-up"
            style={{ flex: 1, gap: 8, paddingHorizontal: 16, paddingTop: 8 }}
        >
            <View style={{ height: 44 }} />
            <Text
                accessibilityRole="header"
                style={{
                    fontFamily: "JuraRegular",
                    fontSize: 28,
                    lineHeight: 36,
                    color: skin.home.text,
                }}
            >
                {t("SETTING_UP_INFRASTRUCTURE_I18N.string")}
            </Text>
            <View
                testID="hosted-setup-setting-up-card"
                style={{
                    backgroundColor: skin.panelSurface,
                    borderColor: skin.home.cardBorder,
                    borderWidth: 0.5,
                    borderRadius: 24,
                    padding: 16,
                    ...(Platform.OS === "web"
                        ? { backdropFilter: "blur(14px)" }
                        : null),
                }}
            >
                <Text
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 16,
                        lineHeight: 24,
                        color: skin.home.text,
                    }}
                >
                    {t("PROVISIONING_LEAVE_HINT_I18N.string")}
                </Text>
            </View>
            <View
                style={{
                    flex: 1,
                    minHeight: 72,
                    alignItems: "center",
                    justifyContent: "center",
                }}
            >
                <CloudSetupSpinner />
            </View>
            <View style={{ paddingBottom: 16 }}>
                <Button
                    testID="hosted-setup-go-home"
                    label={t("HOSTED_SETUP_GO_TO_HOME_I18N.string")}
                    onPress={onGoHome}
                />
            </View>
        </View>
    );
}

/** Figma spinner `1507:8976`: 56px ring, one turn per second, decorative. */
export const CLOUD_SETUP_SPINNER_TURN_MS = 1000;

/**
 * Indeterminate 56px spinner: a quarter-plus arc on a full track (geometry
 * from the Figma asset), skin capacity paint so it flips with the skin.
 * Reduce Motion holds it still (the title already says setup is running).
 */
export function CloudSetupSpinner() {
    const { skin } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const turn = React.useRef(new Animated.Value(0)).current;
    React.useEffect(() => {
        if (reducedMotion) {
            turn.setValue(0);
            return;
        }
        const loop = Animated.loop(
            Animated.timing(turn, {
                toValue: 1,
                duration: CLOUD_SETUP_SPINNER_TURN_MS,
                easing: Easing.linear,
                useNativeDriver: Platform.OS !== "web",
            }),
        );
        loop.start();
        return () => loop.stop();
    }, [reducedMotion, turn]);
    const rotate = turn.interpolate({
        inputRange: [0, 1],
        outputRange: ["0deg", "360deg"],
    });
    return (
        <Animated.View
            testID="hosted-setup-spinner"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={{ width: 56, height: 56, transform: [{ rotate }] }}
        >
            <Svg width={56} height={56} viewBox="0 0 56 56">
                <Circle
                    cx={28}
                    cy={28}
                    r={25.5}
                    stroke={skin.home.capacityTrack}
                    strokeWidth={5}
                    fill="none"
                />
                <Path
                    d="M28 2.5C32.0242 2.5 35.9912 3.4524 39.5768 5.27933C43.1623 7.10627 46.2646 9.75586 48.6299 13.0115C50.9953 16.2671 52.5565 20.0363 53.1861 24.0109C53.8156 27.9855 53.4955 32.0527 52.2519 35.8799"
                    stroke={skin.home.capacityFill}
                    strokeWidth={5}
                    strokeLinecap="round"
                    fill="none"
                />
            </Svg>
        </Animated.View>
    );
}

/**
 * Web-only setup Back. Label and chevron use the primary text token
 * (`skin.home.text`, APCA Lc ≥ 75 on the setup background in both skins;
 * the accent label measured Lc 74.6 light / 63.5 dark — F8), with the
 * shared hover 8% / press 12% paint and 2px accent focus ring.
 */
export function HostedSetupBackButton({ onPress }: { onPress: () => void }) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={onPress}
            hitSlop={12}
            style={({ pressed }) => [
                {
                    alignSelf: "flex-start",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 16,
                    paddingVertical: 12,
                    borderRadius: 12,
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : "transparent",
                },
                focusStyle,
            ]}
        >
            <View
                style={{
                    width: 12,
                    height: 12,
                    borderLeftWidth: 2,
                    borderBottomWidth: 2,
                    borderColor: skin.home.text,
                    transform: [{ rotate: "45deg" }],
                }}
            />
            <Text style={[ss.bodyFont, { color: skin.home.text }]}>Back</Text>
        </Pressable>
    );
}

/** Sign-in controls require SDK readiness as well as valid setup configuration. */
export function PrimaryActionBlock({
    onboardingAction,
    setupReady,
    authReadiness,
    authPhase,
    actionPending,
    activatePlan,
    activateOfferingsLoading,
    activateOfferingsError,
    onSignInGoogle,
    onSignInApple,
    onSignInEmailCode,
    onPurchase,
    onRestorePurchases,
    onRecoverAccess,
    recoverActionPending,
    onOpenManage,
}: {
    onboardingAction: HostedOnboardingPrimaryAction;
    setupReady: boolean;
    authReadiness: HostedAuthReadiness;
    authPhase: string;
    actionPending: boolean;
    activatePlan: HostedPlanOption | null;
    activateOfferingsLoading: boolean;
    activateOfferingsError: string | null;
    onSignInGoogle: () => void;
    onSignInApple: () => void;
    onSignInEmailCode: (email: string, code: string) => void;
    onPurchase: () => void;
    onRestorePurchases: () => void;
    onRecoverAccess: () => void;
    recoverActionPending: boolean;
    onOpenManage: () => void;
}) {
    const ss = useAppearanceStyles();
    const { t } = useTranslation();
    const [e2eEmail, setE2eEmail] = React.useState("");
    const [e2eCode, setE2eCode] = React.useState("");
    if (onboardingAction === "sign_in") {
        return (
            <View style={[ss.column]}>
                {authReadiness.status === "loading" ? (
                    <StatusText>{t("LOADING_SIGN_IN_I18N.string")}</StatusText>
                ) : null}
                {authReadiness.status === "failed" ? (
                    <>
                        <StatusText>
                            {authReadiness.error.userMessage}
                        </StatusText>
                        <ActionButton
                            testID="retry-signin-load"
                            label={t("RETRY_SIGN_IN_I18N.string")}
                            onPress={authReadiness.retry}
                            variant="secondary"
                        />
                    </>
                ) : null}
                <ActionButton
                    testID="signin-google"
                    label={t("SIGN_IN_WITH_GOOGLE_I18N.string")}
                    onPress={onSignInGoogle}
                    disabled={
                        actionPending ||
                        !setupReady ||
                        authReadiness.status !== "ready"
                    }
                    variant="primary"
                />
                {Platform.OS === "ios" ? (
                    <ActionButton
                        testID="signin-apple"
                        label={t("SIGN_IN_WITH_APPLE_I18N.string")}
                        onPress={onSignInApple}
                        disabled={
                            actionPending ||
                            !setupReady ||
                            authReadiness.status !== "ready"
                        }
                        variant="secondary"
                        leadingIcon={APPLE_SIGN_IN_ICON}
                        leadingIconTintColor={palette.black}
                    />
                ) : null}
                {isE2E() ? (
                    <View style={[ss.column, { gap: 8 }]}>
                        <E2ETextField
                            testID="e2e-email-input"
                            value={e2eEmail}
                            onChangeText={setE2eEmail}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="email-address"
                            placeholder="qa+clerk_test@example.com"
                        />
                        <E2ETextField
                            testID="e2e-code-input"
                            value={e2eCode}
                            onChangeText={setE2eCode}
                            keyboardType="number-pad"
                            placeholder="424242"
                        />
                        <ActionButton
                            testID="e2e-signin-submit"
                            label="E2E sign in"
                            onPress={() => {
                                onSignInEmailCode(
                                    e2eEmail.trim(),
                                    e2eCode.trim(),
                                );
                            }}
                            disabled={
                                actionPending ||
                                !setupReady ||
                                authReadiness.status !== "ready" ||
                                e2eEmail.trim().length === 0 ||
                                e2eCode.trim().length === 0
                            }
                            variant="secondary"
                        />
                    </View>
                ) : null}
            </View>
        );
    }

    if (onboardingAction === "activate_or_restore") {
        return (
            <View style={[ss.column]}>
                {activateOfferingsLoading ? (
                    <StatusText>Loading plans from RevenueCat...</StatusText>
                ) : null}
                {activateOfferingsError ? (
                    <StatusText>{activateOfferingsError}</StatusText>
                ) : null}
                <ActionButton
                    testID="hosted-purchase"
                    label={t("CONTINUE_I18N.string")}
                    onPress={onPurchase}
                    disabled={
                        actionPending ||
                        authPhase !== "authenticated" ||
                        !setupReady ||
                        activateOfferingsLoading ||
                        Boolean(activateOfferingsError) ||
                        (!activatePlan && !activateOfferingsError)
                    }
                    variant="primary"
                />
                <ActionButton
                    testID="hosted-restore"
                    label={t("RESTORE_PURCHASES_I18N.string")}
                    onPress={onRestorePurchases}
                    disabled={
                        actionPending ||
                        authPhase !== "authenticated" ||
                        !setupReady
                    }
                    variant="outline"
                />
                <HostedPaywallLegalLinks />
            </View>
        );
    }

    if (onboardingAction === "wait") {
        return null;
    }

    if (onboardingAction === "offline") {
        return null;
    }

    if (onboardingAction === "restore_or_manage") {
        return (
            <View style={[ss.column]}>
                <ActionButton
                    label={t("CONTINUE_RETRY_INFRA_CHECK_I18N.string")}
                    onPress={onRecoverAccess}
                    disabled={
                        actionPending ||
                        recoverActionPending ||
                        authPhase !== "authenticated" ||
                        !setupReady
                    }
                    variant="primary"
                />
                <ActionButton
                    label={t("MANAGE_SETUP_DETAILS_I18N.string")}
                    onPress={onOpenManage}
                    disabled={actionPending}
                    variant="secondary"
                />
                <ActionButton
                    testID="hosted-restore"
                    label={t("RESTORE_PURCHASES_I18N.string")}
                    onPress={onRestorePurchases}
                    disabled={
                        actionPending ||
                        recoverActionPending ||
                        authPhase !== "authenticated" ||
                        !setupReady
                    }
                    variant="secondary"
                />
            </View>
        );
    }

    return null;
}

function HostedPaywallLegalLinks() {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const termsOfUseUrl =
        Platform.OS === "ios" ? APPLE_STANDARD_EULA_URL : TERMS_OF_USE_URL;

    return (
        <View
            style={[
                ss.row,
                ss.justifyCenter,
                ss.alignCenter,
                ss.flexWrap,
                { gap: 8 },
            ]}
        >
            <HostedLegalLink
                label={t("TERMS_OF_USE_I18N.string")}
                url={termsOfUseUrl}
            />
            <Text style={[ss.tinyFont, { color: skin.home.secondaryText }]}>
                |
            </Text>
            <HostedLegalLink
                label={t("PRIVACY_POLICY_I18N.string")}
                url={PRIVACY_POLICY_URL}
            />
        </View>
    );
}

/** Underlined primary-text link (APCA ≥ 75) with the shared 2px accent focus ring. */
function HostedLegalLink({ label, url }: { label: string; url: string }) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            accessibilityRole="link"
            onPress={() => {
                void Linking.openURL(url);
            }}
            style={({ pressed }) => [
                {
                    borderRadius: 4,
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : "transparent",
                },
                focusStyle,
            ]}
        >
            <Text
                style={[
                    ss.tinyFont,
                    {
                        color: skin.home.text,
                        textDecorationLine: "underline",
                    },
                ]}
            >
                {label}
            </Text>
        </Pressable>
    );
}

/** The wrapper draws the focus ring; RN types lack CSS `outline-style`. */
const WEB_INPUT_WITHOUT_OUTLINE =
    Platform.OS === "web"
        ? ({ outlineStyle: "none" } as unknown as TextStyle)
        : null;

/** E2E-only email/code field; its wrapper draws the shared 2px accent focus ring. */
function E2ETextField({
    testID,
    ...props
}: Pick<
    TextInputProps,
    | "value"
    | "onChangeText"
    | "autoCapitalize"
    | "autoCorrect"
    | "keyboardType"
    | "placeholder"
> & { testID: string }) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { focusStyle, onFocus, onBlur } = useControlInteraction(skin.accent);
    return (
        <View style={[{ borderRadius: 12 }, focusStyle]}>
            <TextInput
                {...props}
                testID={testID}
                accessibilityLabel={testID}
                onFocus={onFocus}
                onBlur={onBlur}
                placeholderTextColor={skin.mutedText}
                style={[
                    ss.bodyFont,
                    ss.blackText,
                    {
                        borderWidth: 1,
                        borderColor: skin.subtleBorder,
                        borderRadius: 12,
                        minHeight: 48,
                        paddingHorizontal: 12,
                        backgroundColor: skin.background,
                    },
                    WEB_INPUT_WITHOUT_OUTLINE,
                ]}
            />
        </View>
    );
}

export function StatusText(props: React.PropsWithChildren) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    return (
        <Text
            style={[
                ss.tinyFont,
                ss.blackText,
                {
                    borderWidth: 1,
                    borderColor: skin.subtleBorder,
                    borderRadius: 10,
                    padding: 10,
                    backgroundColor: skin.statusSurface,
                },
            ]}
        >
            {props.children}
        </Text>
    );
}

/**
 * Setup action with button semantics, including disabled state, on native and
 * web. Plain actions are the shared `Button` (F8, Figma setup sign-in
 * `1453:6029`): primary is the design's solid `home.actionPrimary` fill with
 * the `home.onActionPrimary` label, secondary the control surface with the
 * skin text colour, both with the shared hover/press paint and 2px accent
 * focus ring. The old pale gradient's label measured APCA Lc ≈ 46.
 */
export function ActionButton({
    label,
    onPress,
    disabled,
    variant,
    leadingIcon,
    leadingIconTintColor,
    testID,
}: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    variant: ActionButtonVariant;
    /** Leading mark (Sign in with Apple, iOS only). */
    leadingIcon?: number;
    leadingIconTintColor?: string;
    testID?: string;
}) {
    if (variant === "outline") {
        return (
            <OutlineActionButton
                label={label}
                onPress={onPress}
                disabled={disabled}
                testID={testID}
            />
        );
    }
    if (leadingIcon === undefined) {
        return (
            <Button
                label={label}
                onPress={onPress}
                variant={variant}
                disabled={disabled}
                testID={testID}
            />
        );
    }
    return (
        <IconActionButton
            label={label}
            onPress={onPress}
            disabled={disabled}
            variant={variant}
            leadingIcon={leadingIcon}
            leadingIconTintColor={leadingIconTintColor}
            testID={testID}
        />
    );
}

/**
 * Figma Button “Outline” on Choose a plan (, `1453:6048`): 48px,
 * radius 12, control surface, 1.5px border in the skin text colour so it
 * matches its label in both skins (`skin.text`; the shared secondary
 * `Button` draws an accent border). Shared hover 8% / press 12% paint and
 * 2px accent focus ring; disabled keeps the label and dashes the border.
 */
function OutlineActionButton({
    label,
    onPress,
    disabled = false,
    testID,
}: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    testID?: string;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => {
                if (!disabled) onPress();
            }}
            style={({ pressed }) => [
                {
                    minHeight: 48,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1.5,
                    borderStyle: disabled ? "dashed" : "solid",
                    borderColor: skin.text,
                    backgroundColor:
                        !disabled && pressed
                            ? skin.bottomNav.pressed
                            : !disabled && hovered
                              ? skin.bottomNav.hover
                              : skin.controlSurface,
                },
                focusStyle,
            ]}
        >
            <Text style={[BUTTON_LABEL_FONT, { color: skin.text }]}>
                {label}
            </Text>
        </Pressable>
    );
}

/** Action with a leading mark, with the shared hover paint and focus ring. */
function IconActionButton({
    label,
    onPress,
    disabled,
    variant,
    leadingIcon,
    leadingIconTintColor,
    testID,
}: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    variant: ActionButtonVariant;
    leadingIcon: number;
    leadingIconTintColor?: string;
    testID?: string;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );

    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            style={({ pressed }) => [
                {
                    borderWidth: hovered || pressed ? 2 : 1,
                    borderColor: skin.accent,
                    borderRadius: 12,
                    height: 48,
                    paddingHorizontal: 14,
                    justifyContent: "center",
                    alignItems: "center",
                    overflow: "hidden",
                    backgroundColor: disabled
                        ? skin.setupButtons.disabledSurface
                        : variant === "primary"
                          ? skin.setupButtons.primarySurface
                          : skin.setupButtons.secondarySurface,
                },
                focusStyle,
            ]}
            onPress={onPress}
            disabled={disabled}
        >
            <View style={[ss.row, ss.alignCenter, ss.justifyCenter]}>
                <View
                    style={{
                        backgroundColor: palette.white,
                        padding: 5,
                        borderRadius: 20,
                        borderWidth: 1,
                        borderColor: skin.accent,
                    }}
                >
                    <ExpoImage
                        source={leadingIcon}
                        contentFit="contain"
                        style={{
                            width: 18,
                            height: 18,
                            tintColor: leadingIconTintColor,
                        }}
                    />
                </View>
                <Text
                    style={[ss.bodyFont, ss.centeredText, { color: skin.text }]}
                >
                    {label}
                </Text>
            </View>
        </Pressable>
    );
}
