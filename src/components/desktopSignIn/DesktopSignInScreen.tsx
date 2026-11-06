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

import {
    HostedSetupBusyStep,
    HostedSetupSignInStep,
    type HostedSetupStatusMessage,
} from "@/src/components/HostedSetupSections";
import {
    DesktopNoticeStep,
    DesktopSignInCodeExpiredStep,
    DesktopSignInCodeStep,
    DesktopSignInConfirmStep,
} from "@/src/components/desktopSignIn/DesktopSignInSections";
import { useDesktopPagePrivacyMeta } from "@/src/components/desktopSignIn/useDesktopPagePrivacyMeta";
import {
    HostedApiClientRequestError,
    type HostedDesktopSignInCode,
    type HostedDesktopSignInCodeClient,
    HostedDesktopSignInCodeRateLimitedError,
    createHostedDesktopSignInCodeClient,
} from "@/src/hosted/apiClient";
import { useHostedAccountIdentity } from "@/src/hosted/auth/accountIdentity";
import { readHostedClerkPublishableKey } from "@/src/hosted/auth/clerk";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import { navigateToDesktopLoopback } from "@/src/hosted/desktop/desktopLoopbackNavigation";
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
import { useHostedSetupSignIn } from "@/src/hosted/experience/useHostedSetupSignIn";

/** W1 step 5: after this long on the page, the desktop isn't listening any more. */
export const DESKTOP_LOOPBACK_STALLED_AFTER_MS = 10_000;

/**
 * Where the signed-in part of W1 is. `code` holds the W6 manual code only
 * in memory and only for its lifetime; every other phase holds none.
 */
type DesktopSignInPhase =
    | { readonly kind: "confirm"; readonly error: string | null }
    | { readonly kind: "issuing"; readonly origin: "confirm" | "reissue" }
    | { readonly kind: "switching_account" }
    | {
          readonly kind: "code";
          readonly code: string;
          readonly expiresAtMs: number;
          readonly copied: boolean;
      }
    | { readonly kind: "code_expired"; readonly error: string | null }
    | { readonly kind: "returning" }
    | { readonly kind: "stalled" };

/** Test seams; production uses HCB, `window.location.replace` and the wall clock. */
export interface DesktopSignInScreenDependencies {
    readonly codeClient?: HostedDesktopSignInCodeClient;
    readonly navigateToLoopback?: (url: string) => void;
    readonly now?: () => number;
}

/**
 * W1 `/desktop-sign-in` (conduit-go hosted-conduit doc 13): validates the
 * link before anything else, signs in with the existing setup sign-in,
 * confirms the account, creates a one-time code and hands it to the
 * desktop's loopback listener (or shows it, `mode=code`, W6). The code,
 * state and challenge are never logged, persisted or cached.
 */
