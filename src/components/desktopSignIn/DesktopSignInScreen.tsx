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
import * as Clipboard from "expo-clipboard";
import React from "react";
import { useTranslation } from "react-i18next";

import { type TaggedResult, errResult } from "@/src/common/taggedResult";
import {
    HostedSetupBusyStep,
    HostedSetupSignInStep,
    type HostedSetupStatusMessage,
} from "@/src/components/HostedSetupSections";
import { DesktopSignInHostedProviders } from "@/src/components/desktopSignIn/DesktopSignInHostedProviders";
import {
    DesktopNoticeStep,
    DesktopSignInCodeExpiredStep,
    DesktopSignInCodeStep,
    DesktopSignInConfirmStep,
    DesktopSignInSwitchAccountStuckStep,
} from "@/src/components/desktopSignIn/DesktopSignInSections";
import { useDesktopPagePrivacyMeta } from "@/src/components/desktopSignIn/useDesktopPagePrivacyMeta";
import {
    type HostedDesktopSignInCodeClient,
    createHostedDesktopSignInCodeClient,
} from "@/src/hosted/apiClient";
import { useHostedAccountIdentity } from "@/src/hosted/auth/accountIdentity";
import { readHostedClerkPublishableKey } from "@/src/hosted/auth/clerk";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import { navigateToDesktopLoopback } from "@/src/hosted/desktop/desktopLoopbackNavigation";
import type {
    DesktopSignInCode,
    DesktopSignInCodeError,
    IssuedDesktopSignInCode,
} from "@/src/hosted/desktop/desktopSignInCode";
import {
    type DesktopSignInRequest,
    buildDesktopLoopbackCallbackUrl,
    parseDesktopSignInLink,
} from "@/src/hosted/desktop/desktopSignInRequest";
import { maskAccountEmailForDisplay } from "@/src/hosted/desktop/maskedAccountEmail";
import { useHostedExperienceContext } from "@/src/hosted/experience/context";
import {
    useHostedExperienceActions,
    useHostedExperienceInitialSessionResolved,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import {
    HostedAccountChangedError,
    type HostedAccountOperation,
    useHostedAccountOperations,
} from "@/src/hosted/experience/hostedAccountOperation";
import { useHostedSetupSignIn } from "@/src/hosted/experience/useHostedSetupSignIn";
import {
    signOutCleanupStatusMessage,
    useHostedSignOutCleanupNotice,
} from "@/src/hosted/experience/useHostedSignOutCleanupNotice";
import type { HostedSessionLookupError } from "@/src/hosted/hostedSessionLookup";
import type { HostedSessionOwner } from "@/src/hosted/sessionQueries";

/** W1 step 5: after this long on the page, the desktop isn't listening any more. */
export const DESKTOP_LOOPBACK_STALLED_AFTER_MS = 10_000;

/** “Use a different account”: how long the browser sign-out may take before the page offers Try again / Cancel. */
export const DESKTOP_SWITCH_ACCOUNT_TIMEOUT_MS = 10_000;

/** Every expected failure of creating a code: session lookup or S1. */
type DesktopSignInFailure = DesktopSignInCodeError | HostedSessionLookupError;

/**
 * Where the signed-in part of W1 is. `code` holds the W6 manual code only
 * in memory and only for its lifetime; every other phase holds none.
 */
type DesktopSignInPhase =
    | { readonly kind: "confirm"; readonly error: string | null }
    | { readonly kind: "issuing"; readonly origin: "confirm" | "reissue" }
    | { readonly kind: "switching_account"; readonly stuck: boolean }
    | {
          readonly kind: "code";
          readonly code: DesktopSignInCode;
          readonly expiresAtMs: number;
          readonly copy: "idle" | "copied" | "failed";
      }
    | { readonly kind: "code_expired"; readonly error: string | null }
    | { readonly kind: "returning" }
    | { readonly kind: "stalled" };

/** Test seams; production uses HCB, `window.location.replace`, the clipboard and the wall clock. */
export interface DesktopSignInScreenDependencies {
    readonly codeClient?: HostedDesktopSignInCodeClient;
    readonly navigateToLoopback?: (url: string) => void;
    readonly copyToClipboard?: (text: string) => Promise<unknown>;
    readonly now?: () => number;
    /**
     * The providers mounted only for a valid link (auth SDK, hosted session,
     * HCB). Defaults to `DesktopSignInHostedProviders`.
     */
    readonly HostedProviders?: React.ComponentType<React.PropsWithChildren>;
}

/**
 * W1 `/desktop-sign-in` (conduit-go hosted-conduit doc 13). The link is
 * validated first; an invalid link renders a static page without mounting
 * the auth SDK, hosted session, HCB or RevenueCat. A valid link mounts them
 * and the sign-in flow, keyed by the link so a changed link starts over.
 * An account already signed in (restored, reused by the auth provider or
 * signed in elsewhere) is confirmed with an explicit Continue; a sign-in
 * the person just completed on this page continues without asking again.
 * The code, state and challenge are never logged, persisted or cached.
 */
export function DesktopSignInScreen({
    search,
    HostedProviders = DesktopSignInHostedProviders,
    ...dependencies
}: { readonly search: string } & DesktopSignInScreenDependencies) {
    useDesktopPagePrivacyMeta();
    const { t } = useTranslation();
    const link = React.useMemo(() => parseDesktopSignInLink(search), [search]);
    if (link.kind === "invalid") {
        return (
            <DesktopNoticeStep
                testID="desktop-sign-in-invalid"
                title={t("DESKTOP_SIGN_IN_INVALID_LINK_TITLE_I18N.string")}
                body={t("DESKTOP_SIGN_IN_INVALID_LINK_BODY_I18N.string")}
            />
        );
    }
    return (
        <HostedProviders>
            <DesktopSignInFlow
                key={search}
                linkKey={search}
                request={link.request}
                {...dependencies}
            />
        </HostedProviders>
    );
}

function DesktopSignInFlow({
    request,
    linkKey,
    codeClient: injectedCodeClient,
    navigateToLoopback = navigateToDesktopLoopback,
    copyToClipboard = Clipboard.setStringAsync,
    now = Date.now,
}: {
    readonly request: DesktopSignInRequest;
    readonly linkKey: string;
} & Omit<DesktopSignInScreenDependencies, "HostedProviders">) {
    const { t } = useTranslation();
    const state = useHostedExperienceState();
    const initialSessionResolved = useHostedExperienceInitialSessionResolved();
    const actions = useHostedExperienceActions();
    const { authReadiness } = useHostedExperienceContext();
    // A switch's sign-out whose saved sign-in couldn't be removed.
    const signOutCleanup = useHostedSignOutCleanupNotice();
    const identity = useHostedAccountIdentity();
    const config = React.useMemo(readHostedRuntimeConfig, []);
    const hasClerkKey = React.useMemo(
        () => readHostedClerkPublishableKey().length > 0,
        [],
    );
    const codeClient = React.useMemo(
        () =>
            injectedCodeClient ??
            createHostedDesktopSignInCodeClient({ baseUrl: config.baseUrl }),
        [config.baseUrl, injectedCodeClient],
    );

    const [phase, setPhase] = React.useState<DesktopSignInPhase>({
        kind: "confirm",
        error: null,
    });
    const [signInNotice, setSignInNotice] = React.useState<string | null>(null);

    const accountId =
        state.authPhase === "authenticated"
            ? (state.session?.accountId ?? null)
            : null;
    // Ownership of each code request: the logical session (account and
    // generation) it was confirmed for, this link and this page. An account
    // switch, sign-out, a changed link, Cancel or leaving the page ends it,
    // so no code is minted or handed over for anything else.
    const operations = useHostedAccountOperations({
        scopeKey: linkKey,
        currentSessionOwner: actions.currentSessionOwner,
    });
    const attempt = React.useRef(0);
    const issueInFlight = React.useRef(false);
    // “Use a different account”: its own owner generation (bumped by each
    // switch, Cancel and unmount), the page's current switch (see
    // `AccountSwitch`) and its timeout.
    const switchAttempt = React.useRef(0);
    const accountSwitch = React.useRef<AccountSwitch | null>(null);
    const switchTimer = React.useRef<ReturnType<typeof setTimeout> | null>(
        null,
    );
    const mounted = React.useRef(true);
    // A sign-in started on this page: the switch generation it started in
    // (Cancel, a switch or leaving since then disowns it), and, once it
    // completed interactively, the one continuation it is owed.
    const signInSwitchAttempt = React.useRef<number | null>(null);
    const [freshSignIn, setFreshSignIn] =
        React.useState<FreshDesktopSignIn | null>(null);
    const setupSignIn = useHostedSetupSignIn({
        onStart: () => {
            setSignInNotice(null);
            signInSwitchAttempt.current = switchAttempt.current;
        },
        onCancelled: setSignInNotice,
        onSignedIn: (signedIn) => {
            // Only the auth provider's own flow, completed for this page's
            // sign-in: a reused provider session still asks to Continue.
            if (
                mounted.current &&
                signedIn.provenance === "interactive" &&
                signInSwitchAttempt.current === switchAttempt.current
            ) {
                setFreshSignIn({
                    owner: signedIn.owner,
                    switchAttempt: switchAttempt.current,
                });
            }
        },
    });
    React.useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            attempt.current += 1;
            switchAttempt.current += 1;
            accountSwitch.current = null;
            if (switchTimer.current) clearTimeout(switchTimer.current);
        };
    }, []);
    const latestAccountId = React.useRef(accountId);
    latestAccountId.current = accountId;
    const previousAccountId = React.useRef(accountId);
    React.useEffect(() => {
        if (previousAccountId.current === accountId) return;
        previousAccountId.current = accountId;
        attempt.current += 1;
        // Account switch: drop any shown code and in-flight result. A
        // sign-out in progress keeps its own phase until it settles.
        setPhase((current) =>
            current.kind === "returning" ||
            current.kind === "stalled" ||
            current.kind === "switching_account"
                ? current
                : { kind: "confirm", error: null },
        );
    }, [accountId]);

    const returning = phase.kind === "returning";
    React.useEffect(() => {
        if (!returning) return;
        const timer = setTimeout(
            () => setPhase({ kind: "stalled" }),
            DESKTOP_LOOPBACK_STALLED_AFTER_MS,
        );
        return () => clearTimeout(timer);
    }, [returning]);

    const phaseKind = phase.kind;
    const codeExpiresAtMs = phase.kind === "code" ? phase.expiresAtMs : null;
    const [clockMs, setClockMs] = React.useState(now);
    React.useEffect(() => {
        if (codeExpiresAtMs === null) return;
        const tick = () => {
            const current = now();
            setClockMs(current);
            if (current >= codeExpiresAtMs) {
                // Deadline: the code leaves the page state.
                setPhase({ kind: "code_expired", error: null });
            }
        };
        tick();
        const timer = setInterval(tick, 1_000);
        return () => clearInterval(timer);
    }, [codeExpiresAtMs, now]);

    /**
     * Creates the code for `operation` only: its own logical session,
     * rechecked after every await and immediately before each S1 request
     * (the first and the single 401 retry). Expected failures (session
     * unavailable or ended, account changed, S1 errors) are values.
     */
    const createCodeFor = React.useCallback(
        async (
            operation: HostedAccountOperation,
            isCurrent: () => boolean,
        ): Promise<
            TaggedResult<IssuedDesktopSignInCode, DesktopSignInFailure>
        > => {
            const changed = () =>
                errResult(new HostedAccountChangedError(operation.name));
            const email = identity?.email ?? null;
            const codeRequest = {
                code_challenge: request.codeChallenge,
                code_challenge_method: "S256" as const,
                ...(email && email.length <= 254
                    ? { display_email: email }
                    : {}),
            };
            const session = await actions.requireSessionForAccount(operation);
            if (session._tag === "err") return session;
            if (!isCurrent()) return changed();
            const first = await codeClient.createDesktopSignInCode(
                session.value.accessToken,
                codeRequest,
            );
            if (
                first._tag === "ok" ||
                first.error._tag !== "DesktopSignInCodeUnauthorizedError"
            ) {
                return first;
            }
            if (!isCurrent()) return changed();
            // One forced refresh of the operation's own session and exactly
            // one retry.
            const refreshed = await actions.refreshSessionForAccount(operation);
            if (refreshed._tag === "err") return refreshed;
            if (!isCurrent()) return changed();
            return codeClient.createDesktopSignInCode(
                refreshed.value.accessToken,
                codeRequest,
            );
        },
        [actions, codeClient, identity?.email, request.codeChallenge],
    );

    /** Continue (or Try again) from the confirmation, or Get a new code (W6 reissue). */
    const issueCode = React.useCallback(
        async (origin: "confirm" | "reissue") => {
            // One code request at a time (a double click creates one code).
            if (issueInFlight.current) return;
            const operation = operations.begin("desktop_sign_in_code");
            if (operation._tag === "err") return;
            issueInFlight.current = true;
            const capturedAttempt = ++attempt.current;
            const capturedSwitch = switchAttempt.current;
            const isCurrent = () =>
                capturedAttempt === attempt.current &&
                operation.value.isCurrent();
            const failedPhase = (message: string): DesktopSignInPhase =>
                origin === "reissue"
                    ? { kind: "code_expired", error: message }
                    : { kind: "confirm", error: message };
            setPhase({ kind: "issuing", origin });
            let issued: Awaited<ReturnType<typeof createCodeFor>>;
            try {
                issued = await createCodeFor(operation.value, isCurrent);
            } catch (defect) {
                // Not an expected failure: still leave an actionable page
                // for this attempt, then let the defect surface.
                if (mounted.current && isCurrent()) {
                    setPhase(
                        failedPhase(
                            t("DESKTOP_SIGN_IN_CODE_ERROR_I18N.string"),
                        ),
                    );
                }
                throw defect;
            } finally {
                issueInFlight.current = false;
            }
            if (!isCurrent()) {
                // Stale: the code (if any) is dropped unseen. Cancel, a
                // switch, a new link or leaving set their own state; an
                // account change on this page says so.
                if (!mounted.current) return;
                if (
                    issued._tag === "err" &&
                    issued.error._tag === "HostedSessionSignInRequiredError" &&
                    switchAttempt.current === capturedSwitch
                ) {
                    // This lookup ended the session (expired or refused)
                    // and neither Cancel nor a switch came since: the page
                    // shows sign-in again, saying why.
                    const endedHere = (current: DesktopSignInPhase) =>
                        current.kind === "confirm" ||
                        current.kind === "issuing" ||
                        current.kind === "code_expired";
                    setPhase((current) =>
                        endedHere(current)
                            ? { kind: "confirm", error: null }
                            : current,
                    );
                    setSignInNotice(
                        t("DESKTOP_SIGN_IN_SIGN_IN_AGAIN_I18N.string"),
                    );
                    return;
                }
                setPhase((current) =>
                    current.kind === "confirm" &&
                    latestAccountId.current !== operation.value.accountId
                        ? {
                              kind: "confirm",
                              error: t(
                                  "DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string",
                              ),
                          }
                        : current,
                );
                return;
            }
            if (issued._tag === "err") {
                setPhase(
                    failedPhase(desktopSignInFailureMessage(issued.error, t)),
                );
                return;
            }
            if (request.delivery === "code") {
                setPhase({
                    kind: "code",
                    code: issued.value.code,
                    expiresAtMs: now() + issued.value.expiresInSeconds * 1000,
                    copy: "idle",
                });
                return;
            }
            setPhase({ kind: "returning" });
            navigateToLoopback(
                buildDesktopLoopbackCallbackUrl(request, {
                    kind: "code",
                    code: issued.value.code,
                }),
            );
        },
        [createCodeFor, navigateToLoopback, now, operations, request, t],
    );

    // A fresh sign-in continues once, as Continue would, after the render
    // that shows its account (so after the account change effect above).
    // It is consumed here whatever happens: Cancel, a switch, leaving,
    // another logical session, a code request already running or another
    // step since leave the explicit confirmation instead.
    React.useEffect(() => {
        if (!freshSignIn) return;
        setFreshSignIn(null);
        if (
            !mounted.current ||
            freshSignIn.switchAttempt !== switchAttempt.current ||
            issueInFlight.current ||
            phaseKind !== "confirm" ||
            !sameSessionOwner(freshSignIn.owner, actions.currentSessionOwner())
        ) {
            return;
        }
        void issueCode("confirm");
    }, [actions, freshSignIn, issueCode, phaseKind]);

    const cancel = React.useCallback(() => {
        attempt.current += 1;
        switchAttempt.current += 1;
        // A dispatched sign-out can't be undone; it just no longer owns the page.
        accountSwitch.current = null;
        if (switchTimer.current) clearTimeout(switchTimer.current);
        setupSignIn.abandonSignIn();
        setPhase({ kind: "returning" });
        navigateToLoopback(
            buildDesktopLoopbackCallbackUrl(request, { kind: "access_denied" }),
        );
    }, [navigateToLoopback, request, setupSignIn]);

    /** The page still belongs to `owned`: mounted, not cancelled, not replaced. */
    const ownsSwitch = React.useCallback(
        (owned: AccountSwitch) =>
            mounted.current && accountSwitch.current === owned,
        [],
    );

    /** Shows the stuck step for `owned` once it has been pending too long. */
    const watchSwitch = React.useCallback(
        (owned: AccountSwitch) => {
            if (switchTimer.current) clearTimeout(switchTimer.current);
            switchTimer.current = setTimeout(() => {
                if (ownsSwitch(owned) && !owned.settled) {
                    setPhase({ kind: "switching_account", stuck: true });
                }
            }, DESKTOP_SWITCH_ACCOUNT_TIMEOUT_MS);
        },
        [ownsSwitch],
    );

    /**
     * `owned`'s sign-out settled (on time or late, resolved or rejected)
     * while it still owns the page: the switch is over, and the page
     * follows the session as it is now. Signed out: sign in. Another
     * logical session (another account, or the same one signed in again):
     * say so; it still needs an explicit Continue.
     */
    const finishSwitch = React.useCallback(
        (owned: AccountSwitch) => {
            if (switchTimer.current) clearTimeout(switchTimer.current);
            accountSwitch.current = null;
            const now = actions.currentSessionOwner();
            setPhase({
                kind: "confirm",
                error:
                    now !== null && !sameSessionOwner(now, owned.from)
                        ? t("DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string")
                        : null,
            });
        },
        [actions, t],
    );

    /**
     * “Use a different account”: ends any code request and clears a shown
     * code at once, captures the logical session it leaves and dispatches
     * its single sign-out. While one is pending it is joined instead.
     */
    const switchToDifferentAccount = React.useCallback(() => {
        const pending = accountSwitch.current;
        if (pending && ownsSwitch(pending)) {
            setPhase({ kind: "switching_account", stuck: false });
            watchSwitch(pending);
            return;
        }
        attempt.current += 1;
        switchAttempt.current += 1;
        const owned: AccountSwitch = {
            from: actions.currentSessionOwner(),
            settled: false,
        };
        accountSwitch.current = owned;
        setPhase({ kind: "switching_account", stuck: false });
        watchSwitch(owned);
        const settle = () => {
            owned.settled = true;
            if (ownsSwitch(owned)) finishSwitch(owned);
        };
        void actions.signOut({ stayOnPage: true }).then(settle, settle);
    }, [actions, finishSwitch, ownsSwitch, watchSwitch]);

    /**
     * Try again on the stuck step: waits again for the same pending
     * sign-out, never a second one. Once that settled, the page has
     * already moved on (`finishSwitch`); a Try again still on screen then
     * does nothing, and it never signs out a session signed in later.
     */
    const retrySwitch = React.useCallback(() => {
        const owned = accountSwitch.current;
        if (!owned || !ownsSwitch(owned) || owned.settled) return;
        setPhase({ kind: "switching_account", stuck: false });
        watchSwitch(owned);
    }, [ownsSwitch, watchSwitch]);

    const copyCode = React.useCallback(
        async (code: DesktopSignInCode) => {
            const capturedAttempt = attempt.current;
            const stillShown = (current: DesktopSignInPhase) =>
                capturedAttempt === attempt.current &&
                current.kind === "code" &&
                current.code.isSameDesktopSignInCode(code);
            let copied = true;
            try {
                await copyToClipboard(code.revealDesktopSignInCode());
            } catch {
                // Never surfaced with the code; the person can select it.
                copied = false;
            }
            if (!mounted.current) return;
            setPhase((current) =>
                stillShown(current) && current.kind === "code"
                    ? { ...current, copy: copied ? "copied" : "failed" }
                    : current,
            );
        },
        [copyToClipboard],
    );

    if (phase.kind === "returning") {
        return (
            <HostedSetupBusyStep
                message={t("DESKTOP_SIGN_IN_RETURNING_I18N.string")}
            />
        );
    }
    if (phase.kind === "stalled") {
        return (
            <DesktopNoticeStep
                testID="desktop-sign-in-stalled"
                title={t("DESKTOP_SIGN_IN_STALLED_TITLE_I18N.string")}
                body={t("DESKTOP_SIGN_IN_STALLED_BODY_I18N.string")}
            />
        );
    }
    if (phase.kind === "switching_account" && phase.stuck) {
        return (
            <DesktopSignInSwitchAccountStuckStep
                onRetry={retrySwitch}
                onCancel={cancel}
            />
        );
    }
    if (
        !initialSessionResolved ||
        state.authPhase === "authenticating" ||
        setupSignIn.providerSignInPending ||
        // Signed in by this page's email code, its setup still loading.
        (accountId !== null && setupSignIn.emailCodeSignInPending) ||
        phase.kind === "switching_account"
    ) {
        return (
            <HostedSetupBusyStep
                message={t("CONNECTING_TO_YOUR_HOSTED_CONDUIT_I18N.string")}
                onClose={cancel}
            />
        );
    }
    if (!accountId) {
        const statusMessages: HostedSetupStatusMessage[] = [
            ...(state.authError ? [{ text: state.authError }] : []),
            ...(signInNotice
                ? [{ text: signInNotice, testID: "hosted-setup-notice" }]
                : []),
            ...(signOutCleanup
                ? [signOutCleanupStatusMessage(signOutCleanup)]
                : []),
        ];
        const setupReady = Boolean(config.baseUrl) && hasClerkKey;
        return (
            <HostedSetupSignInStep
                step={null}
                headline={t("DESKTOP_SIGN_IN_TITLE_I18N.string")}
                body={t("DESKTOP_SIGN_IN_SIGN_IN_BODY_I18N.string")}
                onClose={cancel}
                setupIncomplete={!setupReady}
                statusMessages={statusMessages}
                signOutCleanup={signOutCleanup}
                actions={{
                    setupReady,
                    authReadiness,
                    authPhase: state.authPhase,
                    actionPending:
                        setupSignIn.providerSignInPending ||
                        setupSignIn.emailCodeSignInPending ||
                        setupSignIn.ticketSignInPending,
                    activatePlan: null,
                    activateOfferingsLoading: false,
                    activateOfferingsError: null,
                    onSignInGoogle: () =>
                        setupSignIn.signInWithProvider("google"),
                    onSignInApple: () =>
                        setupSignIn.signInWithProvider("apple"),
                    onSignInEmailCode: setupSignIn.signInWithEmailCode,
                    onSignInTicket: setupSignIn.signInWithTicket,
                    onPurchase: noop,
                    onRestorePurchases: noop,
                    onRecoverAccess: noop,
                    recoverActionPending: false,
                    onOpenManage: noop,
                }}
            />
        );
    }
    if (phase.kind === "code") {
        const remainingSeconds = Math.max(
            0,
            Math.ceil((phase.expiresAtMs - clockMs) / 1000),
        );
        return (
            <DesktopSignInCodeStep
                code={phase.code.revealDesktopSignInCode()}
                remainingSeconds={remainingSeconds}
                statusMessages={
                    phase.copy === "copied"
                        ? [
                              {
                                  text: t(
                                      "DESKTOP_SIGN_IN_CODE_COPIED_I18N.string",
                                  ),
                                  testID: "desktop-sign-in-code-copied",
                              },
                          ]
                        : phase.copy === "failed"
                          ? [
                                {
                                    text: t(
                                        "DESKTOP_SIGN_IN_CODE_COPY_FAILED_I18N.string",
                                    ),
                                    testID: "desktop-sign-in-code-copy-failed",
                                },
                            ]
                          : []
                }
                onCopy={() => void copyCode(phase.code)}
                onCancel={cancel}
            />
        );
    }
    if (
        phase.kind === "code_expired" ||
        (phase.kind === "issuing" && phase.origin === "reissue")
    ) {
        return (
            <DesktopSignInCodeExpiredStep
                pending={phase.kind === "issuing"}
                statusMessages={
                    phase.kind === "code_expired" && phase.error
                        ? [
                              {
                                  text: phase.error,
                                  testID: "desktop-sign-in-error",
                              },
                          ]
                        : []
                }
                onNewCode={() => void issueCode("reissue")}
                onCancel={cancel}
            />
        );
    }
    const error = phase.kind === "confirm" ? phase.error : null;
    // A fresh sign-in about to continue reads as creating its code already.
    const issuing = phase.kind === "issuing" || freshSignIn !== null;
    return (
        <DesktopSignInConfirmStep
            maskedEmail={
                identity?.email
                    ? maskAccountEmailForDisplay(identity.email)
                    : null
            }
            retry={error !== null}
            pending={issuing}
            statusMessages={
                issuing
                    ? [
                          {
                              text: t(
                                  "DESKTOP_SIGN_IN_CREATING_CODE_I18N.string",
                              ),
                              testID: "desktop-sign-in-issuing",
                          },
                      ]
                    : error
                      ? [{ text: error, testID: "desktop-sign-in-error" }]
                      : []
            }
            onContinue={() => void issueCode("confirm")}
            onUseDifferentAccount={switchToDifferentAccount}
            onCancel={cancel}
        />
    );
}

