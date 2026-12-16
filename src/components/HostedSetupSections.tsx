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
    View,
} from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { isE2E } from "@/src/common/e2e";
import {
    CloudSetupCard,
    CloudSetupCardText,
    CloudSetupFrame,
    CloudSetupNotice,
    CloudSetupSmallPrint,
} from "@/src/components/CloudSetupFrame";
import { BUTTON_LABEL_FONT, Button } from "@/src/components/ui/Button";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";
import { useTextInputAccent } from "@/src/components/ui/textInputAccent";
import { webTextStyle } from "@/src/components/ui/webStyle";
import {
    APPLE_STANDARD_EULA_URL,
    PRIVACY_POLICY_URL,
    TERMS_OF_USE_URL,
} from "@/src/constants";
import { useReducedMotionPreference } from "@/src/hooks";
import type { HostedAuthReadiness } from "@/src/hosted/auth/types";
import { HostedOnboardingPrimaryAction } from "@/src/hosted/experience/onboarding";
import type { HostedSignOutCleanupNotice } from "@/src/hosted/experience/useHostedSignOutCleanupNotice";
import { HostedPlanOption, splitHostedPlanPrice } from "@/src/hosted/planUtils";
import { palette } from "@/src/styles";

type ActionButtonVariant = "primary" | "secondary" | "outline";

const APPLE_SIGN_IN_ICON = require("@/assets/images/apple.png");

/**
 * Choose a plan content (Figma `1453:6048`, step 2 of 2): the plan radios
 * (gap 12) inside `CloudSetupFrame`, whose title row carries “Choose a
 * plan” (`hosted-plan-title`). Loading and catalog errors show as inline
 * notices with Retry.
 */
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
    const { t } = useTranslation();
    return (
        <View style={{ gap: 12 }}>
            {offeringsLoading ? (
                <StatusText>Loading plan options from RevenueCat...</StatusText>
            ) : null}
            {options.length > 0 ? (
                <View
                    testID="hosted-plan-options"
                    accessibilityRole="radiogroup"
                    accessibilityLabel={t("CHOOSE_A_PLAN_I18N.string")}
                    style={{ gap: 12 }}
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
                    variant="outline"
                />
            ) : null}
        </View>
    );
}

