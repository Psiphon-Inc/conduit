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
} from "@/src/components/HostedSetupSections";
import {
    DesktopAccountMismatchStep,
    DesktopHandoffInvalidStep,
} from "@/src/components/desktopSignIn/DesktopHandoffSections";
import { DesktopSignInDoneScreen } from "@/src/components/desktopSignIn/DesktopSignInDoneScreen";
import { DesktopSignInScreen } from "@/src/components/desktopSignIn/DesktopSignInScreen";
import {
    DesktopNoticeStep,
    DesktopSignInCodeExpiredStep,
    DesktopSignInCodeStep,
    DesktopSignInConfirmStep,
    DesktopSignInSwitchAccountStuckStep,
} from "@/src/components/desktopSignIn/DesktopSignInSections";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { CLOUD_SETUP_LAB_PLANS } from "@/src/components/visual-lab/CloudSetupStatesPreview";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const DESKTOP_HANDOFF_STATES_SCENARIO_ID = "desktop-handoff-states";

/**
 * Desktop sign-in (W1/W2/W6) and handoff (W3/W4) states; values are
 * invented and the code is redacted. The Account return line (W4) is
 * `scenario=account-states&accountDesktopReturn=1`.
 */
export const DESKTOP_HANDOFF_LAB_STEPS = [
    "sign-in",
    "confirm",
    "confirm-no-email",
    "issuing",
    "rate-limited",
    "account-changed",
    "session-unavailable",
    "sign-in-again",
    "switching",
    "switch-stuck",
    "returning",
    "stalled",
    "invalid-link",
    "code",
    "code-copied",
    "code-copy-failed",
    "code-expired",
    "done",
    "done-pending",
    "done-cancelled",
    "done-timed-out",
    "done-error",
    "handoff-invalid",
    "handoff-mismatch",
    "handoff-plan",
    "handoff-active",
    "handoff-setting-up",
    "handoff-renew-portal-open",
] as const;
type DesktopHandoffLabStep = (typeof DESKTOP_HANDOFF_LAB_STEPS)[number];

/** Invented display account; never a real address. */
const LAB_MASKED_EMAIL = "d•••@example.com";
/** The lab never renders a credential: the W6 code slot shows a redaction. */
const LAB_REDACTED_CODE = "•••• •••• •••• •••• ••••";

function readStep(): DesktopHandoffLabStep {
    const value =
        typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("desktopStep");
    return (
        DESKTOP_HANDOFF_LAB_STEPS.find((step) => step === value) ?? "confirm"
    );
}

const noop = () => {};

