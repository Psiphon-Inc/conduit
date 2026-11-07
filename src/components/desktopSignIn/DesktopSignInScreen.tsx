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
    // Ownership of each code request: the account it was confirmed for, this
    // link and this page. An account switch, sign-out, a changed link,
    // Cancel or leaving the page ends it, so no code is minted or handed
    // over for anything else.
    const operations = useHostedAccountOperations({
        accountId,
        scopeKey: linkKey,
    });
    const attempt = React.useRef(0);
    const issueInFlight = React.useRef(false);
    const mounted = React.useRef(true);
    React.useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            attempt.current += 1;
        };
    }, []);
    const latestAccountId = React.useRef(accountId);
    latestAccountId.current = accountId;
    const previousAccountId = React.useRef(accountId);
    React.useEffect(() => {
        if (previousAccountId.current === accountId) return;
        previousAccountId.current = accountId;
        attempt.current += 1;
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
                // Deadline: the code leaves the page state.
                setPhase({ kind: "code_expired", error: null });
            }
        };
        tick();
        const timer = setInterval(tick, 1_000);
        return () => clearInterval(timer);
    }, [codeExpiresAtMs, now]);

    /**
     * Creates the code for `operation` only: its account's own session,
     * rechecked after every await and immediately before each S1 request
     * (the first and the single 401 retry).
     */
    const createCodeFor = React.useCallback(
        async (
            operation: HostedAccountOperation,
            isCurrent: () => boolean,
        ): Promise<
            TaggedResult<
                IssuedDesktopSignInCode,
                DesktopSignInCodeError | HostedAccountChangedError
            >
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
            const session = await actions.requireSessionForAccount(
                operation.accountId,
                operation.name,
            );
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
            // One forced refresh and exactly one retry, same account only.
            let refreshed;
            try {
                refreshed = await actions.refreshSession();
            } catch {
                return first;
            }
            if (refreshed.accountId !== operation.accountId || !isCurrent()) {
                return changed();
            }
            return codeClient.createDesktopSignInCode(
                refreshed.accessToken,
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
            const isCurrent = () =>
                capturedAttempt === attempt.current &&
                operation.value.isCurrent();
            setPhase({ kind: "issuing", origin });
            let issued: Awaited<ReturnType<typeof createCodeFor>>;
            try {
                issued = await createCodeFor(operation.value, isCurrent);
            } finally {
                issueInFlight.current = false;
            }
            if (!isCurrent()) {
                // Stale: the code (if any) is dropped unseen. Cancel, a
                // switch, a new link or leaving set their own state; an
                // account change on this page says so.
                if (!mounted.current) return;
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
                const message = desktopSignInCodeErrorMessage(issued.error, t);
                setPhase(
                    origin === "reissue"
                        ? { kind: "code_expired", error: message }
                        : { kind: "confirm", error: message },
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

    const cancel = React.useCallback(() => {
        attempt.current += 1;
        setupSignIn.abandonSignIn();
        setPhase({ kind: "returning" });
        navigateToLoopback(
            buildDesktopLoopbackCallbackUrl(request, { kind: "access_denied" }),
        );
    }, [navigateToLoopback, request, setupSignIn]);

    const switchToDifferentAccount = React.useCallback(async () => {
        attempt.current += 1;
        setPhase({ kind: "switching_account" });
        try {
            await actions.signOut({ stayOnPage: true });
        } finally {
            if (mounted.current) setPhase({ kind: "confirm", error: null });
        }
    }, [actions]);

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

function desktopSignInCodeErrorMessage(
    error: DesktopSignInCodeError | HostedAccountChangedError,
    t: ReturnType<typeof useTranslation>["t"],
): string {
    switch (error._tag) {
        case "HostedAccountChangedError":
            return t("DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string");
        case "DesktopSignInCodeRateLimitedError":
            return t("DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string");
        case "DesktopSignInCodeUnauthorizedError":
        case "DesktopSignInCodeRejectedError":
        case "DesktopSignInCodeUnavailableError":
            return t("DESKTOP_SIGN_IN_CODE_ERROR_I18N.string");
    }
}