/**
 * Plan card (Figma `1453:6057`/`1453:6067`), a radio in the plan
 * `radiogroup`: the setup glass card (`home.cardSurface`, radius 24,
 * padding 16, gap 6) with a 0.5px `cardBorder`, or a 2px accent border when
 * checked; header = 20px radio glyph (filled when checked), Jura Bold 16
 * title and the action-pill badge (Bold 12, `home.onActionPrimary` on
 * `home.actionPrimary`); price Jura Bold 26 with its period Medium 12, 30px
 * in; the catalog features as Medium 14/20 text. Shared hover 8% / press
 * 12% paint and accent focus ring; `glassCardMarker` for the APCA floor.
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
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const card = useGlassCardSurface(24);
    const textColor = skin.home.text;
    const price = splitHostedPlanPrice(option);
    const testID = `plan-${option.matchedPlanId ?? option.key}`;
    return (
        <Pressable
            {...interaction}
            {...glassCardMarker(skin.id)}
            testID={testID}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            // react-native-web drops `accessibilityState.checked` for radios.
            aria-checked={selected}
            onPress={() => {
                onSelect(option);
            }}
            style={[
                {
                    ...card.surfaceStyle,
                    borderWidth: selected ? 2 : 0.5,
                    // Selection must not move the content: 1.5px less padding.
                    padding: selected ? 14.5 : 16,
                    borderColor: selected ? skin.accent : skin.home.cardBorder,
                    borderRadius: 24,
                    gap: 6,
                },
                focusStyle,
            ]}
        >
            {({ pressed }) => (
                <>
                    {card.backdrop}
                    {pressed || hovered ? (
                        // Hover 8% / press 12% wash over the glass (the
                        // native blur backdrop paints above the view's own
                        // background, so the wash is a layer, not a fill).
                        <View
                            testID={`${testID}-wash`}
                            pointerEvents="none"
                            style={{
                                position: "absolute",
                                top: 0,
                                right: 0,
                                bottom: 0,
                                left: 0,
                                borderRadius: 24,
                                backgroundColor: pressed
                                    ? skin.bottomNav.pressed
                                    : skin.bottomNav.hover,
                            }}
                        />
                    ) : null}
                    <PlanCardContent
                        option={option}
                        selected={selected}
                        textColor={textColor}
                        price={price}
                        testID={testID}
                    />
                </>
            )}
        </Pressable>
    );
}

function PlanCardContent({
    option,
    selected,
    textColor,
    price,
    testID,
}: {
    readonly option: HostedPlanOption;
    readonly selected: boolean;
    readonly textColor: string;
    readonly price: ReturnType<typeof splitHostedPlanPrice>;
    readonly testID: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <>
            <View
                style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                }}
            >
                <PlanRadioGlyph selected={selected} />
                <Text
                    style={{
                        flex: 1,
                        fontFamily: "JuraBold",
                        fontSize: 16,
                        lineHeight: 19,
                        color: textColor,
                    }}
                >
                    {option.title}
                </Text>
                {option.badge ? (
                    <View
                        style={{
                            backgroundColor: skin.home.actionPrimary,
                            borderRadius: 99,
                            paddingHorizontal: 8,
                            paddingVertical: 2,
                        }}
                    >
                        <Text
                            style={{
                                fontFamily: "JuraBold",
                                fontSize: 12,
                                lineHeight: 14,
                                color: skin.home.onActionPrimary,
                            }}
                        >
                            {option.badge}
                        </Text>
                    </View>
                ) : null}
            </View>
            <View
                testID={`${testID}-price`}
                style={{
                    flexDirection: "row",
                    alignItems: "baseline",
                    gap: 4,
                    paddingLeft: 30,
                }}
            >
                <Text
                    style={{
                        fontFamily: "JuraBold",
                        fontSize: 26,
                        lineHeight: 31,
                        color: textColor,
                    }}
                >
                    {price.amount}
                </Text>
                {price.period ? (
                    <Text
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 12,
                            lineHeight: 14,
                            color: textColor,
                        }}
                    >
                        / {price.period}
                    </Text>
                ) : null}
            </View>
            {option.features.map((feature) => (
                <Text
                    key={`${option.key}-${feature}`}
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 14,
                        lineHeight: 20,
                        color: textColor,
                    }}
                >
                    {feature}
                </Text>
            ))}
        </>
    );
}

/** Figma radio (`1453:6059`): 20px, 2px ring, filled when checked (accent). */
function PlanRadioGlyph({ selected }: { readonly selected: boolean }) {
    const { skin } = useAppAppearance();
    return (
        <Svg width={20} height={20} viewBox="0 0 20 20" aria-hidden>
            <Circle
                cx={10}
                cy={10}
                r={9}
                stroke={skin.accent}
                strokeWidth={2}
                fill={selected ? skin.accent : "none"}
            />
        </Svg>
    );
}

/**
 * Cloud station setting-up step (Figma `1507:8979`, component
 * `1507:8957`, S3 step 5c): `CloudSetupFrame` with an empty close row (no
 * step pill, no ×), the title, the body on the setup glass card and a 56px
 * spinner centred in the remaining space, with Go to Home as the only
 * action. Leaving never
 * cancels setup: readiness is observed globally and Home's toast says when
 * the station is on (`CloudStationReadyToast`).
 */
export function HostedSetupSettingUp({
    onGoHome,
    returnToConduitNotice = null,
}: {
    readonly onGoHome: () => void;
    /** W4: for a purchase opened from Conduit for desktop, where to go next. */
    readonly returnToConduitNotice?: string | null;
}) {
    const { t } = useTranslation();
    return (
        <CloudSetupFrame
            testID="hosted-setup-setting-up"
            title={t("SETTING_UP_INFRASTRUCTURE_I18N.string")}
            footer={
                <Button
                    testID="hosted-setup-go-home"
                    label={t("HOSTED_SETUP_GO_TO_HOME_I18N.string")}
                    onPress={onGoHome}
                />
            }
        >
            <CloudSetupCard testID="hosted-setup-setting-up-card">
                <CloudSetupCardText>
                    {t("PROVISIONING_LEAVE_HINT_I18N.string")}
                </CloudSetupCardText>
            </CloudSetupCard>
            {returnToConduitNotice ? (
                <CloudSetupCard testID="desktop-handoff-return">
                    <CloudSetupCardText>
                        {returnToConduitNotice}
                    </CloudSetupCardText>
                </CloudSetupCard>
            ) : null}
            <View
                style={{
                    flexGrow: 1,
                    minHeight: 96,
                    alignItems: "center",
                    justifyContent: "center",
                }}
            >
                <CloudSetupSpinner />
            </View>
        </CloudSetupFrame>
    );
}

