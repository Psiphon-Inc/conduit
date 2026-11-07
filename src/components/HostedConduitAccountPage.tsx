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
import type { AccountConfirmOutcome } from "@/src/components/account/AccountConfirmModal";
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
    AccountDeletionCheckFailedError,
    useAccountConfirmations,
} from "@/src/components/account/useAccountConfirmations";
import { openAccountBillingPortal } from "@/src/hosted/accountBillingPortal";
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
import type { DesktopAccountHandoffGate } from "@/src/hosted/desktop/useDesktopAccountHandoff";
import {
    type HostedAccountDeletion,
    useHostedExperienceContext,
} from "@/src/hosted/experience/context";
import {
    useHostedExperienceActions,
    useHostedExperienceLastAuthProvider,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import {
    type HostedAccountOperation,
    type HostedAccountOperationName,
    useHostedAccountOperations,
} from "@/src/hosted/experience/hostedAccountOperation";
import { useHostedSignOutCleanupNotice } from "@/src/hosted/experience/useHostedSignOutCleanupNotice";
import { reportHostedAccountActionDefect } from "@/src/hosted/hostedAccountActionDefect";
import {
    HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS,
    hostedAccountActionFeedback,
} from "@/src/hosted/hostedAccountActionFeedback";
import { useRevenueCatContext } from "@/src/hosted/revenuecatContext";
import { HostedCustomerInfo } from "@/src/hosted/revenuecatTypes";
import type { HostedSessionOwner } from "@/src/hosted/sessionQueries";
import { recordClientEventProblem } from "@/src/telemetry/clientEvents";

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
    // A sign-out (or deletion) here whose saved sign-in couldn't be removed.
    const signOutCleanup = useHostedSignOutCleanupNotice();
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
    const fromDesktop =
        desktopHandoff != null && desktopHandoff.status !== "none";
    const desktopRouteParams = desktopHandoff?.routeParams ?? null;

    const signedIn = state.authPhase === "authenticated" && !!state.session;
    // The handoff link this page instance serves ("none" for ordinary visits).
    const handoffKey = desktopHandoff?.scopeKey ?? "none";
    // Every account action is captured for the account and logical session
    // shown when it was pressed and stops if the session, handoff link or
    // page goes away.
    const operations = useHostedAccountOperations({
        scopeKey: handoffKey,
        currentSessionOwner: actions.currentSessionOwner,
    });
    const sessionOwner = signedIn ? actions.currentSessionOwner() : null;
    const beginAccountAction = (
        name: HostedAccountOperationName,
    ): HostedAccountOperation | null => {
        const operation = operations.begin(name);
        if (operation._tag === "err") return null;
        const handoff = desktopHandoff?.checkAccountForAction(
            operation.value.accountId,
        );
        return handoff?._tag === "err" ? null : operation.value;
    };
    /**
     * Owner-bound account action failures: nothing once the owner is gone
     * (another account or session, a paused handoff, signed out), else
     * their safe localized message. Other (older) failures keep theirs.
     */
    const showActionError = (error: unknown) => {
        const feedback = hostedAccountActionFeedback(error);
        if (!feedback) {
            setActionError(toErrorString(error));
            return;
        }
        if (feedback.kind === "retry") {
            setActionError(
                t(HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS[feedback.code]),
            );
        }
    };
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

    // W4: endings only for an observed change, owned by the handoff link
    // and logical session that started the action (see `DesktopReturnEnding`).
    // While browser billing management is open the page can only say what
    // to do after changes.
    const entitlementKey = `${status ?? ""}|${expiresAt ?? ""}`;
    const [desktopEnding, setDesktopEnding] =
        React.useState<DesktopReturnEnding>({ kind: "none" });
    const observed: DesktopReturnObservation = {
        fromDesktop,
        handoffKey,
        owner: sessionOwner,
        entitlementKey,
    };
    const observedRef = React.useRef(observed);
    observedRef.current = observed;
    React.useEffect(() => {
        setDesktopEnding((current) =>
            observeDesktopReturnEnding(current, observedRef.current),
        );
    }, [
        entitlementKey,
        fromDesktop,
        handoffKey,
        sessionOwner?.accountId,
        sessionOwner?.generation,
    ]);
    const visibleEnding = visibleDesktopReturnEnding(desktopEnding, observed);
    const watchForDesktopChange = (
        operation: HostedAccountOperation,
        browserManagementOpen: boolean,
    ) => {
        if (!fromDesktop || !operation.isCurrent()) return;
        setDesktopEnding({
            kind: "watching",
            handoffKey,
            accountId: operation.accountId,
            sessionGeneration: operation.sessionGeneration,
            baseline: entitlementKey,
            browserManagementOpen,
        });
    };

    /** The operation's own billing portal; rechecked after every await. */
    const openBillingPortal = (operation: HostedAccountOperation) =>
        openAccountBillingPortal(operation, {
            requireSessionForAccount: actions.requireSessionForAccount,
            createBillingPortalSession: hostedClient.createBillingPortalSession,
            openUrl: Linking.openURL,
        });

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
        mutationFn: async (): Promise<"portal" | "setup" | "stopped"> => {
            const operation = beginAccountAction("billing_portal");
            if (!operation) return "stopped";
            if (Platform.OS === "web" && status === "canceled_not_expired") {
                const opened = await openBillingPortal(operation);
                if (opened._tag === "err") throw opened.error;
                watchForDesktopChange(operation, true);
                return operation.isCurrent() ? "portal" : "stopped";
            }
            router.push({
                pathname: "/(app)/hosted-setup",
                params: { intent: "renew", ...desktopRouteParams },
            });
            return "setup";
        },
        onMutate: () => {
            resetMessages();
            setSubscriptionRefreshSuggested(false);
        },
        onSuccess: (outcome) => {
            if (outcome !== "portal") return;
            setSubscriptionRefreshSuggested(true);
            setActionNotice(t("RENEW_SUBSCRIPTION_PORTAL_OPENED_I18N.string"));
        },
        onError: showActionError,
    });

    const restorePurchasesMutation = useMutation({
        mutationFn: async (): Promise<boolean> => {
            const operation = beginAccountAction("restore_purchases");
            if (!operation) return false;
            watchForDesktopChange(operation, false);
            await actions.restorePurchases({ operation });
            return operation.isCurrent();
        },
        onMutate: () => {
            resetMessages();
            setSubscriptionRefreshSuggested(false);
        },
        onSuccess: (applied) => {
            if (applied) setActionNotice(t("PURCHASES_RESTORED_I18N.string"));
        },
        onError: showActionError,
    });

    const refreshSubscriptionMutation = useMutation({
        mutationFn: async (): Promise<boolean> => {
            const operation = beginAccountAction("refresh_subscription");
            if (!operation) return false;
            // Read-only; a store still signing in just skips its part.
            await revenueCat.refreshCustomerInfoForAccount({
                accountId: operation.accountId,
                isCurrent: operation.isCurrent,
            });
            if (!operation.isCurrent()) return false;
            await actions.pollConduitsOnce();
            return operation.isCurrent();
        },
        onMutate: resetMessages,
        onSuccess: (applied) => {
            if (!applied) return;
            setSubscriptionRefreshSuggested(false);
            setActionNotice(t("SUBSCRIPTION_STATUS_REFRESHED_I18N.string"));
        },
        onError: (error) => setActionError(toErrorString(error)),
    });

    const openBilling = async () => {
        const operation = beginAccountAction("manage_billing");
        if (!operation) return;
        if (manageBillingUrl) {
            // The URL belongs to the snapshot shown for this account.
            await Linking.openURL(manageBillingUrl);
        } else {
            const opened = await openBillingPortal(operation);
            if (opened._tag === "err") throw opened.error;
        }
        if (!operation.isCurrent()) return;
        watchForDesktopChange(operation, true);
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
    // Delete is captured when its row is pressed (the account, session and
    // handoff link shown), not when the dialog is confirmed.
    const deleteRequest = React.useRef<DeleteRequest | null>(null);
    const { confirmSignOut, confirmDelete } = useAccountConfirmations({
        method,
        signOut: actions.signOut,
        deleteAccount: async (): Promise<AccountConfirmOutcome> => {
            const request = deleteRequest.current;
            if (!request?.operation.isCurrent()) return OWNER_GONE;
            const { operation } = request;
            // Every failure is checked against its owner when it completes
            // and again when the dialog publishes it.
            const failed = (error: unknown): AccountConfirmOutcome =>
                operation.isCurrent()
                    ? {
                          kind: "failed",
                          error,
                          isFeedbackOwned: operation.isCurrent,
                      }
                    : OWNER_GONE;
            async function deleteOwnAccount({
                fromDesktop: requestFromDesktop,
                handoffKey: requestHandoffKey,
            }: DeleteRequest): Promise<AccountConfirmOutcome> {
                // A web subscription keeps billing after deletion: open the
                // billing portal and refuse until its cancellation is reflected.
                if (Platform.OS === "web") {
                    // The operation's own store customer: never another account's.
                    let customer: Awaited<
                        ReturnType<
                            typeof revenueCat.refreshCustomerInfoForAccount
                        >
                    >;
                    try {
                        customer =
                            await revenueCat.refreshCustomerInfoForAccount({
                                accountId: operation.accountId,
                                isCurrent: operation.isCurrent,
                            });
                    } catch {
                        recordClientEventProblem(
                            "hosted.account_delete.store_check_failed",
                            "Hosted account deletion could not check the store subscription",
                        );
                        return failed(new AccountDeletionCheckFailedError());
                    }
                    if (!operation.isCurrent()) return OWNER_GONE;
                    // The store had not finished signing in as this account:
                    // the subscription can't be checked yet (retryable).
                    if (customer._tag === "err") return failed(customer.error);
                    const customerInfo = customer.value;
                    if (
                        status === "active" ||
                        status === "grace" ||
                        hasRenewingRevenueCatEntitlement(customerInfo)
                    ) {
                        const portal = await openBillingPortal(operation);
                        if (!operation.isCurrent()) return OWNER_GONE;
                        setSubscriptionRefreshSuggested(true);
                        return failed(
                            new AccountDeletionBlockedError(
                                portal._tag === "ok",
                            ),
                        );
                    }
                }
                // Bound to the operation: the provider refuses (no API call)
                // once its page, link or session is gone, after every await,
                // and returns a completion (success or failure) only to a
                // still-current owner.
                const deletion = await actions.deleteAccount({
                    operation,
                    // A desktop handoff stays on this page to say “Return to Conduit”.
                    stayOnPage: requestFromDesktop,
                });
                if (deletion._tag === "err") {
                    // Not this owner's to report (refused, or completed after
                    // the page, link or session it was confirmed for went
                    // away; its remote outcome is unknown here): no toast,
                    // ending or error for whoever is on screen now.
                    return hostedAccountActionFeedback(deletion.error)?.kind ===
                        "none"
                        ? OWNER_GONE
                        : failed(deletion.error);
                }
                // The owner's own deletion (signed out since): its ending
                // and the “Account deleted” toast belong to its proof (the
                // signed-out session and this page's intent), not to an
                // account, and are published only while it holds.
                if (requestFromDesktop) {
                    setDesktopEnding({
                        kind: "deleted",
                        handoffKey: requestHandoffKey,
                        deletion: deletion.value,
                    });
                }
                return {
                    kind: "completed",
                    isFeedbackOwned: deletion.value.isFeedbackOwned,
                };
            }

            try {
                return await deleteOwnAccount(request);
            } catch (defect) {
                // Not an expected failure: a coded diagnostic for us, the
                // generic failure for its owner, nothing for anyone else.
                return failed(
                    reportHostedAccountActionDefect("delete_account", defect),
                );
            }
        },
    });

    return (
        <AccountView
            returnToConduitNotice={
                visibleEnding.kind === "changed" ||
                visibleEnding.kind === "deleted"
                    ? t("DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string")
                    : visibleEnding.kind === "watching" &&
                        visibleEnding.browserManagementOpen
                      ? t("DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string")
                      : null
            }
            notice={actionNotice}
            error={actionError}
            signOutCleanup={signOutCleanup}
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
                              const operation =
                                  beginAccountAction("delete_account");
                              deleteRequest.current = operation
                                  ? { operation, handoffKey, fromDesktop }
                                  : null;
                              if (operation) confirmDelete(source);
                          },
                      }
                    : null
            }
        />
    );
}

