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
import { useMutation } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";

import { isE2E } from "@/src/common/e2e";
import { toErrorString } from "@/src/common/errors";
import { readOptionalStringField } from "@/src/common/recordUtils";
import {
    type AccountSubscriptionAction,
    AccountView,
} from "@/src/components/account/AccountView";
import {
    ACCOUNT_MINIMUM_PENDING_MS,
    formatAccountDate,
    resolveAccountSubscription,
    settleAfterMinimum,
} from "@/src/components/account/accountModel";
import {
    AccountDeletionBlockedError,
    useAccountConfirmations,
} from "@/src/components/account/useAccountConfirmations";
import { createHostedApiClient } from "@/src/hosted/apiClient";
import {
    resolveHostedAccountSignInMethod,
    useHostedAccountIdentity,
} from "@/src/hosted/auth/accountIdentity";
import { HostedAuthServiceError } from "@/src/hosted/auth/types";
import {
    resolveHttpsUrl,
    resolveManageBillingUrl,
} from "@/src/hosted/billingUtils";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import { DesktopAccountMismatchError } from "@/src/hosted/desktop/desktopAccountHandoff";
import type { DesktopAccountHandoffGate } from "@/src/hosted/desktop/useDesktopAccountHandoff";
import { useHostedExperienceContext } from "@/src/hosted/experience/context";
import {
    useHostedExperienceActions,
    useHostedExperienceLastAuthProvider,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import { useRevenueCatContext } from "@/src/hosted/revenuecatContext";
import { HostedCustomerInfo } from "@/src/hosted/revenuecatTypes";

/**
 * Account route owner: wires the hosted session, auth SDK identity,
 * entitlement snapshot and existing billing/auth actions into `AccountView`.
 *
 * - Signed out: Android hands sign-in to the system Google account chooser
 *   via the existing hosted auth owner and stays on Account (signed in on
 *   success; a cancelled chooser leaves the page as it was). Web and iOS keep
 *   the existing setup sign-in flow.
 * - Signed in: email and method from the auth SDK (without an SDK email,
 *   release builds name the remembered Google/Apple provider; see
 *   `resolveHostedAccountSignInMethod`), renewal/end date only from
 *   the entitlement's `expires_at`, existing billing management, renew,
 *   restore and refresh actions, and row-origin Sign out / Delete confirms.
 */
export function HostedConduitAccountPage({
    desktopHandoff = null,
}: {
    /**
     * W3/W4: the page was opened by Conduit for desktop and its account
     * matches (or the browser is signed out). Consequential actions recheck
     * the account first; changes end with “Return to Conduit”.
     */
    readonly desktopHandoff?: DesktopAccountHandoffGate | null;
} = {}) {
    const { t } = useTranslation();
    const router = useRouter();
    const state = useHostedExperienceState();
    const actions = useHostedExperienceActions();
    const { authReadiness } = useHostedExperienceContext();
    const lastAuthProvider = useHostedExperienceLastAuthProvider();
    const identity = useHostedAccountIdentity();
    const revenueCat = useRevenueCatContext();
    const hostedConfig = React.useMemo(readHostedRuntimeConfig, []);
    const hostedClient = React.useMemo(
        () => createHostedApiClient({ baseUrl: hostedConfig.baseUrl }),
        [hostedConfig.baseUrl],
    );

    const [actionError, setActionError] = React.useState<string | null>(null);
    const [actionNotice, setActionNotice] = React.useState<string | null>(null);
    const [subscriptionRefreshSuggested, setSubscriptionRefreshSuggested] =
        React.useState(false);
    // W4: after a change from a desktop handoff, send the person back.
    const [desktopChangeMade, setDesktopChangeMade] = React.useState(false);
    const fromDesktop =
        desktopHandoff != null && desktopHandoff.status !== "none";
    const noteDesktopChange = () => {
        if (fromDesktop) setDesktopChangeMade(true);
    };
    /** Rechecks the desktop handoff's account right before buy/manage (no-op otherwise). */
    const assertDesktopAccount = async () => {
        await desktopHandoff?.assertAccountForAction();
    };
    /** A paused handoff replaces the page; it is not an inline error. */
    const showActionError = (error: unknown) => {
        if (error instanceof DesktopAccountMismatchError) return;
        setActionError(toErrorString(error));
    };
    const desktopRouteParams = desktopHandoff?.routeParams ?? null;

    const signedIn = state.authPhase === "authenticated" && !!state.session;
    const entitlementSnapshot =
        (state.conduitsSnapshot?.entitlement as Record<string, unknown>) ??
        null;
    const manageBillingUrl = React.useMemo(
        () =>
            resolveManageBillingUrl(
                hostedConfig.baseUrl,
                entitlementSnapshot,
            ) ??
            resolveHttpsUrl(revenueCat.customerInfo?.managementUrl) ??
            null,
        [
            entitlementSnapshot,
            hostedConfig.baseUrl,
            revenueCat.customerInfo?.managementUrl,
        ],
    );
    const status =
        readOptionalStringField(entitlementSnapshot, "status") ??
        state.entitlementSnapshot;
    const expiresAt = readOptionalStringField(
        entitlementSnapshot,
        "expires_at",
    );
    const subscription = resolveAccountSubscription({
        status,
        expiresAt,
        nowMs: Date.now(),
        formatDate: (date) => formatAccountDate(date),
    });
    const resetMessages = () => {
        setActionError(null);
        setActionNotice(null);
    };

    const openBillingPortal = React.useCallback(async () => {
        const session = await actions.refreshSessionIfNeeded();
        const response = await hostedClient.createBillingPortalSession(
            session.accessToken,
        );
        await Linking.openURL(response.url);
    }, [actions, hostedClient]);

    // Android: the hosted auth owner opens the system Google account chooser.
    const signInMutation = useMutation({
        mutationFn: async () =>
            settleAfterMinimum(
                () => actions.signIn("google"),
                ACCOUNT_MINIMUM_PENDING_MS,
            ),
        onMutate: resetMessages,
    });
    const signInCancelled =
        signInMutation.error instanceof HostedAuthServiceError &&
        signInMutation.error.code === "cancelled";
    const android = Platform.OS === "android";
    const signInError =
        android && authReadiness.status === "failed"
            ? authReadiness.error.userMessage
            : signInMutation.isError && !signInCancelled
              ? (state.authError ?? t("ACCOUNT_SIGN_IN_FAILED_I18N.string"))
              : null;

    const renewMutation = useMutation({
        mutationFn: async () => {
            await assertDesktopAccount();
            if (Platform.OS === "web" && status === "canceled_not_expired") {
                await openBillingPortal();
                return true;
            }
            router.push({
                pathname: "/(app)/hosted-setup",
                params: { intent: "renew", ...desktopRouteParams },
            });
            return false;
        },
        onMutate: () => {
            resetMessages();
            setSubscriptionRefreshSuggested(false);
        },
        onSuccess: (openedBillingPortal) => {
            if (!openedBillingPortal) return;
            noteDesktopChange();
            setSubscriptionRefreshSuggested(true);
            setActionNotice(t("RENEW_SUBSCRIPTION_PORTAL_OPENED_I18N.string"));
        },
        onError: showActionError,
    });

    const restorePurchasesMutation = useMutation({
        mutationFn: async () => {
            await assertDesktopAccount();
            await actions.restorePurchases();
        },
        onMutate: () => {
            resetMessages();
            setSubscriptionRefreshSuggested(false);
        },
        onSuccess: () => {
            noteDesktopChange();
            setActionNotice(t("PURCHASES_RESTORED_I18N.string"));
        },
        onError: showActionError,
    });

    const refreshSubscriptionMutation = useMutation({
        mutationFn: async () => {
            await revenueCat.refreshCustomerInfo();
            await actions.pollConduitsOnce();
        },
        onMutate: resetMessages,
        onSuccess: () => {
            setSubscriptionRefreshSuggested(false);
            setActionNotice(t("SUBSCRIPTION_STATUS_REFRESHED_I18N.string"));
        },
        onError: (error) => setActionError(toErrorString(error)),
    });

    const openBilling = async () => {
        await assertDesktopAccount();
        if (manageBillingUrl) await Linking.openURL(manageBillingUrl);
        else await openBillingPortal();
        noteDesktopChange();
        // Web billing changes reach the entitlement asynchronously.
        if (Platform.OS === "web") setSubscriptionRefreshSuggested(true);
    };
    const openSubscription =
        manageBillingUrl || (Platform.OS === "web" && subscription.linked)
            ? () => {
                  resetMessages();
                  void openBilling().catch(showActionError);
              }
            : !subscription.linked
              ? () =>
                    router.push(
                        desktopRouteParams
                            ? {
                                  pathname: "/(app)/hosted-setup",
                                  params: desktopRouteParams,
                              }
                            : "/(app)/hosted-setup",
                    )
              : undefined;

    const busy =
        renewMutation.isPending ||
        restorePurchasesMutation.isPending ||
        refreshSubscriptionMutation.isPending;

    const subscriptionActions: AccountSubscriptionAction[] = [];
    if (status === "canceled_not_expired")
        subscriptionActions.push({
            testID: "account-renew",
            label: t("RENEW_SUBSCRIPTION_I18N.string"),
            onPress: () => renewMutation.mutate(),
            loading: renewMutation.isPending,
        });
    if (subscriptionRefreshSuggested)
        subscriptionActions.push({
            testID: "account-refresh-subscription",
            label: t("REFRESH_SUBSCRIPTION_STATUS_I18N.string"),
            onPress: () => refreshSubscriptionMutation.mutate(),
            loading: refreshSubscriptionMutation.isPending,
        });
    if (!subscription.linked)
        subscriptionActions.push({
            testID: "account-restore",
            label: t("RESTORE_PURCHASES_I18N.string"),
            onPress: () => restorePurchasesMutation.mutate(),
            loading: restorePurchasesMutation.isPending,
        });

    const method = resolveHostedAccountSignInMethod(
        identity,
        lastAuthProvider,
        { trustLastProvider: !isE2E() },
    );
    const { confirmSignOut, confirmDelete } = useAccountConfirmations({
        method,
        signOut: actions.signOut,
        deleteAccount: async () => {
            await assertDesktopAccount();
            // A web subscription keeps billing after deletion: open the
            // billing portal and refuse until its cancellation is reflected.
            if (Platform.OS === "web") {
                const customerInfo = await revenueCat.refreshCustomerInfo();
                if (
                    status === "active" ||
                    status === "grace" ||
                    hasRenewingRevenueCatEntitlement(customerInfo)
                ) {
                    const portalOpened = await openBillingPortal().then(
                        () => true,
                        () => false,
                    );
                    setSubscriptionRefreshSuggested(true);
                    throw new AccountDeletionBlockedError(portalOpened);
                }
            }
            if (fromDesktop) {
                // Stay on this page so it can say “Return to Conduit”.
                await actions.deleteAccount({ stayOnPage: true });
                setDesktopChangeMade(true);
                return;
            }
            await actions.deleteAccount();
        },
    });

    return (
        <AccountView
            returnToConduitNotice={
                desktopChangeMade
                    ? t("DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string")
                    : null
            }
            notice={actionNotice}
            error={actionError}
            signIn={{
                loading:
                    signInMutation.isPending ||
                    (android &&
                        (state.authPhase === "authenticating" ||
                            authReadiness.status === "loading")),
                error: signInError,
                onPress: () => {
                    if (!android) {
                        // Web/iOS keep the existing setup sign-in flow; a
                        // desktop handoff comes back here after sign-in.
                        router.push(
                            desktopRouteParams
                                ? {
                                      pathname: "/(app)/hosted-setup",
                                      params: {
                                          ...desktopRouteParams,
                                          desktop_return: "account",
                                      },
                                  }
                                : "/(app)/hosted-setup",
                        );
                        return;
                    }
                    if (authReadiness.status === "failed")
                        authReadiness.retry();
                    else signInMutation.mutate();
                },
            }}
            signedIn={
                signedIn
                    ? {
                          email: identity?.email ?? null,
                          method,
                          subscription,
                          onOpenSubscription: openSubscription,
                          subscriptionTestID: manageBillingUrl
                              ? "account-manage"
                              : "account-subscription",
                          subscriptionActions,
                          busy,
                          onSignOut: (source) => {
                              resetMessages();
                              confirmSignOut(source);
                          },
                          onDelete: (source) => {
                              resetMessages();
                              confirmDelete(source);
                          },
                      }
                    : null
            }
        />
    );
}

function hasRenewingRevenueCatEntitlement(
    customerInfo: HostedCustomerInfo | null,
): boolean {
    return Object.values(customerInfo?.entitlements.active ?? {}).some(
        (entitlement) => entitlement.isActive && entitlement.willRenew,
    );
}
