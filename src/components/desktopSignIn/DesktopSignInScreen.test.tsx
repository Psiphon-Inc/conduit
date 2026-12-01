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
import { QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "fs";
import path from "path";
import React from "react";
import { Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";
import ts from "typescript";
import vm from "vm";

import { DesktopSignInHostedProviders } from "@/src/components/desktopSignIn/DesktopSignInHostedProviders";
import {
    DESKTOP_LOOPBACK_STALLED_AFTER_MS,
    DESKTOP_SWITCH_ACCOUNT_TIMEOUT_MS,
    DesktopSignInScreen,
} from "@/src/components/desktopSignIn/DesktopSignInScreen";
import { createHostedDesktopSignInCodeClient } from "@/src/hosted/apiClient";
import {
    type HostedAccountIdentity,
    HostedAccountIdentityProvider,
} from "@/src/hosted/auth/accountIdentity";
import { HOSTED_SIGN_IN_CANCELLED_MESSAGE } from "@/src/hosted/auth/messages";
import { HostedAuthServiceError } from "@/src/hosted/auth/types";
import {
    SYNTHETIC_HCB_BASE_URL,
    createDeferred,
    createHostedTestHarness,
} from "@/src/hosted/testing/hostedTestHarness";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

// The W1 page (and its W6 code mode) against the real hosted provider,
// session client and desktop sign-in code client, with a faithful fake HCB
// and auth SDK. Loopback navigation, the clipboard and the clock are
// injected. Only framework adapters (focus, insets) are stand-ins. Every
// value is synthetic; code values are compared, never printed.
//
// expo-router's useFocusEffect, faithfully: the effect runs while the page
// is focused, and its cleanup runs on blur and on unmount. `blurPage` and
// `focusPage` move focus without unmounting.
const mockFocusEffects = new Set<{
    readonly effect: () => void | (() => void);
    cleanup: (() => void) | null;
    focused: boolean;
}>();
jest.mock("expo-router", () => {
    const { useEffect } = jest.requireActual("react");
    return {
        useFocusEffect: (effect: () => void | (() => void)) => {
            useEffect(() => {
                const cleanup = effect();
                const entry = {
                    effect,
                    cleanup: typeof cleanup === "function" ? cleanup : null,
                    focused: true,
                };
                mockFocusEffects.add(entry);
                return () => {
                    mockFocusEffects.delete(entry);
                    if (entry.focused) entry.cleanup?.();
                };
            }, [effect]);
        },
    };
});
jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    SafeAreaInsetsContext: jest.requireActual("react").createContext(null),
}));
jest.setTimeout(30_000);

const ACCOUNT_A = "acct_synthetic_desktop_a";
const ACCOUNT_B = "acct_synthetic_browser_b";
const CHALLENGE = "SyntheticChallenge_0123456789-abcdefghijklm";
const STATE = "synthetic-state-0123456789";
const LINK = `?code_challenge=${CHALLENGE}&code_challenge_method=S256&state=${STATE}&port=49152&next=done&client_version=2.7.0`;
const CODE_LINK = `${LINK}&mode=code`;
const IDENTITY: HostedAccountIdentity = {
    email: "dana@example.com",
    linkedProviders: ["google"],
};
const CODES_ROUTE = "POST /v1/account/desktop-sign-in-codes";
const SAVED_SIGN_IN_KEPT = en.HOSTED_SIGN_OUT_SAVED_SIGN_IN_KEPT_I18N.string;

let harness: ReturnType<typeof createHostedTestHarness>;
let renderer: ReactTestRenderer | null = null;
let navigations: string[] = [];
let copied: string[] = [];
let copyImpl: (text: string) => Promise<unknown>;
let nowMs = 1_000_000;
const consoleCalls: unknown[][] = [];
const platform = Platform.OS;

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_synthetic";
    harness = createHostedTestHarness();
    navigations = [];
    copied = [];
    copyImpl = async (text) => {
        copied.push(text);
    };
    nowMs = 1_000_000;
    consoleCalls.length = 0;
    for (const method of ["log", "info", "warn", "error"] as const) {
        jest.spyOn(console, method).mockImplementation((...args) => {
            consoleCalls.push(args);
        });
    }
});
afterEach(async () => {
    // Privacy: no code, state or challenge in any log or client event.
    const logged = JSON.stringify(consoleCalls, (_key, value: unknown) =>
        value instanceof Error ? `${value.name}:${value.message}` : value,
    );
    const secrets = [
        STATE,
        CHALLENGE,
        ...harness.hcb.desktopCodes.map((entry) => entry.code),
    ];
    const leaked = secrets.some((secret) => logged.includes(secret));
    jest.restoreAllMocks();
    await act(async () => renderer?.unmount());
    renderer = null;
    await harness.restore();
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
    Object.defineProperty(Platform, "OS", {
        value: platform,
        configurable: true,
    });
    expect(leaked).toBe(false);
});

async function blurPage() {
    await act(async () => {
        for (const entry of mockFocusEffects) {
            if (!entry.focused) continue;
            entry.focused = false;
            entry.cleanup?.();
            entry.cleanup = null;
        }
    });
}
async function focusPage() {
    await act(async () => {
        for (const entry of mockFocusEffects) {
            if (entry.focused) continue;
            entry.focused = true;
            const cleanup = entry.effect();
            entry.cleanup = typeof cleanup === "function" ? cleanup : null;
        }
    });
}

async function settle(ms = 30) {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
    });
}
async function until(check: () => boolean) {
    for (let attempt = 0; attempt < 150; attempt += 1) {
        if (check()) return;
        await settle();
    }
    throw new Error("Desktop sign-in test condition never held");
}
const has = (testID: string) =>
    (renderer?.root.findAll((node) => node.props.testID === testID).length ??
        0) > 0;
const texts = () =>
    renderer?.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join("")) ?? [];
const shows = (text: string) => texts().includes(text);
function control(testID: string) {
    return renderer!.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
    )[0];
}
async function press(testID: string) {
    await act(async () => {
        control(testID).props.onPress();
    });
}
const codeRequests = () => harness.hcb.requestsFor(CODES_ROUTE);
const issuedCodes = () => harness.hcb.desktopCodes.map((entry) => entry.code);
const isLoopback = (url: string, code: string) =>
    url === `http://127.0.0.1:49152/callback?code=${code}&state=${STATE}`;

function page(search: string, identity: HostedAccountIdentity | null) {
    const { Providers } = harness;
    return (
        <HostedAccountIdentityProvider value={identity}>
            <DesktopSignInScreen
                search={search}
                HostedProviders={Providers}
                codeClient={createHostedDesktopSignInCodeClient({
                    baseUrl: SYNTHETIC_HCB_BASE_URL,
                    fetchImpl: harness.hcb.fetch,
                })}
                navigateToLoopback={(url) => navigations.push(url)}
                copyToClipboard={(text) => copyImpl(text)}
                now={() => nowMs}
            />
        </HostedAccountIdentityProvider>
    );
}