/** One status line (error or notice) shown as an inline notice above the actions. */
export interface HostedSetupStatusMessage {
    readonly text: string;
    readonly testID?: string;
}

type PrimaryActionProps = React.ComponentProps<typeof PrimaryActionBlock>;

function StatusMessages({
    messages,
}: {
    readonly messages: readonly HostedSetupStatusMessage[];
}) {
    return (
        <>
            {messages.map((message) => (
                <StatusText
                    key={`${message.testID ?? ""}:${message.text}`}
                    testID={message.testID}
                >
                    {message.text}
                </StatusText>
            ))}
        </>
    );
}

/**
 * S3 step 2 · Sign in (Figma `1453:6029`, “Step 1 of 2”): title, the
 * explanation on the setup glass card (`hosted-setup-explanation`), then
 * at the bottom any notices, Sign in with Google (Apple too on iOS; the E2E
 * email/code fields in E2E builds) and the privacy small print.
 */
export function HostedSetupSignInStep({
    step,
    headline,
    body,
    onClose,
    setupIncomplete,
    statusMessages,
    actions,
    signOutCleanup = null,
}: {
    readonly step: number | null;
    readonly headline: string;
    readonly body: string;
    readonly onClose: () => void;
    readonly setupIncomplete: boolean;
    readonly statusMessages: readonly HostedSetupStatusMessage[];
    readonly actions: Omit<PrimaryActionProps, "onboardingAction">;
    /**
     * Signed out, but the saved sign-in couldn't be removed: its Try again,
     * after the status messages (which carry its warning, see
     * `signOutCleanupStatusMessage`).
     */
    readonly signOutCleanup?: HostedSignOutCleanupNotice | null;
}) {
    const { t } = useTranslation();
    return (
        <CloudSetupFrame
            testID="hosted-setup-sign-in"
            art
            step={step}
            onClose={onClose}
            title={headline}
            footer={
                <>
                    <StatusMessages messages={statusMessages} />
                    {signOutCleanup ? (
                        <ActionButton
                            testID="hosted-sign-out-cleanup-retry"
                            label={signOutCleanup.retryLabel}
                            onPress={signOutCleanup.onRetry}
                            disabled={signOutCleanup.pending}
                            variant="outline"
                        />
                    ) : null}
                    <PrimaryActionBlock
                        {...actions}
                        onboardingAction="sign_in"
                    />
                </>
            }
        >
            <CloudSetupCard>
                <CloudSetupCardText testID="hosted-setup-explanation">
                    {body}
                </CloudSetupCardText>
            </CloudSetupCard>
            {setupIncomplete ? (
                <StatusText>{t("SETUP_INCOMPLETE_I18N.string")}</StatusText>
            ) : null}
        </CloudSetupFrame>
    );
}

/**
 * S3 step 4 · Choose a plan (Figma `1453:6048`, “Step 2 of 2”; 5b adds the
 * “Purchase cancelled…” inline notice): title, the plan radios 24px below
 * it (intentionally more room; Figma draws 8), then any notices, Continue,
 * Restore purchases (Outline) and the legal links. Renewal hides the pill.
 */
