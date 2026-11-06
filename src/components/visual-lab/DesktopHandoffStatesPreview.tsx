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
    HostedSetupBusyStep,
    HostedSetupSignInStep,
} from "@/src/components/HostedSetupSections";
import { DesktopSignInDoneScreen } from "@/src/components/desktopSignIn/DesktopSignInDoneScreen";
import { DesktopSignInScreen } from "@/src/components/desktopSignIn/DesktopSignInScreen";
import {
    DesktopNoticeStep,
    DesktopSignInCodeExpiredStep,
    DesktopSignInCodeStep,
    DesktopSignInConfirmStep,
} from "@/src/components/desktopSignIn/DesktopSignInSections";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const DESKTOP_HANDOFF_STATES_SCENARIO_ID = "desktop-handoff-states";

/** Desktop sign-in (W1/W2/W6) states; values are invented and the code is redacted. */
export const DESKTOP_HANDOFF_LAB_STEPS = [
    "sign-in",
    "confirm",
    "confirm-no-email",
    "issuing",
    "rate-limited",
    "account-changed",
    "returning",
    "stalled",
    "invalid-link",
    "code",
    "code-copied",
    "code-expired",
    "done",
    "done-pending",
    "done-cancelled",
    "done-timed-out",
    "done-error",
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
