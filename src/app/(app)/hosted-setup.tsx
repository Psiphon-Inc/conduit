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
import { useMutation, useQuery } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import * as Network from "expo-network";
import {
    useLocalSearchParams,
    useRootNavigationState,
    useRouter,
} from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { Platform, Text, View } from "react-native";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { toErrorString } from "@/src/common/errors";
import { formatExpiresAt } from "@/src/common/formatters";
import { timedLog } from "@/src/common/utils";
import {
    CloudSetupCard,
    CloudSetupCardText,
} from "@/src/components/CloudSetupFrame";
import {
    ActionButton,
    HostedSetupBusyStep,
    HostedSetupMessageStep,
    HostedSetupPlanStep,
    HostedSetupSettingUp,
    HostedSetupSignInStep,
    type HostedSetupStatusMessage,
    PrimaryActionBlock,
    StatusText,
} from "@/src/components/HostedSetupSections";
import { ProxyID } from "@/src/components/ProxyID";
import {
    DesktopAccountMismatchStep,
    DesktopHandoffInvalidStep,
} from "@/src/components/desktopSignIn/DesktopHandoffSections";
import {
    appStackRouteNames,
    planTabSwitch,
} from "@/src/components/nav/navigationPolicy";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { openAccountBillingPortal } from "@/src/hosted/accountBillingPortal";
import { createHostedApiClient } from "@/src/hosted/apiClient";
import { useHostedAccountIdentity } from "@/src/hosted/auth/accountIdentity";
import { readHostedClerkPublishableKey } from "@/src/hosted/auth/clerk";
import {
    formatConduitScope,
    orderedConduitsForDisplay,
} from "@/src/hosted/conduitDisplay";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import { maskAccountEmailForDisplay } from "@/src/hosted/desktop/maskedAccountEmail";
import { useDesktopAccountHandoff } from "@/src/hosted/desktop/useDesktopAccountHandoff";
import { useHostedExperienceContext } from "@/src/hosted/experience/context";
import {
    useHostedExperienceActions,
    useHostedExperienceInitialSessionResolved,
    useHostedExperienceLastAuthProvider,
    useHostedExperienceRevenueCatNativeActionPending,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import {
    type HostedAccountOperation,
    type HostedAccountOperationName,
    useHostedAccountOperations,
} from "@/src/hosted/experience/hostedAccountOperation";
import { shouldRouteToHostedActiveExperience } from "@/src/hosted/experience/navigation";
import { createHostedOnboardingViewModel } from "@/src/hosted/experience/onboarding";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import { useHostedSetupSignIn } from "@/src/hosted/experience/useHostedSetupSignIn";
import {
    signOutCleanupStatusMessage,
    useHostedSignOutCleanupNotice,
} from "@/src/hosted/experience/useHostedSignOutCleanupNotice";
import {
    HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS,
    type HostedAccountActionFailureCode,
    hostedAccountActionFeedback,
} from "@/src/hosted/hostedAccountActionFeedback";
import { useHostedPlanOptionsQuery } from "@/src/hosted/planCatalogQueries";
import {
    HostedPlanOption,
    HostedPlanSelectionDescriptor,
    isCancelledPurchaseError,
    normalizeStatusText,
    resolveFirstHostedPackage,
    resolveHostedSelectedPlanOption,
} from "@/src/hosted/planUtils";
import { resolveRevenueCatApiKey } from "@/src/hosted/revenuecatClient";
import { useRevenueCatContext } from "@/src/hosted/revenuecatContext";
import { recordVisibleClientError } from "@/src/telemetry/clientEvents";

/**
 * Cloud setup (Figma S3 `1469:6634`: sign in `1453:6029`, choose a plan
 * `1453:6048`, setting up `1507:8957`) on the shared sub-page backdrop.
 */
export default function HostedSetupRoute() {
    return (
        <CardBlurScope style={{ flex: 1 }}>
            <ScreenGradient fill="window" />
            <HostedSetupScreen />
        </CardBlurScope>
    );
}

function HostedSetupScreen() {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t, i18n } = useTranslation();
    const router = useRouter();
    const rootNavigationState = useRootNavigationState();
    const { intent } = useLocalSearchParams<{ intent?: string }>();
    const isRenewIntent = intent === "renew";
    // W3: opened by Conduit for desktop (`from=desktop&desktop_account=…`).
    const state = useHostedExperienceState();
    const actions = useHostedExperienceActions();
    const desktopHandoff = useDesktopAccountHandoff();
    const fromDesktop = desktopHandoff.status !== "none";
    // Every account action is captured for the account shown when it was
    // pressed and stops if the account, handoff link or screen goes away.
    // The page's intent: the desktop handoff link plus `intent`. Account
    // operations and W4 endings belong to one intent.
    const intentKey = `${desktopHandoff.scopeKey}|intent=${intent ?? ""}`;
    const accountOperations = useHostedAccountOperations({
        scopeKey: intentKey,
        currentSessionOwner: actions.currentSessionOwner,
    });
    const beginAccountAction = (
        name: HostedAccountOperationName,
    ): HostedAccountOperation | null => {
        const operation = accountOperations.begin(name);
        if (operation._tag === "err") return null;
        const handoff = desktopHandoff.checkAccountForAction(
            operation.value.accountId,
        );
        return handoff._tag === "err" ? null : operation.value;
    };
    const identity = useHostedAccountIdentity();
    const browserMaskedEmail = identity?.email
        ? maskAccountEmailForDisplay(identity.email)
        : null;
    const config = React.useMemo(readHostedRuntimeConfig, []);
    const clerkPublishableKey = React.useMemo(
        readHostedClerkPublishableKey,
        [],
    );
    const initialSessionResolved = useHostedExperienceInitialSessionResolved();
    const revenueCatNativeActionPending =
        useHostedExperienceRevenueCatNativeActionPending();
    const lastAuthProvider = useHostedExperienceLastAuthProvider();
    const { authReadiness } = useHostedExperienceContext();
    const signOutCleanup = useHostedSignOutCleanupNotice();
    const revenueCat = useRevenueCatContext();
    const hostedClient = React.useMemo(
        () => createHostedApiClient({ baseUrl: config.baseUrl }),
        [config.baseUrl],
    );
    const networkState = Network.useNetworkState();
    const isOffline =
        networkState.isConnected === false ||
        networkState.isInternetReachable === false;
    const webRenewUsesBillingPortal =
        Platform.OS === "web" &&
        isRenewIntent &&
        state.entitlementSnapshot === "canceled_not_expired";

    const [actionError, setRawActionError] = React.useState<string | null>(
        null,
    );
    // An owner-bound action's failure: shown by its safe code, localized,
    // never as error text.
    const [accountActionFailure, setAccountActionFailure] =
        React.useState<HostedAccountActionFailureCode | null>(null);
    const setActionError = (message: string | null) => {
        setRawActionError(message);
        setAccountActionFailure(null);
    };
    /**
     * Feedback for an owner-bound account action failure (true when it was
     * one): nothing once the owner is gone, else its safe localized message.
     * Other (older) failures keep their existing handling.
     */
    const showAccountActionFeedback = (error: unknown): boolean => {
        const feedback = hostedAccountActionFeedback(error);
        if (!feedback) return false;
        setActionError(null);
        setAccountActionFailure(
            feedback.kind === "retry" ? feedback.code : null,
        );
        return true;
    };
    const [actionNotice, setActionNotice] = React.useState<string | null>(null);
    const [selectedPlanKey, setSelectedPlanKey] = React.useState<string | null>(
        null,
    );
    const [selectedPlanDescriptor, setSelectedPlanDescriptor] =
        React.useState<HostedPlanSelectionDescriptor | null>(null);

    function goBackFromHostedSetup() {
        setupSignIn.abandonSignIn();
        if (router.canGoBack()) {
            router.back();
            return;
        }
        router.replace("/(app)");
    }

    /**
     * “Go to Home” switches to the Home tab like the nav does (clearing the
     * setup flow beneath it, `planTabSwitch`). Purchase, polling and
     * readiness live in the hosted experience provider, so nothing is
     * cancelled here.
     */
    function goToHomeTab() {
        setupSignIn.abandonSignIn();
        for (const step of planTabSwitch(
            appStackRouteNames(rootNavigationState),
            "home",
        )) {
            if (step.type === "dismissAll") router.dismissAll();
            else if (step.type === "dismissTo") router.dismissTo("/(app)");
            else if (step.type === "replace") router.replace("/(app)");
        }
    }

    const canContinue = shouldRouteToHostedActiveExperience(state);
    const onboarding = React.useMemo(
        () =>
            createHostedOnboardingViewModel(state, {
                hasRecentSignIn: lastAuthProvider != null,
                isOffline,
                t,
            }),
        [isOffline, lastAuthProvider, state, t],
    );
    const conduits = state.conduitsSnapshot?.conduits ?? [];
    const attentionLogSignatureRef = React.useRef<string | null>(null);

    React.useEffect(() => {
        // In renewal mode the user already has an allowed entitlement, so
        // canContinue is true on mount.  Skip the auto-redirect and let them
        // pick a plan; we redirect after a successful purchase instead.
        // A desktop handoff shows its own status step instead (W3).
        if (
            !rootNavigationState?.key ||
            !canContinue ||
            isRenewIntent ||
            fromDesktop
        ) {
            return;
        }
        router.replace("/(app)");
    }, [
        canContinue,
        fromDesktop,
        isRenewIntent,
        rootNavigationState?.key,
        router,
    ]);

    // Account's signed-out desktop handoff signs in here, then returns to
    // Account with the same handoff (an allowlisted destination only).
    const { returnToAccount, routeParams: desktopRouteParams } = desktopHandoff;
    const desktopHandoffMatched = desktopHandoff.status === "match";
    React.useEffect(() => {
        if (
            !rootNavigationState?.key ||
            !returnToAccount ||
            !desktopRouteParams ||
            !desktopHandoffMatched
        ) {
            return;
        }
        router.replace({
            pathname: "/(app)/account",
            params: desktopRouteParams,
        });
    }, [
        desktopHandoffMatched,
        desktopRouteParams,
        returnToAccount,
        rootNavigationState?.key,
        router,
    ]);

    React.useEffect(() => {
        if (onboarding.primaryAction !== "restore_or_manage") {
            attentionLogSignatureRef.current = null;
            return;
        }

        const reasons = listRestoreOrManageReasons(state);
        const signature = JSON.stringify({
            reasons,
            entitlement: state.entitlementSnapshot,
            entitlementProductId:
                state.conduitsSnapshot?.entitlement?.product_id ?? null,
            entitlementExpiresAt:
                state.conduitsSnapshot?.entitlement?.expires_at ?? null,
            stationPhase: state.stationPhase,
            stationError: state.stationError,
            pollingError: state.polling.lastError,
            revenuecatError: state.revenuecatError,
            conduits: conduits.map((conduit) => ({
                id: conduit.conduit_id,
                status: conduit.status,
                scope: conduit.traffic_scope ?? "unknown",
            })),
        });

        if (attentionLogSignatureRef.current === signature) {
            return;
        }
        attentionLogSignatureRef.current = signature;

        timedLog(
            `Hosted setup in restore_or_manage: reasons=[${
                reasons.join(",") || "unspecified"
            }] entitlement=${state.entitlementSnapshot} station=${
                state.stationPhase
            } product=${
                state.conduitsSnapshot?.entitlement?.product_id ?? "none"
            } entitlementExpiresAt=${
                state.conduitsSnapshot?.entitlement?.expires_at ?? "none"
            } stationError=${state.stationError ?? "none"} pollingError=${
                state.polling.lastError ?? "none"
            } revenuecatError=${state.revenuecatError ?? "none"}`,
        );
    }, [
        conduits,
        onboarding.primaryAction,
        state.entitlementSnapshot,
        state.polling.lastError,
        state.revenuecatError,
        state.stationError,
        state.stationPhase,
    ]);

    const bootstrapConduitsQuery = useQuery({
        queryKey: ["hosted", "bootstrap-conduits", state.session?.accountId],
        enabled:
            state.authPhase === "authenticated" &&
            Boolean(state.session) &&
            !isOffline,
        queryFn: async () => {
            await actions.pollConduitsOnce();
            return true;
        },
        staleTime: Infinity,
        retry: 3,
        retryDelay: 5_000,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        refetchInterval: (query) => (query.state.error ? 10_000 : false),
    });

    const activatePlansQuery = useHostedPlanOptionsQuery({
        baseUrl: config.baseUrl,
        accountId: state.session?.accountId,
        enabled:
            state.authPhase === "authenticated" &&
            !isOffline &&
            !webRenewUsesBillingPortal &&
            (onboarding.primaryAction === "activate_or_restore" ||
                isRenewIntent),
        getOfferings: revenueCat.getOfferings,
        refreshSessionIfNeeded: actions.refreshSessionIfNeeded,
        refreshSession: actions.refreshSession,
    });

    const planOptions = activatePlansQuery.data?.options ?? [];
    const catalogBlockingError = activatePlansQuery.data?.blockingError ?? null;
    const offeringIdentifier =
        activatePlansQuery.data?.offeringIdentifier ?? null;
    const offeringsError = activatePlansQuery.error
        ? `Unable to load Conduit Cloud plans: ${toErrorString(activatePlansQuery.error)}`
        : catalogBlockingError
          ? catalogBlockingError
          : activatePlansQuery.isSuccess && planOptions.length === 0
            ? "Fatal configuration mismatch: no intersecting plans between the Conduit Cloud catalog and current RevenueCat offering. Retry after backend catalog/offering configuration is fixed."
            : null;
    const offeringsLoading = activatePlansQuery.isPending;
    const selectedPlan = React.useMemo(() => {
        return resolveHostedSelectedPlanOption({
            options: planOptions,
            selectedPlanKey,
            selectedPlanDescriptor,
        });
    }, [planOptions, selectedPlanDescriptor, selectedPlanKey]);

    const handleSelectPlan = React.useCallback((option: HostedPlanOption) => {
        setSelectedPlanKey(option.key);
        setSelectedPlanDescriptor({
            matchedPlanId: option.matchedPlanId,
            title: option.title,
        });
    }, []);

    React.useEffect(() => {
        if (!selectedPlan) {
            return;
        }
        if (selectedPlanKey !== selectedPlan.key) {
            setSelectedPlanKey(selectedPlan.key);
        }
    }, [selectedPlan, selectedPlanKey]);

    const setupSignIn = useHostedSetupSignIn({
        onStart: () => {
            setActionError(null);
            setActionNotice(null);
        },
        onCancelled: setActionNotice,
    });

    const purchaseMutation = useMutation({
        mutationFn: async () => {
            // Bound to the account shown when Continue was pressed; a
            // desktop handoff also checks it against the desktop's hint.
            const operation = beginAccountAction("purchase");
            if (!operation) return;
            const selected =
                selectedPlan?.package ??
                (await resolveFirstHostedPackage(
                    activatePlansQuery.data?.options ?? [],
                ));
            if (!operation.isCurrent()) return;
            // No toast here: a completed purchase (or an unconfirmed
            // activation timeout) is not a ready station. The global
            // `CloudStationReadyToast` announces the observed transition.
            await actions.purchasePackage(selected, { operation });
        },
        onMutate: () => {
            setActionError(null);
            setActionNotice(null);
        },
        onError: (error) => {
            // The mismatch pause or account change replaces the page; the
            // owner-bound failures say only their localized, safe message.
            if (showAccountActionFeedback(error)) return;
            const message = toErrorString(error);
            if (isCancelledPurchaseError(message)) {
                // S3 5b: back on the chosen plan with an inline notice;
                // nothing was charged and Continue tries again.
                setActionError(null);
                setActionNotice(
                    t("CLOUD_SETUP_PURCHASE_CANCELLED_I18N.string"),
                );
                return;
            }
            setActionError(message);
        },
    });

    const restorePurchasesMutation = useMutation({
        mutationFn: async (): Promise<boolean> => {
            const operation = beginAccountAction("restore_purchases");
            if (!operation) return false;
            await actions.restorePurchases({ operation });
            return operation.isCurrent();
        },
        onMutate: () => {
            setActionError(null);
            setActionNotice(null);
        },
        onSuccess: (applied) => {
            if (applied) setActionNotice(t("PURCHASES_RESTORED_I18N.string"));
        },
        onError: (error) => {
            if (showAccountActionFeedback(error)) return;
            setActionError(toErrorString(error));
        },
    });
    // Web renewal of a cancelled subscription opens the account's billing
    // portal: bound to the captured account, rechecked after every await
    // and right before opening (and to the desktop hint in a handoff).
    // W4 while billing management is open: owned by the intent, account
    // and logical session it was opened for; nothing else shows it.
    const [desktopPortalEnding, setDesktopPortalEnding] = React.useState<{
        readonly intentKey: string;
        readonly accountId: string;
        readonly sessionGeneration: number;
    } | null>(null);
    React.useEffect(() => {
        setDesktopPortalEnding((ending) =>
            ending && ending.intentKey !== intentKey ? null : ending,
        );
    }, [intentKey]);
    const sessionOwner = actions.currentSessionOwner();
    const desktopPortalOpened =
        fromDesktop &&
        desktopPortalEnding !== null &&
        desktopPortalEnding.intentKey === intentKey &&
        sessionOwner !== null &&
        desktopPortalEnding.accountId === sessionOwner.accountId &&
        desktopPortalEnding.sessionGeneration === sessionOwner.generation;
    const openBillingPortalMutation = useMutation({
        mutationFn: async (): Promise<HostedAccountOperation | null> => {
            const operation = beginAccountAction("billing_portal");
            if (!operation) return null;
            const opened = await openAccountBillingPortal(operation, {
                requireSessionForAccount: actions.requireSessionForAccount,
                createBillingPortalSession:
                    hostedClient.createBillingPortalSession,
                openUrl: Linking.openURL,
            });
            if (opened._tag === "err") throw opened.error;
            return operation.isCurrent() ? operation : null;
        },
        onMutate: () => {
            setActionError(null);
            setActionNotice(null);
        },
        onSuccess: (operation) => {
            if (!operation) return;
            setActionNotice(t("RENEW_SUBSCRIPTION_PORTAL_OPENED_I18N.string"));
            if (fromDesktop)
                setDesktopPortalEnding({
                    intentKey,
                    accountId: operation.accountId,
                    sessionGeneration: operation.sessionGeneration,
                });
        },
        onError: (error) => {
            if (showAccountActionFeedback(error)) return;
            setActionError(toErrorString(error));
        },
    });

    // After a successful renewal purchase, redirect back to the home screen.
    React.useEffect(() => {
        if (
            rootNavigationState?.key &&
            isRenewIntent &&
            !fromDesktop &&
            purchaseMutation.isSuccess
        ) {
            router.replace("/(app)");
        }
    }, [
        fromDesktop,
        isRenewIntent,
        purchaseMutation.isSuccess,
        rootNavigationState?.key,
        router,
    ]);

    React.useEffect(() => {
        if (
            rootNavigationState?.key &&
            restorePurchasesMutation.isSuccess &&
            canContinue &&
            !fromDesktop
        ) {
            router.replace("/(app)");
        }
    }, [
        canContinue,
        fromDesktop,
        restorePurchasesMutation.isSuccess,
        rootNavigationState?.key,
        router,
    ]);

    const switchAccountMutation = useMutation({
        mutationFn: desktopHandoff.switchAccount,
        onMutate: () => {
            setActionError(null);
            setActionNotice(null);
        },
    });

    const recoverAccessMutation = useMutation({
        mutationFn: async () => {
            const session = await actions.refreshSessionIfNeeded();
            await actions.pollConduitsOnce();
            return session;
        },
        onMutate: () => {
            setActionError(null);
            setActionNotice(null);
        },
        onError: (error) => {
            setActionError(toErrorString(error));
        },
    });

    function purchaseFirstPackage(): void {
        purchaseMutation.mutate();
    }

    const hasBaseUrl = Boolean(config.baseUrl);
    const hasClerkKey = clerkPublishableKey.length > 0;
    const hasRevenueCatKeyForPlatform = hasRevenueCatPublicKeyForPlatform(
        config.revenueCatPublicKeys,
    );
    const primaryActionPending =
        setupSignIn.providerSignInPending ||
        setupSignIn.emailCodeSignInPending ||
        setupSignIn.ticketSignInPending ||
        purchaseMutation.isPending ||
        restorePurchasesMutation.isPending ||
        openBillingPortalMutation.isPending;
    const recoverActionPending = recoverAccessMutation.isPending;
    const setupReady = hasBaseUrl && hasClerkKey && hasRevenueCatKeyForPlatform;
    const storyParagraph = `${onboarding.detail} ${onboarding.helper}`.trim();
    // Keep the loading spinner visible until both the persisted session AND the
    // initial conduits snapshot have been resolved.  Without this, there is a
    // window between session-hydration and the first conduits poll where the
    // state machine exposes an intermediate (signed-in, no-conduits) state that
    // briefly renders the wrong onboarding screen ("needs attention" / "activate
    // your plan") before the real status arrives.
    const awaitingBootstrapAfterSessionLoad =
        state.authPhase === "authenticated" &&
        state.conduitsSnapshot === null &&
        bootstrapConduitsQuery.isLoading;
    const showInitialLoading =
        !initialSessionResolved || awaitingBootstrapAfterSessionLoad;
    const showTransitionLoading =
        state.authPhase === "authenticating" ||
        setupSignIn.providerSignInPending;
    const activationInFlight =
        revenueCatNativeActionPending ||
        purchaseMutation.isPending ||
        restorePurchasesMutation.isPending ||
        state.revenuecatPhase === "purchase_pending" ||
        state.revenuecatPhase === "restore_pending";
    // Once activation starts, leave the plan selector immediately and keep the
    // spinner visible while RevenueCat and hosted status propagation catch up.
    const resolvedInfrastructureWait =
        onboarding.primaryAction === "wait" && state.conduitsSnapshot !== null;
    const showProvisioningScreen =
        activationInFlight ||
        state.stationPhase === "provisioning" ||
        resolvedInfrastructureWait;
    const loadingMessage = t("CONNECTING_TO_YOUR_HOSTED_CONDUIT_I18N.string");
    const showPlanSelectionScreen =
        onboarding.primaryAction === "activate_or_restore" ||
        isRenewIntent ||
        revenueCatNativeActionPending;
    const primaryActionForControls =
        isRenewIntent || revenueCatNativeActionPending
            ? "activate_or_restore"
            : onboarding.primaryAction;
    const bootstrapRefreshError = bootstrapConduitsQuery.error
        ? `Failed to refresh Conduit Cloud status: ${toErrorString(bootstrapConduitsQuery.error)}`
        : null;
    const currentStatusError = isOffline
        ? (state.authError ??
          state.revenuecatError ??
          state.stationError ??
          bootstrapRefreshError)
        : (state.authError ?? state.revenuecatError);
    const dedupedActionError =
        actionError &&
        normalizeStatusText(actionError) ===
            normalizeStatusText(currentStatusError)
            ? null
            : actionError;

    React.useEffect(() => {
        if (offeringsError) {
            recordVisibleClientError(offeringsError, {
                surface: "hosted-setup",
                field: "offeringsError",
            });
        }
        if (currentStatusError) {
            recordVisibleClientError(currentStatusError, {
                surface: "hosted-setup",
                field: "currentStatusError",
            });
        }
        if (dedupedActionError) {
            recordVisibleClientError(dedupedActionError, {
                surface: "hosted-setup",
                field: "actionError",
            });
        }
    }, [currentStatusError, dedupedActionError, offeringsError]);

    // Figma S3: the close × leaves setup (back to where it was opened, Home
    // from the Home card); the setting-up step has no × (Go to Home).
    const closeSetup = goBackFromHostedSetup;
    const statusMessages: HostedSetupStatusMessage[] = [
        ...(currentStatusError ? [{ text: currentStatusError }] : []),
        ...(dedupedActionError
            ? [{ text: `Error: ${dedupedActionError}` }]
            : []),
        ...(accountActionFailure
            ? [
                  {
                      text: t(
                          HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS[
                              accountActionFailure
                          ],
                      ),
                      testID: "hosted-setup-action-failure",
                  },
              ]
            : []),
        ...(actionNotice
            ? [{ text: actionNotice, testID: "hosted-setup-notice" }]
            : []),
    ];
    const actionProps = {
        setupReady,
        authReadiness,
        authPhase: state.authPhase,
        actionPending: primaryActionPending,
        activatePlan: selectedPlan,
        activateOfferingsLoading: offeringsLoading,
        activateOfferingsError: offeringsError,
        onSignInGoogle: () => setupSignIn.signInWithProvider("google"),
        onSignInApple: () => setupSignIn.signInWithProvider("apple"),
        onSignInEmailCode: setupSignIn.signInWithEmailCode,
        onSignInTicket: setupSignIn.signInWithTicket,
        onPurchase: purchaseFirstPackage,
        onRestorePurchases: () => {
            restorePurchasesMutation.mutate();
        },
        onRecoverAccess: () => {
            recoverAccessMutation.mutate();
        },
        recoverActionPending,
        onOpenManage: () => {
            if (canContinue) {
                router.push("/(app)/hosted-dashboard");
                return;
            }
            router.push("/(app)/settings");
        },
    };

    if (desktopHandoff.status === "invalid") {
        return <DesktopHandoffInvalidStep onClose={goToHomeTab} />;
    }

    if (showInitialLoading || showTransitionLoading) {
        return (
            <HostedSetupBusyStep
                message={loadingMessage}
                onClose={closeSetup}
            />
        );
    }

    if (desktopHandoff.status === "mismatch") {
        return (
            <DesktopAccountMismatchStep
                maskedEmail={browserMaskedEmail}
                pending={switchAccountMutation.isPending}
                onSwitchAccount={() => switchAccountMutation.mutate()}
                onCancel={goToHomeTab}
            />
        );
    }

    if (onboarding.primaryAction === "offline") {
        return (
            <HostedSetupMessageStep
                testID="hosted-setup-offline"
                title={onboarding.headline}
                body={onboarding.detail}
                onClose={closeSetup}
                footer={
                    <>
                        <ActionButton
                            label={t("TRY_AGAIN_I18N.string")}
                            onPress={() => {
                                setActionError(null);
                                setActionNotice(null);
                                if (isOffline) {
                                    return;
                                }
                                if (state.authPhase === "authenticated") {
                                    recoverAccessMutation.mutate();
                                    return;
                                }
                                void bootstrapConduitsQuery.refetch();
                                void activatePlansQuery.refetch();
                            }}
                            disabled={recoverActionPending}
                            variant="primary"
                        />
                        <ActionButton
                            label={t("MANAGE_SETUP_DETAILS_I18N.string")}
                            onPress={actionProps.onOpenManage}
                            disabled={recoverActionPending}
                            variant="outline"
                        />
                    </>
                }
            />
        );
    }

    if (webRenewUsesBillingPortal) {
        return (
            <HostedSetupMessageStep
                testID="hosted-setup-renew-portal"
                title={t("RENEW_SUBSCRIPTION_I18N.string")}
                body={t("RENEW_SUBSCRIPTION_PORTAL_DESCRIPTION_I18N.string", {
                    expiresAt: formatExpiresAt(
                        state.conduitsSnapshot?.entitlement?.expires_at,
                        i18n.language,
                    ),
                })}
                onClose={closeSetup}
                statusMessages={[
                    ...statusMessages,
                    // W4 while the browser's billing management is open: what
                    // to do after changes, never a claim that one was made.
                    ...(desktopPortalOpened
                        ? [
                              {
                                  text: t(
                                      "DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string",
                                  ),
                                  testID: "desktop-handoff-return",
                              },
                          ]
                        : []),
                ]}
                footer={
                    <>
                        <ActionButton
                            testID="hosted-setup-renew-portal-open"
                            label={t("RENEW_SUBSCRIPTION_I18N.string")}
                            onPress={() => openBillingPortalMutation.mutate()}
                            disabled={
                                openBillingPortalMutation.isPending ||
                                !setupReady
                            }
                            variant="primary"
                        />
                        <ActionButton
                            label={t("REFRESH_SUBSCRIPTION_STATUS_I18N.string")}
                            onPress={() => recoverAccessMutation.mutate()}
                            disabled={
                                openBillingPortalMutation.isPending ||
                                recoverActionPending ||
                                !setupReady
                            }
                            variant="outline"
                        />
                    </>
                }
            />
        );
    }

    if (showProvisioningScreen) {
        // Cloud setup / S3 5c: full-screen task on the route's sub-page backdrop,
        // no nav. Go to Home only navigates; setup carries on and the global
        // readiness owner toasts on Home when the station is on.
        return (
            <HostedSetupSettingUp
                onGoHome={goToHomeTab}
                returnToConduitNotice={
                    // W4 only once the purchase is observed (entitlement
                    // allowed), never while checkout or restore is pending.
                    fromDesktop &&
                    !activationInFlight &&
                    isEntitlementAllowed(state.entitlementSnapshot)
                        ? t("DESKTOP_HANDOFF_RETURN_AFTER_PURCHASE_I18N.string")
                        : null
                }
            />
        );
    }

    if (onboarding.primaryAction === "wait") {
        return (
            <HostedSetupBusyStep
                message={loadingMessage}
                onClose={closeSetup}
            />
        );
    }

    if (canContinue && !isRenewIntent && desktopRouteParams) {
        // W3: already subscribed — the status step, never Home.
        return (
            <HostedSetupMessageStep
                testID="desktop-handoff-active"
                title={t("DESKTOP_HANDOFF_ACTIVE_TITLE_I18N.string")}
                body={t("DESKTOP_HANDOFF_ACTIVE_BODY_I18N.string")}
                onClose={closeSetup}
                statusMessages={statusMessages}
                footer={
                    <ActionButton
                        testID="desktop-handoff-manage"
                        label={t(
                            "DESKTOP_HANDOFF_MANAGE_SUBSCRIPTION_I18N.string",
                        )}
                        onPress={() =>
                            router.push({
                                pathname: "/(app)/account",
                                params: desktopRouteParams,
                            })
                        }
                        variant="primary"
                    />
                }
            />
        );
    }

    if (canContinue && !isRenewIntent) {
        return (
            <HostedSetupBusyStep
                message={t("OPENING_YOUR_DASHBOARD_I18N.string")}
                onClose={closeSetup}
            />
        );
    }

    let step: React.ReactNode;
    if (showPlanSelectionScreen) {
        step = (
            <HostedSetupPlanStep
                step={isRenewIntent ? null : 2}
                onClose={closeSetup}
                selection={{
                    offeringsLoading,
                    offeringsError,
                    offeringIdentifier,
                    options: planOptions,
                    selectedPlanKey: selectedPlan?.key ?? null,
                    onSelectPlan: handleSelectPlan,
                    onRetry: () => {
                        void activatePlansQuery.refetch();
                    },
                }}
                setupIncomplete={!setupReady}
                statusMessages={statusMessages}
                actions={actionProps}
                purchaseAccountLabel={
                    fromDesktop
                        ? browserMaskedEmail
                            ? t("DESKTOP_HANDOFF_BUYING_FOR_I18N.string", {
                                  email: browserMaskedEmail,
                              })
                            : t(
                                  "DESKTOP_HANDOFF_BUYING_FOR_THIS_BROWSER_I18N.string",
                              )
                        : null
                }
            />
        );
    } else if (onboarding.primaryAction === "sign_in") {
        step = (
            <HostedSetupSignInStep
                // Setup's step 1 of 2; a returning sign-in isn't a setup step.
                step={lastAuthProvider == null ? 1 : null}
                headline={onboarding.headline}
                body={storyParagraph}
                onClose={closeSetup}
                setupIncomplete={!setupReady}
                statusMessages={
                    signOutCleanup
                        ? [
                              ...statusMessages,
                              signOutCleanupStatusMessage(signOutCleanup),
                          ]
                        : statusMessages
                }
                actions={actionProps}
                signOutCleanup={signOutCleanup}
            />
        );
    } else {
        step = (
            <HostedSetupMessageStep
                testID="hosted-setup-status"
                title={onboarding.headline}
                body={storyParagraph || undefined}
                onClose={closeSetup}
                statusMessages={statusMessages}
                footer={
                    <PrimaryActionBlock
                        {...actionProps}
                        onboardingAction={primaryActionForControls}
                    />
                }
            >
                {onboarding.primaryAction === "share_or_manage" &&
                conduits.length > 0 ? (
                    <View style={{ gap: 8 }}>
                        {orderedConduitsForDisplay(conduits).map((conduit) => (
                            <CloudSetupCard key={conduit.conduit_id}>
                                <Text
                                    style={[
                                        ss.tinyFont,
                                        { color: skin.home.text },
                                    ]}
                                >
                                    {formatConduitScope(
                                        conduit.traffic_scope,
                                        t,
                                    )}{" "}
                                    · {conduit.status}
                                </Text>
                                {conduit.proxy_id ? (
                                    <ProxyID
                                        proxyId={conduit.proxy_id}
                                        copyable={true}
                                    />
                                ) : (
                                    <CloudSetupCardText>
                                        {t("UNAVAILABLE_I18N.string")}
                                    </CloudSetupCardText>
                                )}
                            </CloudSetupCard>
                        ))}
                    </View>
                ) : null}
                {!setupReady ? (
                    <StatusText>{t("SETUP_INCOMPLETE_I18N.string")}</StatusText>
                ) : null}
            </HostedSetupMessageStep>
        );
    }

    // `hosted-setup-ready` (Maestro, web verifiers) is the laid-out container
    // of the interactive setup screen itself, so it is visible exactly when
    // the screen is. An empty 1×1 marker was dropped from Android's view
    // hierarchy behind the frame's ScrollView (seen in a device run). Not
    // collapsable, so Android never flattens it away.
    return (
        <View
            testID="hosted-setup-ready"
            collapsable={false}
            style={{ flex: 1 }}
        >
            {step}
        </View>
    );
}

function hasRevenueCatPublicKeyForPlatform(
    publicKeys: ReturnType<
        typeof readHostedRuntimeConfig
    >["revenueCatPublicKeys"],
): boolean {
    if (!publicKeys) {
        return false;
    }

    try {
        resolveRevenueCatApiKey(publicKeys, Platform.OS);
        return true;
    } catch {
        return false;
    }
}

function listRestoreOrManageReasons(
    state: ReturnType<typeof useHostedExperienceState>,
): string[] {
    const reasons: string[] = [];
    if (state.entitlementSnapshot === "expired") {
        reasons.push("entitlement_expired");
    }
    if (state.stationPhase === "suspended") {
        reasons.push("station_suspended");
    }
    if (state.stationPhase === "error") {
        reasons.push("station_error");
    }
    if (state.stationError) {
        reasons.push("station_error_detail");
    }
    if (state.polling.lastError) {
        reasons.push("polling_error");
    }
    if (state.revenuecatError) {
        reasons.push("revenuecat_error");
    }
    return reasons;
}

/** The account changed or the desktop handoff paused: not an inline error. */
