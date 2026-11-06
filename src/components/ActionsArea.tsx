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
import { BUTTON_LABEL_FONT, Button } from "@/src/components/ui/Button";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";
import { useReducedMotionPreference } from "@/src/hooks";
import { useHostedPromotion } from "@/src/hosted-promotion/HostedPromotion";
import { HostedPromotionCloseButton } from "@/src/hosted-promotion/HostedPromotionCloseButton";

export type HomeHostedCallToActionMode =
    | "loading"
    | "setup"
    | "restore"
    | "preparing"
    | "share";

/** Which Home card `ActionsArea` shows, in precedence order (null: none). */
export type HomeActionCard =
    | "provisioning"
    | "renew"
    | "loading"
    | "restore"
    | "sign-in"
    | "promotion";

/**
 * Whether Home's Cloud cards (Set up Cloud, Restore, Sign in) carry the ×
 * and honour the shared 60-day dismissal. Web has no local station, so Cloud
 * is its whole purpose: web always shows the card for its state and ignores
 * any stored dismissal.
 */
export function isHomeCloudCardDismissible(
    platform: string = Platform.OS,
): boolean {
    return platform !== "web";
}

/** Pure precedence behind `ActionsArea` (which Home card, if any). */
export function resolveHomeActionCard({
    mode,
    hasRecentHostedSignIn = false,
    showProvisioning = false,
    showRenew = false,
    canRenew = false,
    promotionVisible,
    platform = Platform.OS,
}: {
    readonly mode: HomeHostedCallToActionMode;
    readonly hasRecentHostedSignIn?: boolean;
    readonly showProvisioning?: boolean;
    readonly showRenew?: boolean;
    readonly canRenew?: boolean;
    readonly promotionVisible: boolean;
    readonly platform?: string;
}): HomeActionCard | null {
    if (showProvisioning) return "provisioning";
    if (showRenew) return canRenew ? "renew" : null;
    if (mode === "loading" || mode === "preparing") return "loading";
    // On native, Restore, Sign in and Set up Cloud share one 60-day
    // dismissal that leaves no card; web's Cloud cards are never dismissed.
    const cloudCardVisible =
        !isHomeCloudCardDismissible(platform) || promotionVisible;
    if (mode === "restore") return cloudCardVisible ? "restore" : null;
    if (mode === "setup" && cloudCardVisible)
        return hasRecentHostedSignIn ? "sign-in" : "promotion";
    return null;
}

