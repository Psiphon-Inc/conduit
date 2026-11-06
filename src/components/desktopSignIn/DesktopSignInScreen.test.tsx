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
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    DESKTOP_LOOPBACK_STALLED_AFTER_MS,
    DesktopSignInScreen,
} from "@/src/components/desktopSignIn/DesktopSignInScreen";
import {
    HostedApiClientRequestError,
    type HostedDesktopSignInCodeClient,
    HostedDesktopSignInCodeRateLimitedError,
} from "@/src/hosted/apiClient";
import {
    type HostedAccountIdentity,
    HostedAccountIdentityProvider,
} from "@/src/hosted/auth/accountIdentity";
import { createInitialHostedExperienceState } from "@/src/hosted/experience/stateMachine";
import type { HostedExperienceState } from "@/src/hosted/experience/types";
import type { HostedSession } from "@/src/hosted/sessionClient";
import translationEN from "@/src/i18n/locales/en/translation.json";

// The W1 page against faked owners: no auth SDK, HCB or navigation is
// touched. All values are synthetic.
jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));
jest.mock("expo-clipboard", () => ({
    setStringAsync: jest.fn(async () => true),
}));
jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));
jest.mock("@/src/hosted/config", () => ({
    readHostedRuntimeConfig: () => ({ baseUrl: "https://hcb.example.test" }),
}));
jest.mock("@/src/hosted/auth/clerk", () => ({
    readHostedClerkPublishableKey: () => "pk_test_synthetic",
}));

const CHALLENGE = "SyntheticChallenge_0123456789-abcdefghijklm";
const STATE = "synthetic-state-0123456789";
const CODE = "SyntheticOneTimeCode_0123456789-abcdefghijk";
const LINK = `?code_challenge=${CHALLENGE}&code_challenge_method=S256&state=${STATE}&port=49152&next=done&client_version=2.7.0`;

function session(accountId: string): HostedSession {
    return {
        accountId,
        accessToken: `access-${accountId}`,
        accessTokenExpiresAtMs: 1,
        refreshToken: `refresh-${accountId}`,
        refreshTokenExpiresAtMs: 2,
        personalPairingWrapperBaseUrl: null,
        accountProfile: null,
    };
}

function signedIn(accountId: string): Partial<HostedExperienceState> {
    return { authPhase: "authenticated", session: session(accountId) };
}

let mockState: HostedExperienceState = createInitialHostedExperienceState();
let mockInitialSessionResolved = true;
const mockActions = {
    signIn: jest.fn(async () => {}),
    startEmailCodeSignIn: jest.fn(async () => {}),
    completeEmailCodeSignIn: jest.fn(async () => {}),
    signOut: jest.fn(async () => {}),
    deleteAccount: jest.fn(async () => {}),
    pollConduitsOnce: jest.fn(async () => {}),
    refreshSessionIfNeeded: jest.fn(async () => mockState.session!),
    refreshSession: jest.fn(async () => mockState.session!),
    restorePurchases: jest.fn(async () => {}),
    purchasePackage: jest.fn(async () => {}),
    updateAccountAlias: jest.fn(),
};
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceState: () => mockState,
    useHostedExperienceInitialSessionResolved: () => mockInitialSessionResolved,
    useHostedExperienceActions: () => mockActions,
}));
jest.mock("@/src/hosted/experience/context", () => ({
    useHostedExperienceContext: () => ({ authReadiness: { status: "ready" } }),
}));

const createDesktopSignInCode = jest.fn<
    ReturnType<HostedDesktopSignInCodeClient["createDesktopSignInCode"]>,
    Parameters<HostedDesktopSignInCodeClient["createDesktopSignInCode"]>
>();
const codeClient: HostedDesktopSignInCodeClient = { createDesktopSignInCode };
const navigateToLoopback = jest.fn();
let nowMs = 1_000_000;
const now = () => nowMs;

const IDENTITY: HostedAccountIdentity = {
    email: "dana@example.com",
    linkedProviders: ["google"],
};