/**
 * W4 ending for a desktop handoff on Account, owned by what started it:
 * - `watching`: an action started (browser billing management open or
 *   not) for the handoff link `handoffKey` and the logical session
 *   (`accountId`, `sessionGeneration`), with the entitlement `baseline`;
 * - `changed`: that session's entitlement actually changed;
 * - `deleted`: the owner's own deletion completed under `handoffKey`
 *   (`HostedAccountDeletion`); it is signed out afterwards, so the link and
 *   that proof own it, until anyone signs in again.
 * Each is shown only while its owner is still the page's (see
 * `visibleDesktopReturnEnding`) and dropped once it is not.
 */
type DesktopReturnEnding =
    | { readonly kind: "none" }
    | {
          readonly kind: "watching";
          readonly handoffKey: string;
          readonly accountId: string;
          readonly sessionGeneration: number;
          readonly baseline: string;
          readonly browserManagementOpen: boolean;
      }
    | {
          readonly kind: "changed";
          readonly handoffKey: string;
          readonly accountId: string;
          readonly sessionGeneration: number;
      }
    | {
          readonly kind: "deleted";
          readonly handoffKey: string;
          readonly deletion: HostedAccountDeletion;
      };

/** What the page shows now: its handoff link and logical session. */
interface DesktopReturnObservation {
    readonly fromDesktop: boolean;
    readonly handoffKey: string;
    readonly owner: HostedSessionOwner | null;
    readonly entitlementKey: string;
}

