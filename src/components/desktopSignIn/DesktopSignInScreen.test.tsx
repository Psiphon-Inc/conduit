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
import React from "react";
import { Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { DesktopSignInHostedProviders } from "@/src/components/desktopSignIn/DesktopSignInHostedProviders";
import {
    DESKTOP_LOOPBACK_STALLED_AFTER_MS,
    DesktopSignInScreen,
} from "@/src/components/desktopSignIn/DesktopSignInScreen";
import { createHostedDesktopSignInCodeClient } from "@/src/hosted/apiClient";
import {
    type HostedAccountIdentity,
    HostedAccountIdentityProvider,
} from "@/src/hosted/auth/accountIdentity";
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
jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));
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
    it("signed out → existing sign-in → masked confirm → code for that account → loopback", async () => {
        await mount(LINK, { signedIn: null });
        await until(() => has("signin-google"));
        expect(shows("Sign in to Conduit on this computer")).toBe(true);
        harness.auth.nextAccountId = ACCOUNT_A;
        await press("signin-google");
        await until(() => has("desktop-sign-in-continue"));
        expect(
            shows("Continue to Conduit for desktop as d•••@example.com"),
        ).toBe(true);
        expect(texts().join(" ").includes("dana@example.com")).toBe(false);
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

    it("Use a different account signs out in place; the next account gets the code", async () => {
        await mount();
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-use-different-account");
        await until(() => has("signin-google"));
        expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
        harness.auth.nextAccountId = ACCOUNT_B;
        await press("signin-google");
        await until(() => has("desktop-sign-in-continue"));
        await press("desktop-sign-in-continue");
        await until(() => navigations.length > 0);
        expect(
            harness.hcb.desktopCodes.map((entry) => entry.accountId),
        ).toEqual([ACCOUNT_B]);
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