const noop = () => {};

/**
 * One “Use a different account” on this page: the logical session it
 * leaves (`from`, captured once when the person asked) and whether its
 * single dispatched sign-out has settled. The page reacts to it only
 * while it is the page's current switch (`accountSwitch`: not cancelled,
 * finished or unmounted), and never re-targets it at a session signed in
 * later.
 */
interface AccountSwitch {
    readonly from: HostedSessionOwner | null;
    settled: boolean;
}

/**
 * A sign-in this page completed through the auth provider's own flow
 * (`interactive`; never a restored, reused or elsewhere-made session):
 * the logical session it committed and the page's switch generation it
 * belongs to. It lives only in this page instance's memory, so a reload,
 * remount or new link never continues it.
 */
interface FreshDesktopSignIn {
    readonly owner: HostedSessionOwner;
    readonly switchAttempt: number;
}

function sameSessionOwner(
    left: HostedSessionOwner,
    right: HostedSessionOwner | null,
): boolean {
    return (
        right !== null &&
        left.accountId === right.accountId &&
        left.generation === right.generation
    );
}

function desktopSignInFailureMessage(
    error: DesktopSignInFailure,
    t: ReturnType<typeof useTranslation>["t"],
): string {
    switch (error._tag) {
        case "HostedAccountChangedError":
            return t("DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string");
        case "HostedSessionUnavailableError":
            return t("DESKTOP_SIGN_IN_SESSION_UNAVAILABLE_I18N.string");
        case "HostedSessionSignInRequiredError":
            return t("DESKTOP_SIGN_IN_SIGN_IN_AGAIN_I18N.string");
        case "DesktopSignInCodeRateLimitedError":
            return t("DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string");
        case "DesktopSignInCodeUnauthorizedError":
        case "DesktopSignInCodeRejectedError":
        case "DesktopSignInCodeUnavailableError":
            return t("DESKTOP_SIGN_IN_CODE_ERROR_I18N.string");
    }
}