/** The ending when it belongs to the observed page; `none` otherwise. */
function visibleDesktopReturnEnding(
    ending: DesktopReturnEnding,
    observed: DesktopReturnObservation,
): DesktopReturnEnding {
    if (
        ending.kind === "none" ||
        !observed.fromDesktop ||
        ending.handoffKey !== observed.handoffKey
    ) {
        return { kind: "none" };
    }
    if (ending.kind === "deleted") {
        return ending.deletion.isFeedbackOwned() ? ending : { kind: "none" };
    }
    return observed.owner !== null &&
        observed.owner.accountId === ending.accountId &&
        observed.owner.generation === ending.sessionGeneration
        ? ending
        : { kind: "none" };
}

/** Advances the ending from the latest observation; drops it once unowned. */
function observeDesktopReturnEnding(
    ending: DesktopReturnEnding,
    observed: DesktopReturnObservation,
): DesktopReturnEnding {
    const visible = visibleDesktopReturnEnding(ending, observed);
    if (visible.kind !== "watching") return visible;
    return observed.entitlementKey === visible.baseline
        ? visible
        : {
              kind: "changed",
              handoffKey: visible.handoffKey,
              accountId: visible.accountId,
              sessionGeneration: visible.sessionGeneration,
          };
}

/** A Delete row press: the account, session and handoff link shown then. */
interface DeleteRequest {
    readonly operation: HostedAccountOperation;
    readonly handoffKey: string;
    readonly fromDesktop: boolean;
}

/** The delete dialog's outcome once its owner went away: no feedback. */
const OWNER_GONE: AccountConfirmOutcome = { kind: "owner_gone" };

function hasRenewingRevenueCatEntitlement(
    customerInfo: HostedCustomerInfo | null,
): boolean {
    return Object.values(customerInfo?.entitlements.active ?? {}).some(
        (entitlement) => entitlement.isActive && entitlement.willRenew,
    );
}