async function mount(
    search = LINK,
    {
        signedIn = ACCOUNT_A as string | null,
        identity = IDENTITY as HostedAccountIdentity | null,
        accessExpiresInMs = 3_600_000,
    } = {},
) {
    if (signedIn) await harness.seedSignedIn(signedIn, { accessExpiresInMs });
    await act(async () => {
        renderer = create(page(search, identity));
    });
    if (signedIn) {
        await until(
            () => harness.hosted().state.session?.accountId === signedIn,
        );
    }
}

async function signInAs(accountId: string) {
    harness.auth.nextAccountId = accountId;
    await act(async () => {
        await harness.hosted().signIn("google");
    });
    await until(() => harness.hosted().state.session?.accountId === accountId);
}

describe("W1 link validation happens before any provider", () => {
    it.each([
        ["missing port", LINK.replace("&port=49152", "")],
        [
            "missing port with mode=code",
            `${LINK.replace("&port=49152", "")}&mode=code`,
        ],
        ["a repeated state", `${LINK}&state=${STATE}`],
        ["a short challenge", LINK.replace(CHALLENGE, CHALLENGE.slice(1))],
        ["a bad port", LINK.replace("port=49152", "port=1")],
    ])("%s: static page, no providers mounted", async (_label, search) => {
        let providerMounts = 0;
        function RecordingProviders(props: React.PropsWithChildren) {
            providerMounts += 1;
            return <>{props.children}</>;
        }
        await act(async () => {
            renderer = create(
                <DesktopSignInScreen
                    search={search}
                    HostedProviders={RecordingProviders}
                />,
            );
        });
        expect(texts()).toEqual(
            expect.arrayContaining([
                "This sign-in link isn't valid",
                "Return to Conduit and try again.",
            ]),
        );
        expect(providerMounts).toBe(0);
        expect(has("signin-google")).toBe(false);
    });

    it("with a restored session and the real providers: invalid makes no HCB request, valid does", async () => {
        // Real providers with no auth SDK key: the stub auth service.
        delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
        await harness.seedSignedIn(ACCOUNT_A);
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={harness.queryClient}>
                    <DesktopSignInScreen
                        search={`${LINK}&port=80`}
                        HostedProviders={DesktopSignInHostedProviders}
                    />
                </QueryClientProvider>,
            );
        });
        await settle(300);
        expect(has("desktop-sign-in-invalid")).toBe(true);
        expect(harness.hcb.requests).toEqual([]);
        await act(async () => renderer?.unmount());
        await act(async () => {
            // The app root provides React Query; nothing else is mounted.
            renderer = create(
                <QueryClientProvider client={harness.queryClient}>
                    <DesktopSignInScreen
                        search={LINK}
                        HostedProviders={DesktopSignInHostedProviders}
                        navigateToLoopback={(url) => navigations.push(url)}
                    />
                </QueryClientProvider>,
            );
        });
        await until(() => has("desktop-sign-in-continue"));
        // The valid page restores the session it needs (and nothing from
        // the store: no RevenueCat keys are configured here).
        expect(
            harness.hcb.requests.some(
                (request) => request.path === "/v1/conduits",
            ),
        ).toBe(true);
        expect(harness.revenueCat.appUserId).toBeNull();
    });
});

describe("W1 sign-in, confirmation and hand-off", () => {
    it("restored session → masked confirm (never continues by itself) → Continue → code for that account → loopback", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        expect(
            shows("Continue to Conduit for desktop as d•••@example.com"),
        ).toBe(true);
        expect(texts().join(" ").includes("dana@example.com")).toBe(false);
        await settle(200);
        expect(codeRequests()).toEqual([]);
        await press("desktop-sign-in-continue");
        await until(() => navigations.length > 0);
        expect(
            harness.hcb.desktopCodes.map((entry) => entry.accountId),
        ).toEqual([ACCOUNT_A]);
        expect(codeRequests()[0].body).toEqual({
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
            display_email: "dana@example.com",
        });
        expect(isLoopback(navigations[0], issuedCodes()[0])).toBe(true);
        expect(shows("Returning to Conduit for desktop…")).toBe(true);
    });

    it("signed out → sign-in on this page → no second confirmation → one code for that account → loopback", async () => {
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        expect(shows("Sign in to Conduit on this computer")).toBe(true);
        harness.auth.nextAccountId = ACCOUNT_A;
        await press("signin-google");
        await until(() => navigations.length > 0);
        expect(
            harness.hcb.desktopCodes.map((entry) => entry.accountId),
        ).toEqual([ACCOUNT_A]);
        expect(codeRequests()[0].body).toEqual({
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
            display_email: "dana@example.com",
        });
        expect(isLoopback(navigations[0], issuedCodes()[0])).toBe(true);
        expect(shows("Returning to Conduit for desktop…")).toBe(true);
        await settle(200);
        expect(codeRequests()).toHaveLength(1);
        expect(navigations).toHaveLength(1);
    });

    it("omits display_email when the browser identity has no email", async () => {
        await mount(LINK, { identity: null });
        await until(() => has("desktop-sign-in-continue"));
        expect(shows(en.DESKTOP_SIGN_IN_CONFIRM_I18N.string)).toBe(true);
        await press("desktop-sign-in-continue");
        await until(() => codeRequests().length > 0);
        expect(codeRequests()[0].body).toEqual({
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
        });
    });

    it("Use a different account signs out in place; the next account, signed in here, gets the code without asking again", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-use-different-account");
        await until(() => has("signin-google"));
        expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
        harness.auth.nextAccountId = ACCOUNT_B;
        await press("signin-google");
        await until(() => navigations.length > 0);
        expect(
            harness.hcb.desktopCodes.map((entry) => entry.accountId),
        ).toEqual([ACCOUNT_B]);
        expect(codeRequests()).toHaveLength(1);
    });

    it.each([
        ["confirmation", ACCOUNT_A, "desktop-sign-in-cancel"],
        ["sign-in", null, "hosted-setup-close"],
    ])(
        "Cancel on the %s step reports access_denied and mints nothing",
        async (_label, signedIn, testID) => {
            await mount(LINK, { signedIn });
            await until(() => has(testID));
            await press(testID);
            expect(navigations).toEqual([
                `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`,
            ]);
            expect(codeRequests()).toEqual([]);
        },
    );

    it("429 shows the rate-limit message with Try again, then succeeds", async () => {
        let limited = true;
        harness.hcb.respond(CODES_ROUTE, () => {
            if (!limited) return null;
            limited = false;
            return {
                status: 429,
                body: {
                    error: { code: "rate_limited", message: "Too many" },
                    retry_after_seconds: 6,
                },
            };
        });
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => shows(en.DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string));
        expect(shows("Try again")).toBe(true);
        expect(navigations).toEqual([]);
        await press("desktop-sign-in-continue");
        await until(() => navigations.length > 0);
    });

    it("5xx shows the generic error and never redirects", async () => {
        harness.hcb.respond(CODES_ROUTE, () => ({
            status: 503,
            body: { error: { code: "unavailable", message: "down" } },
        }));
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => shows(en.DESKTOP_SIGN_IN_CODE_ERROR_I18N.string));
        expect(navigations).toEqual([]);
    });

    it("401 forces one refresh and retries exactly once for the same account", async () => {
        let unauthorizedOnce = true;
        harness.hcb.respond(CODES_ROUTE, () => {
            if (!unauthorizedOnce) return null;
            unauthorizedOnce = false;
            return {
                status: 401,
                body: { error: { code: "auth.unauthorized", message: "no" } },
            };
        });
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => navigations.length > 0);
        expect(harness.hcb.requestsFor("POST /auth/refresh")).toHaveLength(1);
        expect(codeRequests().map((request) => request.accountId)).toEqual([
            ACCOUNT_A,
            ACCOUNT_A,
        ]);
    });

    it("a second 401 is an error, not another retry", async () => {
        harness.hcb.respond(CODES_ROUTE, () => ({
            status: 401,
            body: { error: { code: "auth.unauthorized", message: "no" } },
        }));
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-error"));
        expect(codeRequests()).toHaveLength(2);
        expect(navigations).toEqual([]);
    });

    it("Continue twice creates one code", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        const onPress = control("desktop-sign-in-continue").props.onPress;
        await act(async () => {
            onPress();
            onPress();
        });
        await until(() => navigations.length > 0);
        expect(codeRequests()).toHaveLength(1);
    });

    it("a code issued while the browser account changes is dropped and the change is said", async () => {
        const held = harness.hcb.hold(CODES_ROUTE);
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => codeRequests().length > 0);
        await signInAs(ACCOUNT_B);
        await act(async () => held.resolve());
        await settle(200);
        expect(navigations).toEqual([]);
        expect(shows(en.DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string)).toBe(
            true,
        );
    });

    it("tells the person to return to Conduit when the page is still showing after 10 s", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        jest.useFakeTimers({
            doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
        });
        try {
            await press("desktop-sign-in-continue");
            for (let step = 0; step < 50 && navigations.length === 0; step++) {
                await act(async () => {
                    await jest.advanceTimersByTimeAsync(20);
                });
            }
            expect(navigations).toHaveLength(1);
            expect(has("desktop-sign-in-stalled")).toBe(false);
            await act(async () => {
                await jest.advanceTimersByTimeAsync(
                    DESKTOP_LOOPBACK_STALLED_AFTER_MS,
                );
            });
            expect(shows(en.DESKTOP_SIGN_IN_STALLED_BODY_I18N.string)).toBe(
                true,
            );
        } finally {
            jest.useRealTimers();
        }
    });
});