/**
 * Home cards (Figma `1458:6589`) in the top slot of Home's scrolling feed,
 * above the Personal Pairing and station cards; never overlaid. Provisioning and
 * renewal take precedence over the hosted call to action. Without a Cloud
 * station: “Set up Conduit Cloud” promotion. An expired Cloud station:
 * “Restore your Cloud station” (Primary). Signed out after a previous hosted
 * sign-in: “Sign in to Conduit Cloud” (Primary), with a note saying why it
 * appears — never a fabricated live Cloud card. Signed out, Cloud ownership is
 * unknown (only the remembered sign-in provider is), so the copy promises the
 * account, not a station. On native these three cards carry the × and share
 * one 60-day suppression that leaves no card; on web they have no × and
 * always show (`isHomeCloudCardDismissible`).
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
    const dismissible = isHomeCloudCardDismissible();

    const card = resolveHomeActionCard({
        mode,
        hasRecentHostedSignIn,
        showProvisioning,
        showRenew,
        canRenew: onRenew != null,
        promotionVisible: promotion.visible,
    });

    let content: React.ReactNode = null;
    if (card === "provisioning") {
        content = <ProvisioningStatusCard />;
    } else if (card === "renew" && onRenew) {
        content = (
            <HomeCard
                title={t("RENEW_SUBSCRIPTION_I18N.string")}
                body={t("RENEW_SUBSCRIPTION_DESCRIPTION_I18N.string", {
                    expiresAt: renewExpiresAt ?? "",
                })}
            >
                <Button
                    testID="home-renew"
                    label={t("RENEW_SUBSCRIPTION_I18N.string")}
                    onPress={onRenew}
                />
            </HomeCard>
        );
    } else if (card === "loading") {
        content = (
            <HomeCardOutlineButton
                testID="hosted-cta"
                loading
                label={
                    mode === "loading"
                        ? t("LOADING_HOSTED_STATUS_I18N.string")
                        : t("PREPARING_PERSONAL_PAIRING_I18N.string")
                }
                onPress={press}
            />
        );
    } else if (card === "restore") {
        content = (
            <HomeCard
                testID="home-cloud-restore"
                title={t("RESTORE_YOUR_CONDUIT_I18N.string")}
                body={t("RESTORE_CONDUIT_DESCRIPTION_I18N.string")}
                dismissible={dismissible}
            >
                <Button
                    testID="hosted-cta"
                    label={t("RESTORE_YOUR_CONDUIT_I18N.string")}
                    onPress={press}
                />
            </HomeCard>
        );
    } else if (card === "sign-in") {
        content = (
            <HomeCard
                testID="home-cloud-sign-in"
                title={t("HOME_SIGN_IN_CLOUD_TITLE_I18N.string")}
                body={t("HOME_SIGN_IN_CLOUD_BODY_I18N.string")}
                note={t("HOME_SIGN_IN_CLOUD_REASON_I18N.string")}
                dismissible={dismissible}
            >
                <Button
                    testID="hosted-cta"
                    label={t("SIGN_IN_I18N.string")}
                    onPress={press}
                />
            </HomeCard>
        );
    } else if (card === "promotion") {
        content = (
            <HomeCard
                testID="home-hosted-promotion"
                title={t("HOME_SET_UP_CLOUD_TITLE_I18N.string")}
                body={t("HOME_SET_UP_CLOUD_BODY_I18N.string")}
                dismissible={dismissible}
                gap={6}
            >
                <HomeCardOutlineButton
                    testID="hosted-cta"
                    label={t("HOME_SET_UP_CLOUD_ACTION_I18N.string")}
                    onPress={press}
                />
            </HomeCard>
        );
    }

    if (!content) return null;
    return (
        <View testID="home-cards" onLayout={onLayout} style={{ gap: 12 }}>
            {content}
        </View>
    );
}

/** Glass Home card with title, body, optional note and full-width action; optional promotional X. */
function HomeCard({
    title,
    body,
    note,
    dismissible = false,
    gap = 8,
    testID,
    children,
}: {
    readonly title: string;
    readonly body: string;
    /** A second paragraph under the body, e.g. why the card appears. */
    readonly note?: string;
    readonly dismissible?: boolean;
    readonly gap?: 6 | 8;
    readonly testID?: string;
    readonly children: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    const card = useGlassCardSurface(24);
    return (
        <View
            {...glassCardMarker(skin.id)}
            testID={testID}
            style={{
                ...card.surfaceStyle,
                borderColor: skin.home.cardBorder,
                borderWidth: 0.5,
                borderRadius: 24,
                padding: 16,
                // Figma `1458:6589`: Set up Cloud stacks at 6, the other
                // Home cards at 8.
                gap,
            }}
        >
            {card.backdrop}
            <Text
                accessibilityRole="header"
                style={{
                    fontFamily: "JuraBold",
                    fontSize: 18,
                    lineHeight: 23,
                    color: skin.home.text,
                    // Reserve the × beside the title (Figma: 24 + gap 8).
                    paddingRight: dismissible ? 32 : 0,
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
            {note ? (
                <Text
                    testID={testID ? `${testID}-note` : undefined}
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 14,
                        lineHeight: 20,
                        color: skin.home.text,
                    }}
                >
                    {note}
                </Text>
            ) : null}
            {children}
            {dismissible ? <HostedPromotionCloseButton /> : null}
        </View>
    );
}

/**
 * 48px full-width Home card Outline action; Primary actions are the shared
 * `Button`. Loading keeps readable full-opacity text
 * with a dashed outline.
 */
function HomeCardOutlineButton({
    label,
    onPress,
    testID,
    loading = false,
}: {
    readonly label: string;
    readonly onPress: () => void;
    readonly testID: string;
    readonly loading?: boolean;
}) {
    const { skin } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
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
                    backgroundColor: hovered
                        ? skin.home.homeCardSurface
                        : skin.home.outlineSurface,
                    borderWidth: 1.5,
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
                    color={skin.home.text}
                />
            ) : null}
            <Text style={[BUTTON_LABEL_FONT, { color: skin.home.text }]}>
                {label}
            </Text>
        </Pressable>
    );
}

function ProvisioningStatusCard() {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const reducedMotion = useReducedMotionPreference();
    const card = useGlassCardSurface(24);
    return (
        <View
            {...glassCardMarker(skin.id)}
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
                ...card.surfaceStyle,
            }}
        >
            {card.backdrop}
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
