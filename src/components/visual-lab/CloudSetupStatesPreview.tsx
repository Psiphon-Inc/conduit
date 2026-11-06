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
import React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import type { AppSkinId } from "@/src/appearance/appSkins";
import {
    ActionButton,
    HostedSetupBusyStep,
    HostedSetupMessageStep,
    HostedSetupPlanStep,
    HostedSetupSettingUp,
    HostedSetupSignInStep,
    PrimaryActionBlock,
} from "@/src/components/HostedSetupSections";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import type { HostedPlanOption } from "@/src/hosted/planUtils";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const CLOUD_SETUP_STATES_SCENARIO_ID = "cloud-setup-states";

/** Every in-app screen of Figma S3 plus the setup states S3 doesn't draw. */
export const CLOUD_SETUP_LAB_STEPS = [
    "sign-in",
    "sign-in-returning",
    "plan",
    "plan-cancelled",
    "setting-up",
    "needs-attention",
    "offline",
    "busy",
] as const;
type CloudSetupLabStep = (typeof CLOUD_SETUP_LAB_STEPS)[number];

const PLAN_DESCRIPTION =
    "Private connections for up to 99 trusted friends and family, plus a dedicated internet freedom server for everyone else.";

/** The two plans S3 draws (prices from the 2.5 test store); shared lab fixture. */
export const CLOUD_SETUP_LAB_PLANS: HostedPlanOption[] = [
    {
        key: "yearly",
        package: {} as HostedPlanOption["package"],
        title: "Friends & Family · Yearly",
        features: [PLAN_DESCRIPTION],
        priceText: "$99.99",
        badge: "Recommended",
        sortOrder: 0,
        matchedPlanId: "yearly",
        isGenericFallback: false,
    },
    {
        key: "monthly",
        package: {} as HostedPlanOption["package"],
        title: "Friends & Family · Monthly",
        features: [PLAN_DESCRIPTION],
        priceText: "$9.99",
        badge: null,
        sortOrder: 1,
        matchedPlanId: "monthly",
        isGenericFallback: false,
    },
];

function readStep(): CloudSetupLabStep {
    const value =
        typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("setupStep");
    return CLOUD_SETUP_LAB_STEPS.find((step) => step === value) ?? "sign-in";
}

const noop = () => {};

/**
 * Visual-lab Cloud setup (`/orb-lab?scenario=cloud-setup-states&setupStep=…`):
 * the real setup step components the `/hosted-setup` route renders, with
 * fixture props — no auth SDK, store, hosted API or purchase is touched.
 * `setupStep`: `sign-in` (S3 2), `sign-in-returning`, `plan` (S3 4),
 * `plan-cancelled` (S3 5b), `setting-up` (S3 5c), `needs-attention`,
 * `offline`, `busy`.
 */