describe("W1 mint guard: the S1 request is only sent for the current attempt", () => {
    async function startWithHeldRefresh(): Promise<
        ReturnType<typeof createDeferred<void>>
    > {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await settle(100);
        // The access token is now nearly expired: Continue first refreshes.
        const sessionKey = ["hostedStation", SYNTHETIC_HCB_BASE_URL, "session"];
        const session = harness.hosted().state.session!;
        harness.queryClient.setQueryData(sessionKey, {
            ...session,
            accessTokenExpiresAtMs: Date.now() + 5_000,
        });
        const refresh = harness.hcb.hold("POST /auth/refresh");
        await press("desktop-sign-in-continue");
        await until(
            () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
        );
        return refresh;
    }

    it.each([
        [
            "an account switch",
            async () => {
                harness.auth.nextAccountId = ACCOUNT_B;
                await act(async () => {
                    await harness.hosted().signIn("google");
                });
            },
        ],
        ["Cancel", async () => press("desktop-sign-in-cancel")],
        [
            "leaving the page",
            async () => {
                await act(async () => renderer?.unmount());
                renderer = null;
            },
        ],
        [
            "a changed link",
            async () => {
                await act(async () => {
                    renderer!.update(
                        page(LINK.replace(STATE, `${STATE}x`), IDENTITY),
                    );
                });
            },
        ],
    ])(
        "%s during the initial session refresh: no code is minted",
        async (_label, interrupt) => {
            const refresh = await startWithHeldRefresh();
            await interrupt();
            await act(async () => refresh.resolve());
            await settle(300);
            expect(codeRequests()).toEqual([]);
            expect(navigations.filter((url) => url.includes("code="))).toEqual(
                [],
            );
        },
    );

    it.each([
        [
            "an account switch",
            async () => {
                harness.auth.nextAccountId = ACCOUNT_B;
                await act(async () => {
                    await harness.hosted().signIn("google");
                });
            },
        ],
        ["Cancel", async () => press("desktop-sign-in-cancel")],
        [
            "leaving the page",
            async () => {
                await act(async () => renderer?.unmount());
                renderer = null;
            },
        ],
        [
            "a changed link",
            async () => {
                await act(async () => {
                    renderer!.update(
                        page(LINK.replace(STATE, `${STATE}x`), IDENTITY),
                    );
                });
            },
        ],
    ])(
        "%s during the 401 refresh: the retry is never sent",
        async (_label, interrupt) => {
            harness.hcb.respond(CODES_ROUTE, () => ({
                status: 401,
                body: { error: { code: "auth.unauthorized", message: "no" } },
            }));
            await mount();
            await until(() => has("desktop-sign-in-continue"));
            const refresh = harness.hcb.hold("POST /auth/refresh");
            await press("desktop-sign-in-continue");
            await until(
                () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
            );
            expect(codeRequests()).toHaveLength(1);
            await interrupt();
            await act(async () => refresh.resolve());
            await settle(300);
            expect(codeRequests()).toHaveLength(1);
        },
    );

    it("a same-account token rotation still mints one code", async () => {
        const refresh = await startWithHeldRefresh();
        await act(async () => refresh.resolve());
        await until(() => navigations.length > 0);
        expect(codeRequests().map((request) => request.accountId)).toEqual([
            ACCOUNT_A,
        ]);
    });
});

