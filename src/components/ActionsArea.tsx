/*
 * Copyright (c) 2025, Psiphon Inc.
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
import React from "react";
import { useTranslation } from "react-i18next";
import {
    ActivityIndicator,
    type LayoutChangeEvent,
    Platform,
    Pressable,
    Text,
    View,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";
import { useHostedPromotion } from "@/src/hosted-promotion/HostedPromotion";
import { HostedPromotionCloseButton } from "@/src/hosted-promotion/HostedPromotionCloseButton";

export type HomeHostedCallToActionMode =
    | "loading"
    | "setup"
    | "restore"
    | "preparing"
    | "share";

/**
 * Home cards that sit 12 above the nav (Figma `1458:6589`). Provisioning and
 * renewal take precedence over the hosted call to action. Without a Cloud
 * station: dismissable “Set up Conduit Cloud” promotion (60-day suppression;
 * web keeps a plain hosting action). Signed out after a previous hosted sign-in:
 * “Sign in to Conduit Cloud” (Primary, not dismissible) — never a fabricated
 * live Cloud card. Signed out, Cloud ownership is unknown (only the remembered
 * sign-in provider is), so the copy promises the account, not a station.
 * Pairing (`share` mode) lives on the header PP button, so it adds no card here.
 */
export function ActionsArea({
    hostedCallToActionMode,
    hasRecentHostedSignIn,
    showProvisioning,
    showRenew,
    renewExpiresAt,
    onRenew,
    onHostedCallToActionPress,
    onLayout,
}: {
    hostedCallToActionMode: HomeHostedCallToActionMode;
    hasRecentHostedSignIn?: boolean;
    showProvisioning?: boolean;
    showRenew?: boolean;
    renewExpiresAt?: string;
    onRenew?: () => void;
    onHostedCallToActionPress?: () => void;
    onLayout?: (event: LayoutChangeEvent) => void;
}): React.ReactNode {
    const { t } = useTranslation();
    const promotion = useHostedPromotion();
    const mode = hostedCallToActionMode;
    const press = () => onHostedCallToActionPress?.();

    let content: React.ReactNode = null;
    if (showProvisioning) {
        content = <ProvisioningStatusCard />;
    } else if (showRenew && onRenew) {
        content = (
            <HomeCard
                title={t("RENEW_SUBSCRIPTION_I18N.string")}
                body={t("RENEW_SUBSCRIPTION_DESCRIPTION_I18N.string", {
                    expiresAt: renewExpiresAt ?? "",
                })}
            >
                <HomeCardButton
                    testID="home-renew"
                    label={t("RENEW_SUBSCRIPTION_I18N.string")}
                    onPress={onRenew}
                />
            </HomeCard>
        );
    } else if (showRenew) {
        content = null;
    } else if (mode === "loading" || mode === "preparing") {
        content = (
            <HomeCardButton
                testID="hosted-cta"
                variant="outline"
                loading
                label={
                    mode === "loading"
                        ? t("LOADING_HOSTED_STATUS_I18N.string")
                        : t("PREPARING_PERSONAL_PAIRING_I18N.string")
                }
                onPress={press}
            />
        );
    } else if (mode === "restore") {
        content = (
            <HomeCard
                title={t("RESTORE_YOUR_CONDUIT_I18N.string")}
                body={t("RESTORE_CONDUIT_DESCRIPTION_I18N.string")}
            >
                <HomeCardButton
                    testID="hosted-cta"
                    label={t("RESTORE_YOUR_CONDUIT_I18N.string")}
                    onPress={press}
                />
            </HomeCard>
        );
    } else if (mode === "setup" && hasRecentHostedSignIn) {
        content = (
            <HomeCard
                testID="home-cloud-sign-in"
                title={t("HOME_SIGN_IN_CLOUD_TITLE_I18N.string")}
                body={t("HOME_SIGN_IN_CLOUD_BODY_I18N.string")}
            >
                <HomeCardButton
                    testID="hosted-cta"
                    label={t("SIGN_IN_I18N.string")}
                    onPress={press}
                />
            </HomeCard>
        );
    } else if (mode === "setup" && promotion.visible) {
        content = (
            <HomeCard
                testID="home-hosted-promotion"
                title={t("HOME_SET_UP_CLOUD_TITLE_I18N.string")}
                body={t("HOME_SET_UP_CLOUD_BODY_I18N.string")}
                dismissible
            >
                <HomeCardButton
                    testID="hosted-cta"
                    variant="outline"
                    label={t("HOME_SET_UP_CLOUD_ACTION_I18N.string")}
                    onPress={press}
                />
            </HomeCard>
        );
    } else if (mode === "setup" && Platform.OS === "web") {
        // Web must never lose its hosting entry point; native may omit it.
        content = (
            <HomeCardButton
                testID="hosted-cta"
                variant="outline"
                label={t("HOST_A_STATION_I18N.string")}
                onPress={press}
            />
        );
    }

    if (!content) return null;
    return (
        <View testID="home-cards" onLayout={onLayout} style={{ gap: 12 }}>
            {content}
        </View>
    );
}