export function HostedSetupPlanStep({
    step,
    onClose,
    selection,
    setupIncomplete,
    statusMessages,
    actions,
    purchaseAccountLabel = null,
}: {
    readonly step: number | null;
    /** The account the plan is bought for, shown under the title (desktop handoff). */
    readonly purchaseAccountLabel?: string | null;
    readonly onClose: () => void;
    readonly selection: React.ComponentProps<typeof HostedPlanSelection>;
    readonly setupIncomplete: boolean;
    readonly statusMessages: readonly HostedSetupStatusMessage[];
    readonly actions: Omit<PrimaryActionProps, "onboardingAction">;
}) {
    const { t } = useTranslation();
    return (
        <CloudSetupFrame
            testID="hosted-setup-plan"
            step={step}
            onClose={onClose}
            title={t("CHOOSE_A_PLAN_I18N.string")}
            titleTestID="hosted-plan-title"
            titleRowTestID="hosted-plan-title-row"
            footer={
                <>
                    <StatusMessages messages={statusMessages} />
                    <PrimaryActionBlock
                        {...actions}
                        onboardingAction="activate_or_restore"
                    />
                </>
            }
        >
            {purchaseAccountLabel ? (
                <CloudSetupSmallPrint testID="hosted-plan-account">
                    {purchaseAccountLabel}
                </CloudSetupSmallPrint>
            ) : null}
            <View style={{ height: 16 }} />
            <HostedPlanSelection {...selection} />
            {setupIncomplete ? (
                <StatusText>{t("SETUP_INCOMPLETE_I18N.string")}</StatusText>
            ) : null}
        </CloudSetupFrame>
    );
}

/**
 * Setup states S3 doesn't draw (needs attention, offline, web renewal via
 * the billing portal, signed in and ready) in the same frame: title, the
 * body on the setup glass card, optional extra content, then notices and
 * the actions at the bottom.
 */
export function HostedSetupMessageStep({
    testID,
    title,
    body,
    onClose,
    statusMessages = [],
    children,
    footer,
}: {
    readonly testID?: string;
    readonly title: string;
    readonly body?: string;
    readonly onClose: () => void;
    readonly statusMessages?: readonly HostedSetupStatusMessage[];
    readonly children?: React.ReactNode;
    readonly footer?: React.ReactNode;
}) {
    return (
        <CloudSetupFrame
            testID={testID}
            onClose={onClose}
            title={title}
            footer={
                <>
                    <StatusMessages messages={statusMessages} />
                    {footer}
                </>
            }
        >
            {body ? (
                <CloudSetupCard>
                    <CloudSetupCardText>{body}</CloudSetupCardText>
                </CloudSetupCard>
            ) : null}
            {children}
        </CloudSetupFrame>
    );
}

/**
 * Loading/transition states in the setup frame: close × (omitted when
 * leaving isn't possible, e.g. while handing sign-in to the desktop) and a
 * centred spinner.
 */