// Only a sign-in the person completed on this page, through the auth
// provider's own flow, continues by itself, exactly once. A restored,
// reused or elsewhere-made session, or one that stopped belonging to this
// page, keeps the explicit confirmation.
describe("W1 a sign-in completed on this page continues without asking again", () => {
    const CONDUITS_ROUTE = "GET /v1/conduits";
    const ACCESS_DENIED = `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`;

    async function signInOnPage(accountId: string) {
        harness.auth.nextAccountId = accountId;
        await press("signin-google");
    }
    const continueEnabled = () =>
        has("desktop-sign-in-continue") &&
        !control("desktop-sign-in-continue").props.disabled;

    it("mode=code: shows the code, never redirects, never asks to Continue", async () => {
        await mount(CODE_LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => has("desktop-sign-in-code"));
        expect(navigations).toEqual([]);
        expect(shows(issuedCodes()[0])).toBe(true);
        expect(has("desktop-sign-in-continue")).toBe(false);
        await settle(200);
        expect(codeRequests()).toHaveLength(1);
    });

    it("reads Creating code with every action disabled while it runs; pressing Continue twice still creates one code", async () => {
        const held = harness.hcb.hold(CODES_ROUTE);
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(
            () => codeRequests().length === 1 && has("desktop-sign-in-issuing"),
        );
        expect(continueEnabled()).toBe(false);
        expect(control("desktop-sign-in-cancel").props.disabled).toBe(true);
        const onPress = control("desktop-sign-in-continue").props.onPress;
        await act(async () => {
            onPress();
            onPress();
        });
        await act(async () => held.resolve());
        await until(() => navigations.length > 0);
        await settle(200);
        expect(codeRequests()).toHaveLength(1);
        expect(navigations).toHaveLength(1);
    });

    it("a session the auth provider reused (not signed in here) asks to Continue", async () => {
        harness.auth.nextSignInProvenance = "reused_session";
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => has("desktop-sign-in-continue"));
        await settle(200);
        expect(codeRequests()).toEqual([]);
        expect(continueEnabled()).toBe(true);
        await press("desktop-sign-in-continue");
        await until(() => navigations.length > 0);
        expect(harness.hcb.desktopCodes.map((c) => c.accountId)).toEqual([
            ACCOUNT_A,
        ]);
    });

    it("Use a different account whose SDK sign-out fails, then the SDK hands the same session back: asks to Continue", async () => {
        harness.auth.signOut = async () => {
            throw new Error("Synthetic SDK sign-out failure");
        };
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        await press("desktop-sign-in-use-different-account");
        await until(() => has("signin-google"));
        harness.auth.nextSignInProvenance = "reused_session";
        await signInOnPage(ACCOUNT_A);
        await until(() => has("desktop-sign-in-continue"));
        await settle(200);
        expect(
            shows("Continue to Conduit for desktop as d•••@example.com"),
        ).toBe(true);
        expect(codeRequests()).toEqual([]);
        expect(navigations).toEqual([]);
    });

    it("a sign-in made elsewhere (another screen or tab) asks to Continue", async () => {
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInAs(ACCOUNT_B);
        await until(() => has("desktop-sign-in-continue"));
        await settle(200);
        expect(codeRequests()).toEqual([]);
        expect(continueEnabled()).toBe(true);
    });

    it("a closed sign-in popup stays on sign-in and mints nothing; the next sign-in continues", async () => {
        const realSignIn = harness.auth.signIn.bind(harness.auth);
        let popupClosed = true;
        harness.auth.signIn = async () => {
            if (!popupClosed) return realSignIn();
            popupClosed = false;
            throw new HostedAuthServiceError({
                code: "cancelled",
                message: "Synthetic popup closed",
                userMessage: HOSTED_SIGN_IN_CANCELLED_MESSAGE,
            });
        };
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => has("hosted-setup-notice"));
        await settle(200);
        expect(has("signin-google")).toBe(true);
        expect(codeRequests()).toEqual([]);
        await signInOnPage(ACCOUNT_A);
        await until(() => navigations.length > 0);
        expect(codeRequests()).toHaveLength(1);
    });

    it("Cancel while the popup is open: access_denied, no session, nothing minted", async () => {
        const popup = createDeferred<void>();
        let popupOpen = false;
        const realSignIn = harness.auth.signIn.bind(harness.auth);
        harness.auth.signIn = async () => {
            popupOpen = true;
            await popup.promise;
            return realSignIn();
        };
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => popupOpen && has("hosted-setup-close"));
        await press("hosted-setup-close");
        await act(async () => popup.resolve());
        await settle(300);
        expect(navigations).toEqual([ACCESS_DENIED]);
        expect(harness.hosted().state.session).toBeNull();
        expect(codeRequests()).toEqual([]);
    });

    it("Cancel while the new session's setup loads: access_denied, nothing minted", async () => {
        const setup = harness.hcb.hold(CONDUITS_ROUTE);
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => harness.hcb.requestsFor(CONDUITS_ROUTE).length > 0);
        // Signed in, its setup still loading: busy, never Continue.
        expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_A);
        expect(has("desktop-sign-in-continue")).toBe(false);
        await press("hosted-setup-close");
        await act(async () => setup.resolve());
        await settle(300);
        expect(navigations).toEqual([ACCESS_DENIED]);
        expect(codeRequests()).toEqual([]);
    });

    it("leaving during the setup, then reloading: the signed-in account asks to Continue", async () => {
        const setup = harness.hcb.hold(CONDUITS_ROUTE);
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => harness.hcb.requestsFor(CONDUITS_ROUTE).length > 0);
        await act(async () => renderer?.unmount());
        renderer = null;
        await act(async () => setup.resolve());
        await settle(200);
        expect(codeRequests()).toEqual([]);
        await act(async () => {
            renderer = create(page(LINK, IDENTITY));
        });
        await until(() => has("desktop-sign-in-continue"));
        await settle(200);
        expect(codeRequests()).toEqual([]);
        expect(continueEnabled()).toBe(true);
    });

    it("a remount after a fresh sign-in's code never continues again", async () => {
        await mount(CODE_LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => has("desktop-sign-in-code"));
        await act(async () => renderer?.unmount());
        await act(async () => {
            renderer = create(page(CODE_LINK, IDENTITY));
        });
        await until(() => has("desktop-sign-in-continue"));
        await settle(200);
        expect(codeRequests()).toHaveLength(1);
    });

    it("another session replaces this page's sign-in before its setup completes: asks to Continue for it", async () => {
        const setup = harness.hcb.hold(CONDUITS_ROUTE);
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        await until(() => harness.hcb.requestsFor(CONDUITS_ROUTE).length > 0);
        await signInAs(ACCOUNT_B);
        await act(async () => setup.resolve());
        await until(() => has("desktop-sign-in-continue"));
        await settle(200);
        expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_B);
        expect(codeRequests()).toEqual([]);
        expect(continueEnabled()).toBe(true);
    });

    it("a setup failing after the session was saved asks to Continue; Continue then mints one code", async () => {
        harness.hcb.respond(CONDUITS_ROUTE, () => ({
            status: 503,
            body: { error: { code: "unavailable", message: "down" } },
        }));
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        await signInOnPage(ACCOUNT_A);
        // The conduits query's own retries (with backoff) run first.
        for (let tick = 0; tick < 500 && !continueEnabled(); tick += 1) {
            await settle();
        }
        expect(continueEnabled()).toBe(true);
        await settle(200);
        expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_A);
        expect(codeRequests()).toEqual([]);
        harness.hcb.respond(CONDUITS_ROUTE, () => null);
        await press("desktop-sign-in-continue");
        await until(() => navigations.length > 0);
        expect(codeRequests()).toHaveLength(1);
    });

    it.each([
        [
            429,
            {
                error: { code: "rate_limited", message: "Too many" },
                retry_after_seconds: 6,
            },
            en.DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string,
        ],
        [
            503,
            { error: { code: "unavailable", message: "down" } },
            en.DESKTOP_SIGN_IN_CODE_ERROR_I18N.string,
        ],
    ])(
        "its code failing (%s) shows Try again and is never retried by itself; Try again sends exactly one more",
        async (status, body, message) => {
            let failing = true;
            harness.hcb.respond(CODES_ROUTE, () => {
                if (!failing) return null;
                failing = false;
                return { status, body };
            });
            await mount(LINK, { signedIn: null });
            await until(() => has("signin-google"));
            await signInOnPage(ACCOUNT_A);
            await until(() => shows(message));
            await settle(300);
            expect(codeRequests()).toHaveLength(1);
            expect(shows("Try again")).toBe(true);
            expect(navigations).toEqual([]);
            await press("desktop-sign-in-continue");
            await until(() => navigations.length > 0);
            expect(codeRequests()).toHaveLength(2);
        },
    );

    /** Submits the E2E email-code form (`EXPO_PUBLIC_E2E`) as `accountId`. */
    async function submitE2EEmailCode(accountId: string) {
        harness.auth.nextAccountId = accountId;
        const typeInto = (testID: string, text: string) =>
            renderer!.root
                .findAll(
                    (node) =>
                        node.props.testID === testID &&
                        typeof node.props.onChangeText === "function",
                )[0]
                .props.onChangeText(text);
        await act(async () => {
            typeInto("e2e-email-input", "synthetic-e2e@example.com");
            typeInto("e2e-code-input", "424242");
        });
        await press("e2e-signin-submit");
    }

    it("the E2E email-code sign-in on this page continues the same way", async () => {
        process.env.EXPO_PUBLIC_E2E = "true";
        try {
            await mount(LINK, { signedIn: null });
            await until(() => has("e2e-email-input"));
            await submitE2EEmailCode(ACCOUNT_A);
            await until(() => navigations.length > 0);
            await settle(200);
            expect(
                harness.hcb.desktopCodes.map((entry) => entry.accountId),
            ).toEqual([ACCOUNT_A]);
            expect(codeRequests()).toHaveLength(1);
        } finally {
            delete process.env.EXPO_PUBLIC_E2E;
        }
    });

    it("the page losing focus while its E2E email code is verified: signed in, but asks to Continue; after focus returns a new sign-in continues", async () => {
        process.env.EXPO_PUBLIC_E2E = "true";
        const verification = createDeferred<void>();
        let verifying = false;
        const realComplete = harness.auth.completeEmailCodeSignIn.bind(
            harness.auth,
        );
        harness.auth.completeEmailCodeSignIn = async () => {
            verifying = true;
            await verification.promise;
            return realComplete();
        };
        try {
            await mount(LINK, { signedIn: null });
            await until(() => has("e2e-email-input"));
            await submitE2EEmailCode(ACCOUNT_A);
            await until(() => verifying && has("hosted-setup-busy"));
            // Still mounted (busy verifying): only the focus cleanup runs.
            await blurPage();
            expect(has("hosted-setup-busy")).toBe(true);
            await act(async () => verification.resolve());
            await until(continueEnabled);
            await settle(200);
            expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_A);
            expect(codeRequests()).toEqual([]);
            expect(navigations).toEqual([]);
            await focusPage();
            await press("desktop-sign-in-use-different-account");
            await until(() => has("e2e-email-input"));
            await submitE2EEmailCode(ACCOUNT_B);
            await until(() => navigations.length > 0);
            await settle(200);
            expect(
                harness.hcb.desktopCodes.map((entry) => entry.accountId),
            ).toEqual([ACCOUNT_B]);
            expect(codeRequests()).toHaveLength(1);
        } finally {
            delete process.env.EXPO_PUBLIC_E2E;
        }
    });
});