const mounted: { renderer: ReactTestRenderer; client: QueryClient }[] = [];
let i18n: ReturnType<typeof createInstance>;

function tree(search: string, identity: HostedAccountIdentity | null) {
    return (
        <QueryClientProvider client={mounted[mounted.length - 1].client}>
            <I18nextProvider i18n={i18n}>
                <HostedAccountIdentityProvider value={identity}>
                    <DesktopSignInScreen
                        search={search}
                        codeClient={codeClient}
                        navigateToLoopback={navigateToLoopback}
                        now={now}
                    />
                </HostedAccountIdentityProvider>
            </I18nextProvider>
        </QueryClientProvider>
    );
}

async function renderPage(
    state: Partial<HostedExperienceState> = {},
    { search = LINK, identity = IDENTITY as HostedAccountIdentity | null } = {},
) {
    mockState = { ...createInitialHostedExperienceState(), ...state };
    i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false, gcTime: Infinity },
            mutations: { retry: false, gcTime: Infinity },
        },
    });
    mounted.push({ renderer: undefined as never, client });
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(tree(search, identity));
    });
    mounted[mounted.length - 1].renderer = renderer;
    const rerender = async (
        next: Partial<HostedExperienceState>,
        nextIdentity: HostedAccountIdentity | null = identity,
    ) => {
        mockState = { ...createInitialHostedExperienceState(), ...next };
        await act(async () => {
            renderer.update(tree(search, nextIdentity));
        });
    };
    return { renderer, rerender };
}

function texts(renderer: ReactTestRenderer): string[] {
    return renderer.root
        .findAllByType(Text)
        .map((text) => [text.props.children].flat().join(""));
}

function hasTestID(renderer: ReactTestRenderer, testID: string): boolean {
    return (
        renderer.root.findAll((node) => node.props.testID === testID).length > 0
    );
}

function press(renderer: ReactTestRenderer, testID: string) {
    return act(async () => {
        renderer.root
            .find(
                (node) =>
                    node.props.testID === testID &&
                    typeof node.props.onPress === "function",
            )
            .props.onPress();
    });
}

async function flush() {
    await act(async () => {
        await new Promise((resolve) => setImmediate(resolve));
    });
}

const consoleCalls: unknown[][] = [];
const originalOs = Platform.OS;
beforeEach(() => {
    jest.clearAllMocks();
    mockInitialSessionResolved = true;
    nowMs = 1_000_000;
    Platform.OS = "web";
    consoleCalls.length = 0;
    for (const method of ["log", "info", "warn", "error"] as const) {
        jest.spyOn(console, method).mockImplementation((...args) => {
            consoleCalls.push(args);
        });
    }
    createDesktopSignInCode.mockResolvedValue({
        code: CODE,
        expiresInSeconds: 60,
    });
});
afterEach(async () => {
    // Privacy: the code, the state and the challenge never reach logs or
    // client events (console-only telemetry).
    const logged = JSON.stringify(consoleCalls, (_key, value) =>
        value instanceof Error ? `${value.name}:${value.message}` : value,
    );
    for (const secret of [CODE, STATE, CHALLENGE]) {
        expect(logged).not.toContain(secret);
    }
    jest.restoreAllMocks();
    Platform.OS = originalOs;
    await act(async () => {
        for (const { renderer, client } of mounted.splice(0)) {
            renderer?.unmount();
            client.clear();
        }
    });
});