export function DesktopSignInScreen({
    search,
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
    return <DesktopSignInFlow request={link.request} {...dependencies} />;
}

function DesktopSignInFlow({
    request,
    codeClient: injectedCodeClient,
    navigateToLoopback = navigateToDesktopLoopback,
    now = Date.now,
}: {
    readonly request: DesktopSignInRequest;
} & DesktopSignInScreenDependencies) {
    const { t } = useTranslation();
    const state = useHostedExperienceState();
    const initialSessionResolved = useHostedExperienceInitialSessionResolved();
    const actions = useHostedExperienceActions();
    const { authReadiness } = useHostedExperienceContext();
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
    const setupSignIn = useHostedSetupSignIn({
        onStart: () => setSignInNotice(null),
        onCancelled: setSignInNotice,
    });

    const accountId =
        state.authPhase === "authenticated"
            ? (state.session?.accountId ?? null)
            : null;
    // Account epoch: a code issued for one account is discarded if the
    // browser's account changes (switch, sign-out, another sign-in) before
    // it is handed over.
    const accountIdRef = React.useRef(accountId);
    accountIdRef.current = accountId;
    const attemptRef = React.useRef(0);
    const issueInFlightRef = React.useRef(false);
    const mountedRef = React.useRef(true);
    React.useEffect(
        () => () => {
            mountedRef.current = false;
            attemptRef.current += 1;
        },
        [],
    );
    const previousAccountIdRef = React.useRef(accountId);
    React.useEffect(() => {
        if (previousAccountIdRef.current === accountId) return;
        previousAccountIdRef.current = accountId;
        attemptRef.current += 1;
        // Account switch: drop any shown code and in-flight result.
        setPhase((current) =>
            current.kind === "returning" || current.kind === "stalled"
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

    const codeExpiresAtMs = phase.kind === "code" ? phase.expiresAtMs : null;
    const [clockMs, setClockMs] = React.useState(now);
    React.useEffect(() => {
        if (codeExpiresAtMs === null) return;
        const tick = () => {
            const current = now();
            setClockMs(current);
            if (current >= codeExpiresAtMs) {
                setPhase({ kind: "code_expired", error: null });
            }
        };
        tick();
        const timer = setInterval(tick, 1_000);
        return () => clearInterval(timer);
    }, [codeExpiresAtMs, now]);

    const createCodeFor = React.useCallback(
        async (issuingAccountId: string): Promise<HostedDesktopSignInCode> => {
            const codeRequest = {
                code_challenge: request.codeChallenge,
                code_challenge_method: "S256" as const,
                ...displayEmailField(identity?.email ?? null),
            };
            const session = await actions.refreshSessionIfNeeded();
            if (session.accountId !== issuingAccountId) {
                throw new DesktopSignInAccountChangedError();
            }
            try {
                return await codeClient.createDesktopSignInCode(
                    session.accessToken,
                    codeRequest,
                );
            } catch (error) {
                if (
                    !(error instanceof HostedApiClientRequestError) ||
                    error.status !== 401
                ) {
                    throw error;
                }
                // One forced refresh and exactly one retry.
                const refreshed = await actions.refreshSession();
                if (refreshed.accountId !== issuingAccountId) {
                    throw new DesktopSignInAccountChangedError();
                }
                return codeClient.createDesktopSignInCode(
                    refreshed.accessToken,
                    codeRequest,
                );
            }
        },
        [actions, codeClient, identity?.email, request.codeChallenge],
    );

    /** Continue (or Try again) from the confirmation, or Get a new code (W6 reissue). */
    const issueCode = React.useCallback(
        async (origin: "confirm" | "reissue") => {
            const issuingAccountId = accountIdRef.current;
            // One code request at a time (a double click creates one code).
            if (!issuingAccountId || issueInFlightRef.current) return;
            issueInFlightRef.current = true;
            const attempt = ++attemptRef.current;
            const isCurrent = () =>
                mountedRef.current &&
                attempt === attemptRef.current &&
                accountIdRef.current === issuingAccountId;
            setPhase({ kind: "issuing", origin });
            let issued: HostedDesktopSignInCode;
            try {
                issued = await createCodeFor(issuingAccountId);
            } catch (error) {
                issueInFlightRef.current = false;
                if (!isCurrent()) return;
                const message = desktopSignInCodeErrorMessage(error, t);
                setPhase(
                    origin === "reissue"
                        ? { kind: "code_expired", error: message }
                        : { kind: "confirm", error: message },
                );
                return;
            }
            issueInFlightRef.current = false;
            if (!isCurrent()) {
                // Stale: the account changed or the page left; the code is dropped.
                if (
                    mountedRef.current &&
                    accountIdRef.current !== issuingAccountId
                )
                    setPhase({
                        kind: "confirm",
                        error: t("DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string"),
                    });
                return;
            }
            if (request.delivery === "code") {
                setPhase({
                    kind: "code",
                    code: issued.code,
                    expiresAtMs: now() + issued.expiresInSeconds * 1000,
                    copied: false,
                });
                return;
            }
            setPhase({ kind: "returning" });
            navigateToLoopback(
                buildDesktopLoopbackCallbackUrl(request, {
                    kind: "code",
                    code: issued.code,
                }),
            );
        },
        [createCodeFor, navigateToLoopback, now, request, t],
    );

    const cancel = React.useCallback(() => {
        attemptRef.current += 1;
        setupSignIn.abandonSignIn();
        setPhase({ kind: "returning" });
        navigateToLoopback(
            buildDesktopLoopbackCallbackUrl(request, { kind: "access_denied" }),
        );
    }, [navigateToLoopback, request, setupSignIn]);

    const switchToDifferentAccount = React.useCallback(async () => {
        attemptRef.current += 1;
        setPhase({ kind: "switching_account" });
        try {
            await actions.signOut({ stayOnPage: true });
        } finally {
            if (mountedRef.current) setPhase({ kind: "confirm", error: null });
        }
    }, [actions]);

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
    if (
        !initialSessionResolved ||
        state.authPhase === "authenticating" ||
        setupSignIn.providerSignInPending ||
        phase.kind === "switching_account"
    ) {
        return (
            <HostedSetupBusyStep
                message={t("CONNECTING_TO_YOUR_HOSTED_CONDUIT_I18N.string")}
                onClose={
                    phase.kind === "switching_account" ? undefined : cancel
                }
            />
        );
    }
    if (!accountId) {
        const statusMessages: HostedSetupStatusMessage[] = [
            ...(state.authError ? [{ text: state.authError }] : []),
            ...(signInNotice
                ? [{ text: signInNotice, testID: "hosted-setup-notice" }]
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
                actions={{
                    setupReady,
                    authReadiness,
                    authPhase: state.authPhase,
                    actionPending:
                        setupSignIn.providerSignInPending ||
                        setupSignIn.emailCodeSignInPending,
                    activatePlan: null,
                    activateOfferingsLoading: false,
                    activateOfferingsError: null,
                    onSignInGoogle: () =>
                        setupSignIn.signInWithProvider("google"),
                    onSignInApple: () =>
                        setupSignIn.signInWithProvider("apple"),
                    onSignInEmailCode: setupSignIn.signInWithEmailCode,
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
                code={phase.code}
                remainingSeconds={remainingSeconds}
                statusMessages={
                    phase.copied
                        ? [
                              {
                                  text: t(
                                      "DESKTOP_SIGN_IN_CODE_COPIED_I18N.string",
                                  ),
                                  testID: "desktop-sign-in-code-copied",
                              },
                          ]
                        : []
                }
                onCopy={() => {
                    void Clipboard.setStringAsync(phase.code).then(() =>
                        setPhase((current) =>
                            current.kind === "code" &&
                            current.code === phase.code
                                ? { ...current, copied: true }
                                : current,
                        ),
                    );
                }}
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
    return (
        <DesktopSignInConfirmStep
            maskedEmail={
                identity?.email
                    ? maskAccountEmailForDisplay(identity.email)
                    : null
            }
            retry={error !== null}
            pending={phase.kind === "issuing"}
            statusMessages={
                phase.kind === "issuing"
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
            onUseDifferentAccount={() => void switchToDifferentAccount()}
            onCancel={cancel}
        />
    );
}

const noop = () => {};

/** The browser's account changed between Continue and the code request. */
class DesktopSignInAccountChangedError extends Error {
    constructor() {
        super("Desktop sign-in account changed before the code was created");
        this.name = "DesktopSignInAccountChangedError";
    }
}

function displayEmailField(email: string | null): { display_email?: string } {
    return email && email.length <= 254 ? { display_email: email } : {};
}

function desktopSignInCodeErrorMessage(
    error: unknown,
    t: ReturnType<typeof useTranslation>["t"],
): string {
    if (error instanceof DesktopSignInAccountChangedError) {
        return t("DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string");
    }
    if (error instanceof HostedDesktopSignInCodeRateLimitedError) {
        return t("DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string");
    }
    return t("DESKTOP_SIGN_IN_CODE_ERROR_I18N.string");
}