describe("W6 /desktop-sign-in?mode=code", () => {
    it("shows the code (never redirects) until its 60 s deadline, then reissues for the same challenge", async () => {
        await mount(CODE_LINK);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-code"));
        expect(navigations).toEqual([]);
        expect(shows(issuedCodes()[0])).toBe(true);
        expect(shows("Expires in 60 s")).toBe(true);
        nowMs += 60_000;
        await until(() => has("desktop-sign-in-code-expired"));
        expect(shows(issuedCodes()[0])).toBe(false);
        await press("desktop-sign-in-new-code");
        await until(() => has("desktop-sign-in-code"));
        expect(codeRequests()).toHaveLength(2);
        expect(
            codeRequests().map(
                (request) =>
                    (request.body as { code_challenge: string }).code_challenge,
            ),
        ).toEqual([CHALLENGE, CHALLENGE]);
        expect(shows(issuedCodes()[1])).toBe(true);
    });

    it("copies the code", async () => {
        await mount(CODE_LINK);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-code"));
        await press("desktop-sign-in-copy-code");
        await until(() => shows("Code copied"));
        expect(copied.length === 1 && copied[0] === issuedCodes()[0]).toBe(
            true,
        );
    });

    it("a rejected copy says so without the code", async () => {
        copyImpl = async () => {
            throw new Error("Synthetic clipboard denied");
        };
        await mount(CODE_LINK);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-code"));
        await press("desktop-sign-in-copy-code");
        await until(() =>
            shows(en.DESKTOP_SIGN_IN_CODE_COPY_FAILED_I18N.string),
        );
        expect(shows("Code copied")).toBe(false);
    });

    it("a copy finishing after an account switch shows no copied notice", async () => {
        const copy = createDeferred<void>();
        copyImpl = async () => copy.promise;
        await mount(CODE_LINK);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-code"));
        await press("desktop-sign-in-copy-code");
        await signInAs(ACCOUNT_B);
        await act(async () => copy.resolve());
        await settle(100);
        expect(shows("Code copied")).toBe(false);
        expect(has("desktop-sign-in-code")).toBe(false);
    });

    it("an account switch clears the shown code", async () => {
        await mount(CODE_LINK);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-code"));
        await signInAs(ACCOUNT_B);
        expect(shows(issuedCodes()[0])).toBe(false);
        expect(has("desktop-sign-in-confirm")).toBe(true);
    });

    it("Cancel clears the code and reports access_denied", async () => {
        await mount(CODE_LINK);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-code"));
        await press("desktop-sign-in-cancel");
        expect(navigations).toEqual([
            `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`,
        ]);
        expect(shows(issuedCodes()[0])).toBe(false);
    });

    it("a failed reissue stays on the expired step", async () => {
        await mount(CODE_LINK);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => has("desktop-sign-in-code"));
        nowMs += 60_000;
        await until(() => has("desktop-sign-in-code-expired"));
        harness.hcb.respond(CODES_ROUTE, () => ({
            status: 429,
            body: { error: { code: "rate_limited", message: "Too many" } },
        }));
        await press("desktop-sign-in-new-code");
        await until(() => shows(en.DESKTOP_SIGN_IN_RATE_LIMITED_I18N.string));
        expect(has("desktop-sign-in-code-expired")).toBe(true);
    });
});