export function HostedSetupBusyStep({
    message,
    onClose,
}: {
    readonly message: string;
    readonly onClose?: () => void;
}) {
    const { skin } = useAppAppearance();
    return (
        <CloudSetupFrame testID="hosted-setup-busy" onClose={onClose}>
            <View
                style={{
                    flexGrow: 1,
                    minHeight: 160,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 16,
                }}
            >
                <CloudSetupSpinner />
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 16,
                        lineHeight: 24,
                        textAlign: "center",
                        color: skin.home.text,
                    }}
                >
                    {message}
                </Text>
            </View>
        </CloudSetupFrame>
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
                    // Figma `1507:8976`: white 55% track on the light
                    // backdrop; dark keeps the capacity track.
                    stroke={
                        skin.statusBar === "dark"
                            ? "rgba(255,255,255,0.55)"
                            : skin.home.capacityTrack
                    }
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
    onSignInTicket,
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
    onSignInTicket?: (ticket: string) => void;
    onPurchase: () => void;
    onRestorePurchases: () => void;
    onRecoverAccess: () => void;
    recoverActionPending: boolean;
    onOpenManage: () => void;
}) {
    const { t } = useTranslation();
    const [e2eEmail, setE2eEmail] = React.useState("");
    const [e2eCode, setE2eCode] = React.useState("");
    const [e2eTicket, setE2eTicket] = React.useState("");
    if (onboardingAction === "sign_in") {
        return (
            <View style={{ gap: 8 }}>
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
                            variant="outline"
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
                <CloudSetupSmallPrint testID="hosted-setup-privacy-note">
                    {t("CLOUD_SETUP_PRIVACY_NOTE_I18N.string")}
                </CloudSetupSmallPrint>
                {isE2E() ? (
                    <View style={{ gap: 8 }}>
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
                        {onSignInTicket ? (
                            <E2ETextField
                                testID="e2e-ticket-input"
                                value={e2eTicket}
                                onChangeText={setE2eTicket}
                                autoCapitalize="none"
                                autoCorrect={false}
                                spellCheck={false}
                                autoComplete="off"
                                textContentType="none"
                                secureTextEntry={true}
                                placeholder="Clerk sign-in ticket"
                            />
                        ) : null}
                        <ActionButton
                            testID="e2e-signin-submit"
                            label="E2E sign in"
                            onPress={() => {
                                const trimmedTicket = e2eTicket.trim();
                                if (
                                    trimmedTicket.length > 0 &&
                                    onSignInTicket
                                ) {
                                    onSignInTicket(trimmedTicket);
                                    return;
                                }
                                onSignInEmailCode(
                                    e2eEmail.trim(),
                                    e2eCode.trim(),
                                );
                            }}
                            disabled={
                                actionPending ||
                                !setupReady ||
                                authReadiness.status !== "ready" ||
                                (!(
                                    e2eTicket.trim().length > 0 &&
                                    Boolean(onSignInTicket)
                                ) &&
                                    (e2eEmail.trim().length === 0 ||
                                        e2eCode.trim().length === 0))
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
            <View style={{ gap: 8 }}>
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
            <View style={{ gap: 8 }}>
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
                    variant="outline"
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
                    variant="outline"
                />
            </View>
        );
    }

    return null;
}

/** Figma legal links (`1453:6094`): 12px underlined, 16 apart, centred. */
function HostedPaywallLegalLinks() {
    const { t } = useTranslation();
    const termsOfUseUrl =
        Platform.OS === "ios" ? APPLE_STANDARD_EULA_URL : TERMS_OF_USE_URL;

    return (
        <View
            style={{
                flexDirection: "row",
                justifyContent: "center",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 16,
            }}
        >
            <HostedLegalLink
                label={t("TERMS_OF_USE_I18N.string")}
                url={termsOfUseUrl}
            />
            <HostedLegalLink
                label={t("PRIVACY_POLICY_I18N.string")}
                url={PRIVACY_POLICY_URL}
            />
        </View>
    );
}

/** Underlined primary-text link (APCA ≥ 75) with the shared 2px accent focus ring. */
function HostedLegalLink({ label, url }: { label: string; url: string }) {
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
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 12,
                    lineHeight: 16,
                    color: skin.home.text,
                    textDecorationLine: "underline",
                }}
            >
                {label}
            </Text>
        </Pressable>
    );
}

/** The wrapper draws the focus ring, so the input drops its own outline. */
const WEB_INPUT_WITHOUT_OUTLINE =
    Platform.OS === "web" ? webTextStyle({ outlineStyle: "none" }) : null;

/** E2E-only email/code/ticket field; its wrapper draws the shared 2px accent focus ring. */
function E2ETextField({
    testID,
    ...props
}: Pick<
    TextInputProps,
    | "value"
    | "onChangeText"
    | "autoCapitalize"
    | "autoCorrect"
    | "autoComplete"
    | "spellCheck"
    | "textContentType"
    | "secureTextEntry"
    | "keyboardType"
    | "placeholder"
> & { testID: string }) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { focusStyle, onFocus, onBlur } = useControlInteraction(skin.accent);
    const inputAccent = useTextInputAccent();
    return (
        <View style={[{ borderRadius: 12 }, focusStyle]}>
            <TextInput
                {...props}
                testID={testID}
                accessibilityLabel={testID}
                onFocus={onFocus}
                onBlur={onBlur}
                placeholderTextColor={skin.mutedText}
                {...inputAccent}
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

/** Setup status, error or notice: the Figma inline notice (`CloudSetupNotice`). */
export function StatusText(
    props: React.PropsWithChildren<{ readonly testID?: string }>,
) {
    return (
        <CloudSetupNotice testID={props.testID}>
            {props.children}
        </CloudSetupNotice>
    );
}

/**
 * Setup action with button semantics, including disabled state, on native and
 * web. Plain actions are the shared `Button` (Figma setup sign-in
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
 * Figma Button “Outline” on Choose a plan (`1453:6048`): 48px,
 * radius 12, control surface, 1.5px border in the setup text colour so it
 * matches its label in both skins (`home.text`; the shared secondary
 * `Button` draws an accent border, Figma's Outline `#4E3677` — the text colour
 * is intended). Shared hover 8% / press 12% paint and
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
                    borderColor: skin.home.text,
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
            <Text style={[BUTTON_LABEL_FONT, { color: skin.home.text }]}>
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