describe("W1 /desktop-sign-in", () => {
    it.each([
        ["missing port", LINK.replace("&port=49152", "")],
        [
            "missing port with mode=code",
            `${LINK.replace("&port=49152", "")}&mode=code`,
        ],
        ["a repeated state", `${LINK}&state=${STATE}`],
        ["a short challenge", LINK.replace(CHALLENGE, CHALLENGE.slice(1))],
    ])(
        "rejects %s before sign-in or any account step",
        async (_label, search) => {
            const { renderer } = await renderPage({}, { search });
            expect(texts(renderer)).toEqual(
                expect.arrayContaining([
                    "This sign-in link isn't valid",
                    "Return to Conduit and try again.",
                ]),
            );
            expect(hasTestID(renderer, "signin-google")).toBe(false);
            expect(mockActions.signIn).not.toHaveBeenCalled();
            expect(mockActions.refreshSessionIfNeeded).not.toHaveBeenCalled();
        },
    );

    it("an invalid link stays invalid even when signed in", async () => {
        const { renderer } = await renderPage(signedIn("acct_a"), {
            search: `${LINK}&next=elsewhere`,
        });
        expect(hasTestID(renderer, "desktop-sign-in-invalid")).toBe(true);
        expect(hasTestID(renderer, "desktop-sign-in-continue")).toBe(false);
    });

    it("signed out → existing setup sign-in → confirm → code → loopback redirect", async () => {
        const { renderer, rerender } = await renderPage();
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                "Sign in to Conduit on this computer",
                "Sign in with Google",
            ]),
        );
        await press(renderer, "signin-google");
        expect(mockActions.signIn).toHaveBeenCalledWith("google", {
            signal: expect.any(AbortSignal),
        });
        await rerender(signedIn("acct_a"));
        expect(texts(renderer)).toContain(
            "Continue to Conduit for desktop as d•••@example.com",
        );
        expect(texts(renderer).join(" ")).not.toContain("dana@example.com");
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(createDesktopSignInCode).toHaveBeenCalledWith("access-acct_a", {
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
            display_email: "dana@example.com",
        });
        expect(navigateToLoopback).toHaveBeenCalledTimes(1);
        expect(navigateToLoopback).toHaveBeenCalledWith(
            `http://127.0.0.1:49152/callback?code=${CODE}&state=${STATE}`,
        );
        expect(texts(renderer)).toContain("Returning to Conduit for desktop…");
    });

    it("never sends display_email when the browser identity has no email", async () => {
        const { renderer } = await renderPage(signedIn("acct_a"), {
            identity: null,
        });
        expect(texts(renderer)).toContain(
            translationEN.DESKTOP_SIGN_IN_CONFIRM_I18N.string,
        );
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(createDesktopSignInCode.mock.calls[0][1]).toEqual({
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
        });
    });

    it("Use a different account signs out in place, then shows sign-in with the link kept", async () => {
        const { renderer, rerender } = await renderPage(signedIn("acct_a"));
        await press(renderer, "desktop-sign-in-use-different-account");
        expect(mockActions.signOut).toHaveBeenCalledWith({ stayOnPage: true });
        await rerender({});
        expect(hasTestID(renderer, "signin-google")).toBe(true);
        await rerender(signedIn("acct_b"));
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(createDesktopSignInCode.mock.calls[0][0]).toBe("access-acct_b");
    });

    it.each([
        ["confirmation", signedIn("acct_a"), "desktop-sign-in-cancel"],
        ["sign-in", {}, "hosted-setup-close"],
    ])(
        "Cancel on the %s step redirects with error=access_denied",
        async (_label, state, testID) => {
            const { renderer } = await renderPage(state);
            await press(renderer, testID);
            expect(navigateToLoopback).toHaveBeenCalledWith(
                `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`,
            );
            expect(createDesktopSignInCode).not.toHaveBeenCalled();
        },
    );

    it("429 shows the rate-limit message with Try again, then succeeds", async () => {
        createDesktopSignInCode.mockRejectedValueOnce(
            new HostedDesktopSignInCodeRateLimitedError(30),
        );
        const { renderer } = await renderPage(signedIn("acct_a"));
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                translationEN.DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string,
                "Try again",
            ]),
        );
        expect(navigateToLoopback).not.toHaveBeenCalled();
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(navigateToLoopback).toHaveBeenCalledTimes(1);
    });

    it("5xx shows the generic error and never redirects", async () => {
        createDesktopSignInCode.mockRejectedValueOnce(
            new HostedApiClientRequestError("synthetic", 503),
        );
        const { renderer } = await renderPage(signedIn("acct_a"));
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(texts(renderer)).toContain(
            translationEN.DESKTOP_SIGN_IN_CODE_ERROR_I18N.string,
        );
        expect(navigateToLoopback).not.toHaveBeenCalled();
    });

    it("401 forces one refresh and retries exactly once", async () => {
        createDesktopSignInCode.mockRejectedValueOnce(
            new HostedApiClientRequestError("synthetic", 401),
        );
        mockActions.refreshSession.mockResolvedValueOnce({
            ...session("acct_a"),
            accessToken: "access-acct_a-refreshed",
        });
        const { renderer } = await renderPage(signedIn("acct_a"));
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(mockActions.refreshSession).toHaveBeenCalledTimes(1);
        expect(
            createDesktopSignInCode.mock.calls.map((call) => call[0]),
        ).toEqual(["access-acct_a", "access-acct_a-refreshed"]);
        expect(navigateToLoopback).toHaveBeenCalledTimes(1);
    });

    it("a second 401 after the retry is an error, not another retry", async () => {
        createDesktopSignInCode.mockRejectedValue(
            new HostedApiClientRequestError("synthetic", 401),
        );
        const { renderer } = await renderPage(signedIn("acct_a"));
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(createDesktopSignInCode).toHaveBeenCalledTimes(2);
        expect(navigateToLoopback).not.toHaveBeenCalled();
        expect(hasTestID(renderer, "desktop-sign-in-error")).toBe(true);
    });

    it("a code issued while the browser account changes is discarded", async () => {
        let resolveCode!: (value: {
            code: string;
            expiresInSeconds: number;
        }) => void;
        createDesktopSignInCode.mockImplementationOnce(
            () => new Promise((resolve) => (resolveCode = resolve)),
        );
        const { renderer, rerender } = await renderPage(signedIn("acct_a"));
        await press(renderer, "desktop-sign-in-continue");
        await rerender(signedIn("acct_b"));
        await act(async () => {
            resolveCode({ code: CODE, expiresInSeconds: 60 });
        });
        await flush();
        expect(navigateToLoopback).not.toHaveBeenCalled();
        expect(texts(renderer)).toContain(
            translationEN.DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string,
        );
        expect(texts(renderer).join(" ")).not.toContain(CODE);
    });

    it("a session that already belongs to another account is never used", async () => {
        mockActions.refreshSessionIfNeeded.mockResolvedValueOnce(
            session("acct_b"),
        );
        const { renderer } = await renderPage(signedIn("acct_a"));
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(createDesktopSignInCode).not.toHaveBeenCalled();
        expect(texts(renderer)).toContain(
            translationEN.DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string,
        );
    });

    it("Continue twice creates one code", async () => {
        const { renderer } = await renderPage(signedIn("acct_a"));
        const onPress = renderer.root.find(
            (node) =>
                node.props.testID === "desktop-sign-in-continue" &&
                typeof node.props.onPress === "function",
        ).props.onPress;
        await act(async () => {
            onPress();
            onPress();
        });
        await flush();
        expect(createDesktopSignInCode).toHaveBeenCalledTimes(1);
        expect(navigateToLoopback).toHaveBeenCalledTimes(1);
    });

    it("tells the person to return to Conduit when the page is still showing after 10 s", async () => {
        jest.useFakeTimers();
        try {
            const { renderer } = await renderPage(signedIn("acct_a"));
            await press(renderer, "desktop-sign-in-continue");
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(navigateToLoopback).toHaveBeenCalledTimes(1);
            expect(hasTestID(renderer, "desktop-sign-in-stalled")).toBe(false);
            await act(async () => {
                jest.advanceTimersByTime(DESKTOP_LOOPBACK_STALLED_AFTER_MS);
            });
            expect(texts(renderer)).toContain(
                translationEN.DESKTOP_SIGN_IN_STALLED_BODY_I18N.string,
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it("waits for the stored session before choosing sign-in or confirmation", async () => {
        mockInitialSessionResolved = false;
        const { renderer } = await renderPage();
        expect(hasTestID(renderer, "hosted-setup-busy")).toBe(true);
        expect(hasTestID(renderer, "signin-google")).toBe(false);
    });
});

describe("W6 /desktop-sign-in?mode=code", () => {
    const CODE_LINK = `${LINK}&mode=code`;

    it("shows the code (never redirects) until its 60 s expiry, then reissues for the same challenge", async () => {
        jest.useFakeTimers();
        try {
            const { renderer } = await renderPage(signedIn("acct_a"), {
                search: CODE_LINK,
            });
            await press(renderer, "desktop-sign-in-continue");
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(navigateToLoopback).not.toHaveBeenCalled();
            expect(texts(renderer)).toEqual(
                expect.arrayContaining([
                    "Paste this into Conduit for desktop",
                    CODE,
                    "Expires in 60 s",
                ]),
            );
            nowMs += 59_000;
            await act(async () => {
                jest.advanceTimersByTime(1_000);
            });
            expect(texts(renderer)).toContain("Expires in 1 s");
            nowMs += 1_000;
            await act(async () => {
                jest.advanceTimersByTime(1_000);
            });
            expect(texts(renderer)).toContain("This code has expired");
            expect(texts(renderer).join(" ")).not.toContain(CODE);
            createDesktopSignInCode.mockResolvedValueOnce({
                code: `${CODE}2`,
                expiresInSeconds: 60,
            });
            await press(renderer, "desktop-sign-in-new-code");
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(createDesktopSignInCode).toHaveBeenCalledTimes(2);
            expect(
                createDesktopSignInCode.mock.calls[1][1].code_challenge,
            ).toBe(CHALLENGE);
            expect(texts(renderer)).toContain(`${CODE}2`);
        } finally {
            jest.useRealTimers();
        }
    });

    it("copies the code to the clipboard", async () => {
        const Clipboard = jest.requireMock("expo-clipboard") as {
            setStringAsync: jest.Mock;
        };
        const { renderer } = await renderPage(signedIn("acct_a"), {
            search: CODE_LINK,
        });
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        await press(renderer, "desktop-sign-in-copy-code");
        await flush();
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith(CODE);
        expect(texts(renderer)).toContain("Code copied");
    });

    it("an account switch clears the shown code", async () => {
        const { renderer, rerender } = await renderPage(signedIn("acct_a"), {
            search: CODE_LINK,
        });
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        expect(texts(renderer)).toContain(CODE);
        await rerender(signedIn("acct_b"));
        expect(texts(renderer).join(" ")).not.toContain(CODE);
        expect(hasTestID(renderer, "desktop-sign-in-confirm")).toBe(true);
    });

    it("Cancel clears the code and reports access_denied", async () => {
        const { renderer } = await renderPage(signedIn("acct_a"), {
            search: CODE_LINK,
        });
        await press(renderer, "desktop-sign-in-continue");
        await flush();
        await press(renderer, "desktop-sign-in-cancel");
        expect(navigateToLoopback).toHaveBeenCalledWith(
            `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`,
        );
        expect(texts(renderer).join(" ")).not.toContain(CODE);
    });

    it("a failed reissue stays on the expired step with Try again semantics", async () => {
        jest.useFakeTimers();
        try {
            const { renderer } = await renderPage(signedIn("acct_a"), {
                search: CODE_LINK,
            });
            await press(renderer, "desktop-sign-in-continue");
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
            nowMs += 60_000;
            await act(async () => {
                jest.advanceTimersByTime(1_000);
            });
            createDesktopSignInCode.mockRejectedValueOnce(
                new HostedDesktopSignInCodeRateLimitedError(null),
            );
            await press(renderer, "desktop-sign-in-new-code");
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(hasTestID(renderer, "desktop-sign-in-code-expired")).toBe(
                true,
            );
            expect(texts(renderer)).toContain(
                translationEN.DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string,
            );
        } finally {
            jest.useRealTimers();
        }
    });
});