/** Replaces the session with one whose access token needs a refresh (same logical session). */
async function needsRefresh(
    overrides: { refreshTokenExpiresAtMs?: number } = {},
) {
    await act(async () => {
        harness.queryClient.setQueryData(
            ["hostedStation", SYNTHETIC_HCB_BASE_URL, "session"],
            {
                ...harness.hosted().state.session!,
                accessTokenExpiresAtMs: Date.now() + 5_000,
                ...overrides,
            },
        );
    });
}

describe("corrective review repros (W1)", () => {
    it("review: refresh 503 must return to actionable retry, not stay issuing", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await settle(100);
        await needsRefresh();
        harness.hcb.respond("POST /auth/refresh", () => ({
            status: 503,
            body: {
                error: {
                    code: "unavailable",
                    message: "Synthetic refresh unavailable",
                },
            },
        }));
        await press("desktop-sign-in-continue");
        await settle(200);
        expect(codeRequests()).toEqual([]);
        expect(has("desktop-sign-in-error")).toBe(true);
        expect(control("desktop-sign-in-continue").props.disabled).toBe(false);
    });

    it("review: an unavailable sign-out SDK must retain a cancellation escape", async () => {
        const signOut = createDeferred<void>();
        harness.auth.signOut = async () => signOut.promise;
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        await press("desktop-sign-in-use-different-account");
        jest.useFakeTimers({
            doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
        });
        try {
            await act(async () => {
                await jest.advanceTimersByTimeAsync(30_000);
            });
            expect(
                has("hosted-setup-close") || has("desktop-sign-in-cancel"),
            ).toBe(true);
        } finally {
            jest.useRealTimers();
            await act(async () => signOut.resolve());
        }
    });
});

describe("session lookup failures stay actionable", () => {
    const unavailable = en.DESKTOP_SIGN_IN_SESSION_UNAVAILABLE_I18N.string;
    const signInAgain = en.DESKTOP_SIGN_IN_SIGN_IN_AGAIN_I18N.string;

    it.each([
        [
            "HCB 503",
            () =>
                harness.hcb.respond("POST /auth/refresh", (request) =>
                    harness.hcb
                        .requestsFor("POST /auth/refresh")
                        .indexOf(request) === 0
                        ? {
                              status: 503,
                              body: { error: { code: "x", message: "x" } },
                          }
                        : null,
                ),
        ],
        ["offline", () => harness.hcb.failNetworkNext("POST /auth/refresh")],
    ])(
        "a refresh failing (%s) mints nothing, says try again, and Try again works",
        async (_label, fail) => {
            await mount();
            await until(() => has("desktop-sign-in-continue"));
            await needsRefresh();
            fail();
            await press("desktop-sign-in-continue");
            await until(() => shows(unavailable));
            expect(codeRequests()).toEqual([]);
            expect(control("desktop-sign-in-continue").props.disabled).toBe(
                false,
            );
            await press("desktop-sign-in-continue");
            await until(() => navigations.length === 1);
            expect(harness.hcb.desktopCodes.map((c) => c.accountId)).toEqual([
                ACCOUNT_A,
            ]);
        },
    );

    it("a refused refresh (401) ends the session: sign in again, nothing minted, then it works", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await needsRefresh();
        harness.hcb.respond("POST /auth/refresh", () => ({
            status: 401,
            body: { error: { code: "auth.unauthorized", message: "no" } },
        }));
        await press("desktop-sign-in-continue");
        await until(() => shows(signInAgain));
        expect(codeRequests()).toEqual([]);
        expect(harness.hosted().state.session).toBeNull();
        harness.hcb.respond("POST /auth/refresh", () => null);
        await signInAs(ACCOUNT_A);
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => navigations.length === 1);
        expect(harness.hcb.desktopCodes.map((c) => c.accountId)).toEqual([
            ACCOUNT_A,
        ]);
    });

    it("an expired refresh token asks to sign in again and mints nothing", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await needsRefresh({ refreshTokenExpiresAtMs: Date.now() - 1 });
        await press("desktop-sign-in-continue");
        await until(() => shows(signInAgain));
        expect(codeRequests()).toEqual([]);
        expect(harness.hcb.requestsFor("POST /auth/refresh")).toEqual([]);
    });

    it("Cancel while the refresh is held: access_denied, and the late refresh mints nothing", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await needsRefresh();
        const refreshing = harness.hcb.hold("POST /auth/refresh");
        await press("desktop-sign-in-continue");
        await until(
            () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
        );
        await press("desktop-sign-in-cancel");
        expect(navigations).toEqual([
            `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`,
        ]);
        await act(async () => refreshing.resolve());
        await settle(200);
        expect(codeRequests()).toEqual([]);
        expect(navigations).toHaveLength(1);
    });

    it("the S1 401 retry's refresh failing (503) mints nothing and stays retryable", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        harness.hcb.respond(CODES_ROUTE, () => ({
            status: 401,
            body: { error: { code: "auth.unauthorized", message: "no" } },
        }));
        harness.hcb.respond("POST /auth/refresh", () => ({
            status: 503,
            body: { error: { code: "x", message: "x" } },
        }));
        await press("desktop-sign-in-continue");
        await until(() => shows(unavailable));
        expect(issuedCodes()).toEqual([]);
        expect(codeRequests()).toHaveLength(1);
        expect(control("desktop-sign-in-continue").props.disabled).toBe(false);
    });

    it("a same-account token refresh is not an account change: the code is minted for A", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await needsRefresh();
        await press("desktop-sign-in-continue");
        await until(() => navigations.length === 1);
        expect(harness.hcb.requestsFor("POST /auth/refresh")).toHaveLength(1);
        expect(harness.hcb.desktopCodes.map((c) => c.accountId)).toEqual([
            ACCOUNT_A,
        ]);
    });
});