/** Glass Home card with title, body and full-width action; optional promotional X. */
function HomeCard({
    title,
    body,
    dismissible = false,
    testID,
    children,
}: {
    readonly title: string;
    readonly body: string;
    readonly dismissible?: boolean;
    readonly testID?: string;
    readonly children: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID={testID}
            style={{
                backgroundColor: skin.home.homeCardSurface,
                borderColor: skin.home.cardBorder,
                borderWidth: 0.5,
                borderRadius: 24,
                padding: 16,
                gap: 8,
                // Content scrolls beneath the pinned card; web adds the 14px glass blur.
                ...(Platform.OS === "web"
                    ? { backdropFilter: "blur(14px)" }
                    : null),
            }}
        >
            <Text
                accessibilityRole="header"
                style={{
                    fontFamily: "JuraBold",
                    fontSize: 18,
                    lineHeight: 23,
                    color: skin.home.text,
                    // Reserve the 44px dismissal target beside the title.
                    paddingRight: dismissible ? 40 : 0,
                }}
            >
                {title}
            </Text>
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    color: skin.home.text,
                }}
            >
                {body}
            </Text>
            {children}
            {dismissible ? <HostedPromotionCloseButton /> : null}
        </View>
    );
}

/** 48px full-width Primary/Outline action; disabled keeps readable full-opacity text. */
function HomeCardButton({
    label,
    onPress,
    testID,
    variant = "primary",
    loading = false,
}: {
    readonly label: string;
    readonly onPress: () => void;
    readonly testID: string;
    readonly variant?: "primary" | "outline";
    readonly loading?: boolean;
}) {
    const { skin } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const primary = variant === "primary" && !loading;
    const foreground = primary ? skin.home.onActionPrimary : skin.home.text;
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: loading, busy: loading }}
            disabled={loading}
            onPress={onPress}
            style={[
                {
                    minHeight: 48,
                    borderRadius: 12,
                    paddingHorizontal: 16,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    backgroundColor: primary
                        ? skin.home.actionPrimary
                        : hovered
                          ? skin.home.homeCardSurface
                          : skin.home.outlineSurface,
                    borderWidth: primary ? (hovered ? 2 : 0) : 1.5,
                    borderStyle: loading ? "dashed" : "solid",
                    borderColor: skin.home.outlineBorder,
                },
                focusStyle,
            ]}
        >
            {loading ? (
                <ActivityIndicator
                    accessible={false}
                    animating={!reducedMotion}
                    size="small"
                    color={foreground}
                />
            ) : null}
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 16,
                    lineHeight: 22,
                    letterSpacing: 0.32,
                    color: foreground,
                }}
            >
                {label}
            </Text>
        </Pressable>
    );
}

function ProvisioningStatusCard() {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const reducedMotion = useReducedMotionPreference();
    return (
        <View
            testID="home-provisioning"
            accessibilityRole="progressbar"
            accessibilityLabel={t("SETTING_UP_INFRASTRUCTURE_I18N.string")}
            style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                minHeight: 48,
                paddingHorizontal: 16,
                borderRadius: 24,
                borderWidth: 0.5,
                borderColor: skin.home.cardBorder,
                backgroundColor: skin.home.homeCardSurface,
            }}
        >
            <ActivityIndicator
                accessible={false}
                animating={!reducedMotion}
                size="small"
                color={skin.home.text}
            />
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 16,
                    color: skin.home.text,
                }}
            >
                {t("SETTING_UP_INFRASTRUCTURE_I18N.string")}
            </Text>
        </View>
    );
}