const LAB_SIGN_IN_ACTIONS = {
    setupReady: true,
    authReadiness: { status: "ready" as const },
    authPhase: "signed_out",
    actionPending: false,
    activatePlan: null,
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

/**
 * Visual-lab desktop handoff (`/orb-lab?scenario=desktop-handoff-states&desktopStep=…`):
 * the real desktop sign-in components with fixture props; no auth SDK,
 * hosted API or loopback is touched.
 */
function DesktopHandoffStatesPreview() {
    const { t } = useTranslation();
    const step = React.useMemo(readStep, []);
    const confirm = (
        overrides: Partial<
            React.ComponentProps<typeof DesktopSignInConfirmStep>
        > = {},
    ) => (
        <DesktopSignInConfirmStep
            maskedEmail={LAB_MASKED_EMAIL}
            retry={false}
            pending={false}
            statusMessages={[]}
            onContinue={noop}
            onUseDifferentAccount={noop}
            onCancel={noop}
            {...overrides}
        />
    );
    switch (step) {
        case "sign-in":
            return (
                <HostedSetupSignInStep
                    step={null}
                    headline={t("DESKTOP_SIGN_IN_TITLE_I18N.string")}
                    body={t("DESKTOP_SIGN_IN_SIGN_IN_BODY_I18N.string")}
                    onClose={noop}
                    setupIncomplete={false}
                    statusMessages={[]}
                    actions={LAB_SIGN_IN_ACTIONS}
                />
            );
        case "confirm":
            return confirm();
        case "confirm-no-email":
            return confirm({ maskedEmail: null });
        case "issuing":
            return confirm({
                pending: true,
                statusMessages: [
                    {
                        text: t("DESKTOP_SIGN_IN_CREATING_CODE_I18N.string"),
                    },
                ],
            });
        case "rate-limited":
            return confirm({
                retry: true,
                statusMessages: [
                    { text: t("DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string") },
                ],
            });
        case "account-changed":
            return confirm({
                retry: true,
                statusMessages: [
                    { text: t("DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string") },
                ],
            });
        case "session-unavailable":
            return confirm({
                retry: true,
                statusMessages: [
                    {
                        text: t(
                            "DESKTOP_SIGN_IN_SESSION_UNAVAILABLE_I18N.string",
                        ),
                    },
                ],
            });
        case "sign-in-again":
            return (
                <HostedSetupSignInStep
                    step={null}
                    headline={t("DESKTOP_SIGN_IN_TITLE_I18N.string")}
                    body={t("DESKTOP_SIGN_IN_SIGN_IN_BODY_I18N.string")}
                    onClose={noop}
                    setupIncomplete={false}
                    statusMessages={[
                        {
                            text: t(
                                "DESKTOP_SIGN_IN_SIGN_IN_AGAIN_I18N.string",
                            ),
                            testID: "hosted-setup-notice",
                        },
                    ]}
                    actions={LAB_SIGN_IN_ACTIONS}
                />
            );
        case "switching":
            return (
                <HostedSetupBusyStep
                    message={t("CONNECTING_TO_YOUR_HOSTED_CONDUIT_I18N.string")}
                    onClose={noop}
                />
            );
        case "switch-stuck":
            return (
                <DesktopSignInSwitchAccountStuckStep
                    onRetry={noop}
                    onCancel={noop}
                />
            );
        case "returning":
            return (
                <HostedSetupBusyStep
                    message={t("DESKTOP_SIGN_IN_RETURNING_I18N.string")}
                />
            );
        case "stalled":
            return (
                <DesktopNoticeStep
                    testID="desktop-sign-in-stalled"
                    title={t("DESKTOP_SIGN_IN_STALLED_TITLE_I18N.string")}
                    body={t("DESKTOP_SIGN_IN_STALLED_BODY_I18N.string")}
                />
            );
        case "invalid-link":
            return <DesktopSignInScreen search="?port=1" />;
        case "code":
        case "code-copied":
        case "code-copy-failed":
            return (
                <DesktopSignInCodeStep
                    code={LAB_REDACTED_CODE}
                    remainingSeconds={42}
                    statusMessages={
                        step === "code-copied"
                            ? [
                                  {
                                      text: t(
                                          "DESKTOP_SIGN_IN_CODE_COPIED_I18N.string",
                                      ),
                                  },
                              ]
                            : step === "code-copy-failed"
                              ? [
                                    {
                                        text: t(
                                            "DESKTOP_SIGN_IN_CODE_COPY_FAILED_I18N.string",
                                        ),
                                    },
                                ]
                              : []
                    }
                    onCopy={noop}
                    onCancel={noop}
                />
            );
        case "code-expired":
            return (
                <DesktopSignInCodeExpiredStep
                    pending={false}
                    statusMessages={[]}
                    onNewCode={noop}
                    onCancel={noop}
                />
            );
        case "done":
            return <DesktopSignInDoneScreen search="" />;
        case "done-pending":
            return <DesktopSignInDoneScreen search="?status=pending" />;
        case "done-cancelled":
            return (
                <DesktopSignInDoneScreen search="?error=sign_in.cancelled" />
            );
        case "done-timed-out":
            return (
                <DesktopSignInDoneScreen search="?error=sign_in.timed_out" />
            );
        case "done-error":
            return <DesktopSignInDoneScreen search="?error=sign_in.rejected" />;
        case "handoff-invalid":
            return <DesktopHandoffInvalidStep onClose={noop} />;
        case "handoff-mismatch":
            return (
                <DesktopAccountMismatchStep
                    maskedEmail={LAB_MASKED_EMAIL}
                    pending={false}
                    onSwitchAccount={noop}
                    onCancel={noop}
                />
            );
        case "handoff-plan":
            return (
                <HostedSetupPlanStep
                    step={2}
                    onClose={noop}
                    selection={{
                        offeringsLoading: false,
                        offeringsError: null,
                        offeringIdentifier: "lab",
                        options: CLOUD_SETUP_LAB_PLANS,
                        selectedPlanKey: "yearly",
                        onSelectPlan: noop,
                        onRetry: noop,
                    }}
                    setupIncomplete={false}
                    statusMessages={[]}
                    actions={{
                        ...LAB_SIGN_IN_ACTIONS,
                        authPhase: "authenticated",
                        activatePlan: CLOUD_SETUP_LAB_PLANS[0],
                    }}
                    purchaseAccountLabel={t(
                        "DESKTOP_HANDOFF_BUYING_FOR_I18N.string",
                        { email: LAB_MASKED_EMAIL },
                    )}
                />
            );
        case "handoff-active":
            return (
                <HostedSetupMessageStep
                    testID="desktop-handoff-active"
                    title={t("DESKTOP_HANDOFF_ACTIVE_TITLE_I18N.string")}
                    body={t("DESKTOP_HANDOFF_ACTIVE_BODY_I18N.string")}
                    onClose={noop}
                    footer={
                        <ActionButton
                            testID="desktop-handoff-manage"
                            label={t(
                                "DESKTOP_HANDOFF_MANAGE_SUBSCRIPTION_I18N.string",
                            )}
                            onPress={noop}
                            variant="primary"
                        />
                    }
                />
            );
        case "handoff-renew-portal-open":
            // Setup's web renewal after the desktop opened the portal (W4):
            // only what to do after changes, never a completion claim.
            return (
                <HostedSetupMessageStep
                    testID="hosted-setup-renew-portal"
                    title={t("RENEW_SUBSCRIPTION_I18N.string")}
                    onClose={noop}
                    statusMessages={[
                        {
                            text: t(
                                "RENEW_SUBSCRIPTION_PORTAL_OPENED_I18N.string",
                            ),
                        },
                        {
                            text: t(
                                "DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string",
                            ),
                        },
                    ]}
                    footer={
                        <ActionButton
                            label={t("RENEW_SUBSCRIPTION_I18N.string")}
                            onPress={noop}
                            variant="primary"
                        />
                    }
                />
            );
        case "handoff-setting-up":
            return (
                <HostedSetupSettingUp
                    onGoHome={noop}
                    returnToConduitNotice={t(
                        "DESKTOP_HANDOFF_RETURN_AFTER_PURCHASE_I18N.string",
                    )}
                />
            );
    }
}

/** Full-window lab stage with the shared screenshot readiness marker. */
export function DesktopHandoffStatesLab({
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
                    <DesktopHandoffStatesPreview key={skinId} />
                </View>
            </div>
        </AppSkinPreview>
    );
}