describe("Use a different account is bounded", () => {
    const stuckTitle = en.DESKTOP_SIGN_IN_SWITCH_STUCK_TITLE_I18N.string;
    let signOutCalls = 0;
    let signOut = createDeferred<void>();

    beforeEach(() => {
        signOutCalls = 0;
        signOut = createDeferred<void>();
        const realSignOut = harness.auth.signOut.bind(harness.auth);
        harness.auth.signOut = async (options) => {
            signOutCalls += 1;
            await signOut.promise;
            await realSignOut(options);
        };
    });

    async function withFakeTimers(run: () => Promise<void>) {
        jest.useFakeTimers({
            doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
        });
        try {
            await run();
        } finally {
            jest.useRealTimers();
        }
    }
    const advance = async (ms: number) =>
        act(async () => {
            await jest.advanceTimersByTimeAsync(ms);
        });

    it("from the confirmation: busy with Close, then the stuck step; Try again reuses the same sign-out", async () => {
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        await withFakeTimers(async () => {
            await press("desktop-sign-in-use-different-account");
            expect(has("desktop-sign-in-continue")).toBe(false);
            expect(has("hosted-setup-close")).toBe(true);
            await advance(DESKTOP_SWITCH_ACCOUNT_TIMEOUT_MS + 10);
            expect(shows(stuckTitle)).toBe(true);
            expect(has("desktop-sign-in-continue")).toBe(false);
            expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_A);
            await press("desktop-sign-in-switch-retry");
            expect(signOutCalls).toBe(1);
            await act(async () => signOut.resolve());
            await advance(10);
        });
        await until(
            () =>
                has("hosted-setup-sign-in-google") ||
                !has("desktop-sign-in-switch-stuck"),
        );
        expect(signOutCalls).toBe(1);
        expect(harness.hosted().state.session).toBeNull();
        expect(has("desktop-sign-in-switch-stuck")).toBe(false);
        expect(codeRequests()).toEqual([]);
    });

    it.each(["resolves", "rejects"] as const)(
        "a sign-out that %s after Cancel changes nothing on the page",
        async (outcome) => {
            await mount();
            await until(() => has("desktop-sign-in-use-different-account"));
            await withFakeTimers(async () => {
                await press("desktop-sign-in-use-different-account");
                await advance(DESKTOP_SWITCH_ACCOUNT_TIMEOUT_MS + 10);
                await press("desktop-sign-in-cancel");
            });
            expect(navigations).toEqual([
                `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`,
            ]);
            await act(async () =>
                outcome === "resolves"
                    ? signOut.resolve()
                    : signOut.reject(new Error("Synthetic sign-out failure")),
            );
            await settle(200);
            expect(has("desktop-sign-in-switch-stuck")).toBe(false);
            expect(has("desktop-sign-in-confirm")).toBe(false);
            expect(navigations).toHaveLength(1);
            expect(codeRequests()).toEqual([]);
        },
    );

    it("a sign-out finishing after B signed in elsewhere keeps B and asks again", async () => {
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        await press("desktop-sign-in-use-different-account");
        await signInAs(ACCOUNT_B);
        // Still switching: B is not offered while the sign-out is pending.
        expect(has("desktop-sign-in-continue")).toBe(false);
        await act(async () => signOut.resolve());
        await until(() => has("desktop-sign-in-continue"));
        expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_B);
        expect(shows(en.DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string)).toBe(
            true,
        );
        expect(codeRequests()).toEqual([]);
    });

    it("a sign-out finishing after the page left changes nothing", async () => {
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        await press("desktop-sign-in-use-different-account");
        await act(async () => renderer?.unmount());
        renderer = null;
        await act(async () => signOut.resolve());
        await settle(100);
        expect(codeRequests()).toEqual([]);
    });

    // A late completion after the stuck step: the switch ends there, its
    // Try again goes with it, and it never signs out whoever is signed in.
    async function stuckSwitch() {
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        const from = harness.hosted().currentSessionOwner();
        await withFakeTimers(async () => {
            await press("desktop-sign-in-use-different-account");
            await advance(DESKTOP_SWITCH_ACCOUNT_TIMEOUT_MS + 10);
        });
        expect(has("desktop-sign-in-switch-stuck")).toBe(true);
        return from;
    }
    const retryShown = () => has("desktop-sign-in-switch-retry");

    it.each(["resolves", "rejects"] as const)(
        "unchanged A, the sign-out %s late: signed out, sign in, no Try again",
        async (outcome) => {
            await stuckSwitch();
            await act(async () =>
                outcome === "resolves"
                    ? signOut.resolve()
                    : signOut.reject(new Error("Synthetic SDK failure")),
            );
            await until(() => has("signin-google"));
            expect(harness.hosted().state.session).toBeNull();
            expect(retryShown()).toBe(false);
            expect(signOutCalls).toBe(1);
            expect(codeRequests()).toEqual([]);
        },
    );

    it.each([
        ["B signs in", ACCOUNT_B],
        ["A signs in again (a new logical session)", ACCOUNT_A],
    ] as const)(
        "%s while stuck, then the old sign-out resolves: the new session stays, no Try again",
        async (_label, next) => {
            const from = await stuckSwitch();
            await signInAs(next);
            const ownerAfter = harness.hosted().currentSessionOwner();
            expect(ownerAfter).not.toEqual(from);
            await act(async () => signOut.resolve());
            await until(() => has("desktop-sign-in-continue"));
            expect(harness.hosted().currentSessionOwner()).toEqual(ownerAfter);
            expect(shows(en.DESKTOP_SIGN_IN_ACCOUNT_CHANGED_I18N.string)).toBe(
                true,
            );
            expect(retryShown()).toBe(false);
            expect(signOutCalls).toBe(1);
            expect(harness.auth.signOuts).toHaveLength(1);
            expect(codeRequests()).toEqual([]);
        },
    );

    it("B signs in while stuck, Try again before the old sign-out settles: joins it, never signs B out", async () => {
        await stuckSwitch();
        await signInAs(ACCOUNT_B);
        await withFakeTimers(async () => {
            await press("desktop-sign-in-switch-retry");
            expect(has("desktop-sign-in-switch-stuck")).toBe(false);
            await advance(DESKTOP_SWITCH_ACCOUNT_TIMEOUT_MS + 10);
            expect(has("desktop-sign-in-switch-stuck")).toBe(true);
            await press("desktop-sign-in-switch-retry");
            expect(has("desktop-sign-in-switch-stuck")).toBe(false);
        });
        expect(signOutCalls).toBe(1);
        await act(async () => signOut.resolve());
        await until(() => has("desktop-sign-in-continue"));
        expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_B);
        expect(signOutCalls).toBe(1);
        expect(retryShown()).toBe(false);
    });

    it("the stored session can't be deleted after the timeout: sign in, with the saved sign-in warning and its own Try again", async () => {
        await stuckSwitch();
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        await act(async () => signOut.resolve());
        await until(() => has("signin-google"));
        await until(() => shows(SAVED_SIGN_IN_KEPT));
        expect(harness.hosted().currentSessionOwner()).toBeNull();
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
        expect(retryShown()).toBe(false);
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !shows(SAVED_SIGN_IN_KEPT));
        expect(await harness.storedSession()).toBeNull();
        expect(signOutCalls).toBe(1);
        expect(codeRequests()).toEqual([]);
    });

    it("a new link while stuck: the old switch no longer owns any page; its sign-out still completes once", async () => {
        await stuckSwitch();
        const otherLink = LINK.replace(STATE, `${STATE}-next`);
        await act(async () => {
            renderer!.update(page(otherLink, IDENTITY));
        });
        await until(() => has("desktop-sign-in-continue"));
        expect(has("desktop-sign-in-switch-stuck")).toBe(false);
        // The already dispatched sign-out can't be undone: the new page
        // follows the session, and nothing is minted or sent twice.
        await act(async () => signOut.resolve());
        await until(() => has("signin-google"));
        expect(signOutCalls).toBe(1);
        expect(codeRequests()).toEqual([]);
        expect(navigations).toEqual([]);
    });
});