function CloudSetupStatesPreview() {
    const { t } = useTranslation();
    const step = React.useMemo(readStep, []);
    const [selectedPlanKey, setSelectedPlanKey] = React.useState("yearly");
    const actions = {
        setupReady: true,
        authReadiness: { status: "ready" as const },
        authPhase: step.startsWith("sign-in") ? "signed_out" : "authenticated",
        actionPending: false,
        activatePlan:
            CLOUD_SETUP_LAB_PLANS.find(
                (plan) => plan.key === selectedPlanKey,
            ) ?? null,
        activateOfferingsLoading: false,
        activateOfferingsError: null,
        onSignInGoogle: noop,
        onSignInApple: noop,
        onSignInEmailCode: noop,
        onPurchase: noop,
        onRestorePurchases: noop,
        onRecoverAccess: noop,
        recoverActionPending: false,
        onOpenManage: noop,
    };
    switch (step) {
        case "sign-in":
            return (
                <HostedSetupSignInStep
                    step={1}
                    headline={t(
                        "HOSTED_ONBOARDING_SIGN_IN_NEW_HEADLINE_I18N.string",
                    )}
                    body={`${t(
                        "HOSTED_ONBOARDING_SIGN_IN_NEW_DETAIL_I18N.string",
                    )} ${t("HOSTED_ONBOARDING_SIGN_IN_NEW_HELPER_I18N.string")}`}
                    onClose={noop}
                    setupIncomplete={false}
                    statusMessages={[]}
                    actions={actions}
                />
            );
        case "sign-in-returning":
            return (
                <HostedSetupSignInStep
                    step={null}
                    headline={t(
                        "HOSTED_ONBOARDING_SIGN_IN_RETURNING_HEADLINE_I18N.string",
                    )}
                    body={`${t(
                        "HOSTED_ONBOARDING_SIGN_IN_RETURNING_DETAIL_I18N.string",
                    )} ${t("HOSTED_ONBOARDING_SIGN_IN_RETURNING_HELPER_I18N.string")}`}
                    onClose={noop}
                    setupIncomplete={false}
                    statusMessages={[]}
                    actions={actions}
                />
            );
        case "plan":
        case "plan-cancelled":
            return (
                <HostedSetupPlanStep
                    step={2}
                    onClose={noop}
                    selection={{
                        offeringsLoading: false,
                        offeringsError: null,
                        offeringIdentifier: "lab",
                        options: CLOUD_SETUP_LAB_PLANS,
                        selectedPlanKey,
                        onSelectPlan: (option) =>
                            setSelectedPlanKey(option.key),
                        onRetry: noop,
                    }}
                    setupIncomplete={false}
                    statusMessages={
                        step === "plan-cancelled"
                            ? [
                                  {
                                      text: t(
                                          "CLOUD_SETUP_PURCHASE_CANCELLED_I18N.string",
                                      ),
                                      testID: "hosted-setup-notice",
                                  },
                              ]
                            : []
                    }
                    actions={actions}
                />
            );
        case "setting-up":
            return <HostedSetupSettingUp onGoHome={noop} />;
        case "needs-attention":
            return (
                <HostedSetupMessageStep
                    testID="hosted-setup-status"
                    title={t(
                        "HOSTED_ONBOARDING_NEEDS_ATTENTION_HEADLINE_I18N.string",
                    )}
                    body={`${t(
                        "HOSTED_ONBOARDING_NEEDS_ATTENTION_DETAIL_I18N.string",
                    )} ${t("HOSTED_ONBOARDING_NEEDS_ATTENTION_HELPER_I18N.string")}`}
                    onClose={noop}
                    footer={
                        <PrimaryActionBlock
                            {...actions}
                            onboardingAction="restore_or_manage"
                        />
                    }
                />
            );
        case "offline":
            return (
                <HostedSetupMessageStep
                    testID="hosted-setup-offline"
                    title={t("HOSTED_ONBOARDING_OFFLINE_HEADLINE_I18N.string")}
                    body={t("HOSTED_ONBOARDING_OFFLINE_DETAIL_I18N.string")}
                    onClose={noop}
                    footer={
                        <>
                            <ActionButton
                                label={t("TRY_AGAIN_I18N.string")}
                                onPress={noop}
                                variant="primary"
                            />
                            <ActionButton
                                label={t("MANAGE_SETUP_DETAILS_I18N.string")}
                                onPress={noop}
                                variant="outline"
                            />
                        </>
                    }
                />
            );
        case "busy":
            return (
                <HostedSetupBusyStep
                    message={t("CONNECTING_TO_YOUR_HOSTED_CONDUIT_I18N.string")}
                    onClose={noop}
                />
            );
    }
}

/** Full-window lab stage with the shared screenshot readiness marker. */
export function CloudSetupStatesLab({
    skinId,
    ready,
}: {
    readonly skinId: AppSkinId;
    readonly ready: boolean;
}) {
    return (
        <AppSkinPreview skinId={skinId}>
            <div
                data-visualready={ready ? "true" : "false"}
                data-visualstage="native"
                style={{
                    width: "100vw",
                    height: "100vh",
                    position: "relative",
                    overflow: "hidden",
                    display: "flex",
                }}
            >
                <View style={{ flex: 1 }}>
                    <ScreenGradient />
                    <CloudSetupStatesPreview key={skinId} />
                </View>
            </div>
        </AppSkinPreview>
    );
}