/**
 * Loads a page through the shipped inline script of public/index.html and
 * the app's own route readers, in fresh VM globals per load: a browser
 * reload discards the old globals but keeps the address bar.
 */
function loadThroughShippedScript(url: string) {
    const html = readFileSync(
        path.join(__dirname, "../../../public/index.html"),
        "utf8",
    );
    const inlineScript = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
    if (!inlineScript) throw new Error("inline script not found");
    let location = new URL(url);
    const exports: {
        readDesktopSignInPageQuery?: () => string;
        resolveDesktopSignInDoneResult?: (search: string) => { kind: string };
    } = {};
    const context: Record<string, unknown> = { URL, URLSearchParams, exports };
    Object.defineProperty(context, "location", { get: () => location });
    context.window = context;
    context.history = {
        state: null,
        replaceState(_state: unknown, _title: string, target: string) {
            location = new URL(target, location.href);
        },
    };
    vm.createContext(context);
    vm.runInContext(inlineScript, context);
    for (const file of ["desktopSignInPageQuery", "desktopSignInDoneResult"]) {
        const code = readFileSync(
            path.join(__dirname, `../../hosted/desktop/${file}.ts`),
            "utf8",
        );
        vm.runInContext(
            ts.transpileModule(code, {
                compilerOptions: {
                    module: ts.ModuleKind.CommonJS,
                    target: ts.ScriptTarget.ES2022,
                },
            }).outputText,
            context,
        );
    }
    const search = exports.readDesktopSignInPageQuery!();
    return {
        url: location.href,
        search,
        result: exports.resolveDesktopSignInDoneResult!(search),
    };
}

describe("W2 reload and route spellings through the shipped early script", () => {
    it.each(["status=pending", "error=sign_in.denied"])(
        "review: reload of W2 %s must never become signed-in",
        (query) => {
            const first = loadThroughShippedScript(
                `https://app.example.test/desktop-sign-in/done?${query}`,
            );
            expect(first.result.kind).not.toBe("signed_in");
            const reloaded = loadThroughShippedScript(first.url);
            expect(reloaded.result.kind).not.toBe("signed_in");
            expect(reloaded.result).toEqual(first.result);
        },
    );

    it("review: encoded route spelling matching nginx must also scrub before assets", () => {
        const captured = loadThroughShippedScript(
            "https://app.example.test/%64esktop-sign-in?port=49152&state=synthetic-review-query-0123456789",
        );
        expect(new URL(captured.url).search).toBe("");
        expect(new URL(captured.url).pathname).toBe("/desktop-sign-in");
        // The W1 query is still in memory for the page.
        expect(captured.search).toContain("port=49152");
    });
});

describe("Use a different account when the saved sign-in can't be removed", () => {
    const failClear = () =>
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );

    async function switchWithFailedClear() {
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        failClear();
        await press("desktop-sign-in-use-different-account");
        await until(() => has("signin-google"));
        await until(() => shows(SAVED_SIGN_IN_KEPT));
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
    }

    it("the sign-in step warns; a repeated failure keeps it; Try again then removes it without another sign-out", async () => {
        await switchWithFailedClear();
        failClear();
        await press("hosted-sign-out-cleanup-retry");
        await settle(100);
        expect(shows(SAVED_SIGN_IN_KEPT)).toBe(true);
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !shows(SAVED_SIGN_IN_KEPT));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(1);
        expect(codeRequests()).toEqual([]);
    });

    it("B signs in: the warning goes; an old Try again handler sends nothing and B stays", async () => {
        await switchWithFailedClear();
        const staleRetry = control("hosted-sign-out-cleanup-retry").props
            .onPress as () => void;
        await signInAs(ACCOUNT_B);
        await until(() => has("desktop-sign-in-continue"));
        expect(shows(SAVED_SIGN_IN_KEPT)).toBe(false);
        const sent = harness.storage.sent.length;
        await act(async () => staleRetry());
        await settle(100);
        expect(harness.storage.sent.slice(sent)).toEqual([]);
        expect(harness.hosted().currentSessionOwner()?.accountId).toBe(
            ACCOUNT_B,
        );
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_B);
        expect(harness.auth.signOuts).toHaveLength(1);
    });

    it("an SDK sign-out failure is still an ordinary sign-in (no warning)", async () => {
        harness.auth.signOut = async () => {
            throw new Error("Synthetic SDK failure");
        };
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        await press("desktop-sign-in-use-different-account");
        await until(() => has("signin-google"));
        await settle(100);
        expect(shows(SAVED_SIGN_IN_KEPT)).toBe(false);
        expect(await harness.storedSession()).toBeNull();
    });
});

// The cleanup belongs to the session store, not to this page's provider:
// it survives the page's providers unmounting (a route change, an invalid
// link in between) while the same QueryClient and signed-out session last.
describe("the saved sign-in cleanup outlives the page's providers", () => {
    async function switchWithFailedClear() {
        await mount();
        await until(() => has("desktop-sign-in-use-different-account"));
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        await press("desktop-sign-in-use-different-account");
        await until(() => shows(SAVED_SIGN_IN_KEPT));
    }
    async function expectStillOffered() {
        await until(() => has("signin-google"));
        await until(() => shows(SAVED_SIGN_IN_KEPT));
        expect(has("hosted-sign-out-cleanup-retry")).toBe(true);
        expect(harness.hosted().currentSessionOwner()).toBeNull();
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
        expect(harness.auth.signOuts).toHaveLength(1);
        expect(codeRequests()).toEqual([]);
    }

    it("the page unmounts and mounts again: still offered; Try again then removes it", async () => {
        await switchWithFailedClear();
        await act(async () => renderer?.unmount());
        await act(async () => {
            renderer = create(page(LINK, IDENTITY));
        });
        await expectStillOffered();
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !shows(SAVED_SIGN_IN_KEPT));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(1);
    });

    it("valid, then an invalid link (no providers), then valid again: still offered", async () => {
        await switchWithFailedClear();
        let providerRenders = 0;
        function CountingProviders(props: React.PropsWithChildren) {
            providerRenders += 1;
            return <harness.Providers {...props} />;
        }
        const counted = (search: string) => (
            <HostedAccountIdentityProvider value={IDENTITY}>
                <DesktopSignInScreen
                    search={search}
                    HostedProviders={CountingProviders}
                    navigateToLoopback={(url) => navigations.push(url)}
                />
            </HostedAccountIdentityProvider>
        );
        await act(async () => renderer!.update(counted("?port=1")));
        expect(has("desktop-sign-in-invalid")).toBe(true);
        await settle(100);
        expect(providerRenders).toBe(0);
        expect(shows(SAVED_SIGN_IN_KEPT)).toBe(false);
        await act(async () => renderer!.update(counted(LINK)));
        expect(providerRenders).toBeGreaterThan(0);
        await expectStillOffered();
    });
});
