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
import { Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import HostedSetupRoute from "@/src/app/(app)/hosted-setup";
import { DesktopSignInScreen } from "@/src/components/desktopSignIn/DesktopSignInScreen";
import { computeDesktopAccountHint } from "@/src/hosted/desktop/desktopAccountHandoff";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import { captureConsole } from "@/src/hosted/testing/consoleCapture";
import {
    SYNTHETIC_HCB_BASE_URL,
    SYNTHETIC_PLAN_PACKAGE,
    createHostedTestHarness,
} from "@/src/hosted/testing/hostedTestHarness";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

// /hosted-setup against the real hosted provider, RevenueCat provider,
// session/API clients and plan catalog query, with a faithful fake HCB,
// RevenueCat SDK and auth SDK; only framework adapters are stand-ins.
// Synthetic values only.
const ACCOUNT_A = "acct_synthetic_desktop_a";
const ACCOUNT_B = "acct_synthetic_browser_b";

const mockParams: { current: Record<string, string | undefined> } = {
    current: {},
};
const mockOpenedUrls: string[] = [];
const mockNavigation: { calls: unknown[][] } = { calls: [] };
jest.mock("expo-router", () => ({
    useLocalSearchParams: () => mockParams.current,
    useRouter: () => ({
        push: (href: unknown) => mockNavigation.calls.push(["push", href]),
        replace: (href: unknown) =>
            mockNavigation.calls.push(["replace", href]),
        back: () => mockNavigation.calls.push(["back"]),
        canGoBack: () => true,
        dismissAll: () => mockNavigation.calls.push(["dismissAll"]),
        dismissTo: (href: unknown) =>
            mockNavigation.calls.push(["dismissTo", href]),
    }),
    useRootNavigationState: () => ({
        key: "root",
        routes: [
            {
                name: "(app)",
                state: {
                    routes: [{ name: "index" }, { name: "hosted-setup" }],
                },
            },
        ],
    }),
    useFocusEffect: () => {},
}));
jest.mock("expo-linking", () => ({
    openURL: async (url: string) => {
        mockOpenedUrls.push(url);
        return true;
    },
}));
jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    SafeAreaInsetsContext: jest.requireActual("react").createContext(null),
}));

jest.setTimeout(30_000);
const platform = Platform.OS;
let harness: ReturnType<typeof createHostedTestHarness>;
let renderer: ReactTestRenderer | null = null;

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_synthetic";
    harness = createHostedTestHarness();
    mockOpenedUrls.length = 0;
    mockNavigation.calls.length = 0;
    mockParams.current = {
        from: "desktop",
        desktop_account: computeDesktopAccountHint(ACCOUNT_A),
    };
});
afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = null;
    await harness.restore();
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
    Object.defineProperty(Platform, "OS", {
        value: platform,
        configurable: true,
    });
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
    throw new Error("Hosted setup ownership test condition never held");
}
const has = (testID: string) =>
    (renderer?.root.findAll((node) => node.props.testID === testID).length ??
        0) > 0;
const texts = () =>
    renderer?.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join("")) ?? [];
/** Presses an enabled control (a disabled one is never pressed). */
async function press(testID: string) {
    await act(async () => {
        const control = renderer!.root.findAll(
            (node) =>
                node.props.testID === testID &&
                typeof node.props.onPress === "function",
        )[0];
        if (control.props.disabled) {
            throw new Error(`Pressed a disabled control: ${testID}`);
        }
        control.props.onPress();
    });
}
const enabled = (testID: string) =>
    renderer?.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function" &&
            !node.props.disabled,
    ).length !== 0 && has(testID);

async function mountSignedIn(
    accountId: string,
    entitlement: { status: string; expires_at?: string } = {
        status: "inactive",
    },
) {
    harness.hcb.entitlements.set(accountId, entitlement);
    await harness.seedSignedIn(accountId);
    const { Providers } = harness;
    await act(async () => {
        renderer = create(
            <Providers>
                <HostedSetupRoute />
            </Providers>,
        );
    });
    await until(() => harness.hosted().state.session?.accountId === accountId);
}

async function switchBrowserAccount(accountId: string) {
    harness.auth.nextAccountId = accountId;
    await act(async () => {
        await harness.hosted().signIn("google");
    });
    await until(() => harness.hosted().state.session?.accountId === accountId);
}

const RETURN_AFTER_PURCHASE =
    en.DESKTOP_HANDOFF_RETURN_AFTER_PURCHASE_I18N.string;
const RETURN_AFTER_MANAGEMENT =
    en.DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string;

describe("desktop handoff purchase (W4 endings)", () => {
    test("a pending checkout never says Return to Conduit; the observed purchase does", async () => {
        await mountSignedIn(ACCOUNT_A);
        await until(() => enabled("hosted-purchase"));
        const checkout = harness.revenueCat.holdNext("purchasePackage");
        await press("hosted-purchase");
        await settle(300);
        await until(() => has("hosted-setup-setting-up"));
        expect(texts()).not.toContain(RETURN_AFTER_PURCHASE);
        harness.hcb.entitlements.set(ACCOUNT_A, { status: "active" });
        await act(async () => checkout.resolve());
        await until(() => texts().includes(RETURN_AFTER_PURCHASE));
        expect(harness.revenueCat.purchases).toEqual([
            {
                appUserId: ACCOUNT_A,
                packageId: SYNTHETIC_PLAN_PACKAGE.identifier,
            },
        ]);
    });

    test.each([
        ["cancelled", new Error("Purchase was cancelled.")],
        ["failed", new Error("Synthetic store failure")],
    ])("a %s checkout never says Return to Conduit", async (_label, error) => {
        await mountSignedIn(ACCOUNT_A);
        await until(() => enabled("hosted-purchase"));
        harness.revenueCat.failNext("purchasePackage", error);
        await press("hosted-purchase");
        await until(() => enabled("hosted-purchase"));
        await settle(200);
        expect(texts()).not.toContain(RETURN_AFTER_PURCHASE);
        expect(harness.revenueCat.purchases).toEqual([]);
    });

    test("the provider never buys for A once B is signed in", async () => {
        await mountSignedIn(ACCOUNT_A);
        await until(() => enabled("hosted-purchase"));
        const operationForA = harness.operation("purchase");
        await switchBrowserAccount(ACCOUNT_B);
        await expect(
            harness.hosted().purchasePackage(SYNTHETIC_PLAN_PACKAGE, {
                operation: operationForA,
            }),
        ).rejects.toMatchObject({ _tag: "HostedAccountChangedError" });
        expect(harness.revenueCat.purchases).toEqual([]);
    });
});

describe("web renewal portal (setup)", () => {
    const renew = (hint: string | null) => {
        mockParams.current = hint
            ? { intent: "renew", from: "desktop", desktop_account: hint }
            : { intent: "renew" };
    };
    const cancelled = {
        status: "canceled_not_expired",
        expires_at: "2099-01-01T12:00:00Z",
    };

    test("desktop: opens A's portal and only says what to do after changes", async () => {
        renew(computeDesktopAccountHint(ACCOUNT_A));
        await mountSignedIn(ACCOUNT_A, cancelled);
        await until(() => enabled("hosted-setup-renew-portal-open"));
        await press("hosted-setup-renew-portal-open");
        await until(() => mockOpenedUrls.length > 0);
        expect(mockOpenedUrls).toEqual([
            `https://billing.example.test/portal/${ACCOUNT_A}`,
        ]);
        await until(() =>
            texts().includes(
                en.DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string,
            ),
        );
        expect(texts()).not.toContain(
            en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string,
        );
    });

    test("desktop: a switch while the portal is created never opens it", async () => {
        renew(computeDesktopAccountHint(ACCOUNT_A));
        await mountSignedIn(ACCOUNT_A, cancelled);
        await until(() => enabled("hosted-setup-renew-portal-open"));
        const portal = harness.hcb.hold("POST /v1/account/billing-portal");
        await press("hosted-setup-renew-portal-open");
        await until(
            () =>
                harness.hcb.requestsFor("POST /v1/account/billing-portal")
                    .length > 0,
        );
        await switchBrowserAccount(ACCOUNT_B);
        await act(async () => portal.resolve());
        await settle(300);
        expect(mockOpenedUrls).toEqual([]);
    });

    test("desktop: another browser account pauses before any portal", async () => {
        renew(computeDesktopAccountHint(ACCOUNT_B));
        await mountSignedIn(ACCOUNT_A, cancelled);
        await until(() => has("desktop-handoff-mismatch"));
        expect(has("hosted-setup-renew-portal-open")).toBe(false);
        expect(
            harness.hcb.requestsFor("POST /v1/account/billing-portal"),
        ).toEqual([]);
    });

    async function portalOpenedForA() {
        renew(computeDesktopAccountHint(ACCOUNT_A));
        await mountSignedIn(ACCOUNT_A, cancelled);
        await until(() => enabled("hosted-setup-renew-portal-open"));
        await press("hosted-setup-renew-portal-open");
        await until(() => texts().includes(RETURN_AFTER_MANAGEMENT));
    }

    async function rerenderSetup(params: Record<string, string | undefined>) {
        mockParams.current = params;
        const { Providers } = harness;
        await act(async () => {
            renderer!.update(
                <Providers>
                    <HostedSetupRoute />
                </Providers>,
            );
        });
        await settle(100);
    }

    test("desktop: the portal ending is gone on an ordinary visit and does not come back with the link", async () => {
        await portalOpenedForA();
        await rerenderSetup({ intent: "renew" });
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
        await rerenderSetup({
            intent: "renew",
            from: "desktop",
            desktop_account: computeDesktopAccountHint(ACCOUNT_A),
        });
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
    });

    test("desktop: a new intent on the same link drops the portal ending", async () => {
        await portalOpenedForA();
        await rerenderSetup({
            from: "desktop",
            desktop_account: computeDesktopAccountHint(ACCOUNT_A),
        });
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
    });

    test("desktop: A's portal ending is not shown to B, nor to A's next session", async () => {
        await portalOpenedForA();
        harness.hcb.entitlements.set(ACCOUNT_B, cancelled);
        await switchBrowserAccount(ACCOUNT_B);
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
        await switchBrowserAccount(ACCOUNT_A);
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
    });

    describe("session failures say only a safe, localized message (sentinel)", () => {
        const SENTINEL = "RawSentinel_acct_synthetic_9f3c_server_detail";
        const UNAVAILABLE = en.HOSTED_ACCOUNT_SESSION_UNAVAILABLE_I18N.string;
        let consoleOutput: ReturnType<typeof captureConsole>;
        beforeEach(() => {
            consoleOutput = captureConsole();
        });
        afterEach(() => consoleOutput.restore());

        async function expireAccessToken() {
            const expired = harness.hcb.issueSession(ACCOUNT_A, {
                accessExpiresInMs: 0,
            });
            await act(async () => {
                harness.queryClient.setQueryData(
                    hostedQueryKeys.session(SYNTHETIC_HCB_BASE_URL),
                    expired,
                );
            });
        }
        const noSentinelAnywhere = () => {
            expect(texts().join("\n")).not.toContain(SENTINEL);
            expect(consoleOutput.text()).not.toContain(SENTINEL);
        };

        test.each([
            [
                "HCB 503 with a raw body",
                () =>
                    harness.hcb.respond("POST /auth/refresh", () => ({
                        status: 503,
                        body: { error: { code: SENTINEL, message: SENTINEL } },
                    })),
            ],
            [
                "offline with a raw runtime message",
                () =>
                    harness.hcb.failNetworkNext("POST /auth/refresh", SENTINEL),
            ],
        ])(
            "%s: the localized retry message, no raw text in feedback or logs, and Retry opens A's portal",
            async (_label, fail) => {
                renew(computeDesktopAccountHint(ACCOUNT_A));
                await mountSignedIn(ACCOUNT_A, cancelled);
                await until(() => enabled("hosted-setup-renew-portal-open"));
                await expireAccessToken();
                fail();
                await press("hosted-setup-renew-portal-open");
                await until(() => texts().includes(UNAVAILABLE));
                expect(mockOpenedUrls).toEqual([]);
                noSentinelAnywhere();
                // Retry, once HCB answers again.
                harness.hcb.respond("POST /auth/refresh", () => null);
                await until(() => enabled("hosted-setup-renew-portal-open"));
                await press("hosted-setup-renew-portal-open");
                await until(() => mockOpenedUrls.length > 0);
                expect(mockOpenedUrls).toEqual([
                    `https://billing.example.test/portal/${ACCOUNT_A}`,
                ]);
                expect(texts()).not.toContain(UNAVAILABLE);
                noSentinelAnywhere();
            },
        );

        test("a defect is recorded for us and shown as a generic failure, never as a connection problem", async () => {
            renew(computeDesktopAccountHint(ACCOUNT_A));
            await mountSignedIn(ACCOUNT_A, cancelled);
            await until(() => enabled("hosted-setup-renew-portal-open"));
            await expireAccessToken();
            // A refresh answer that breaks the contract: not an expected
            // session failure.
            harness.hcb.respond("POST /auth/refresh", () => ({
                status: 200,
                body: { access_token: 42 },
            }));
            await press("hosted-setup-renew-portal-open");
            await until(() =>
                texts().includes(en.HOSTED_ACCOUNT_ACTION_FAILED_I18N.string),
            );
            expect(texts()).not.toContain(UNAVAILABLE);
            expect(mockOpenedUrls).toEqual([]);
            expect(consoleOutput.text()).toContain(
                "hosted.account_action.defect",
            );
        });
    });

    test("ordinary renewal is unchanged: portal opens, no desktop wording", async () => {
        renew(null);
        await mountSignedIn(ACCOUNT_A, cancelled);
        await until(() => enabled("hosted-setup-renew-portal-open"));
        await press("hosted-setup-renew-portal-open");
        await until(() => mockOpenedUrls.length > 0);
        await settle(100);
        expect(texts()).not.toContain(
            en.DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string,
        );
    });
});

describe("desktop handoff gate on /hosted-setup (W3)", () => {
    const hintA = () => computeDesktopAccountHint(ACCOUNT_A);
    const active = { status: "active" };

    test("ordinary visits ignore an account hint and show the normal plan step", async () => {
        mockParams.current = {
            desktop_account: computeDesktopAccountHint(ACCOUNT_B),
        };
        await mountSignedIn(ACCOUNT_A);
        await until(() => enabled("hosted-purchase"));
        expect(has("hosted-plan-account")).toBe(false);
        expect(has("desktop-handoff-mismatch")).toBe(false);
    });

    test.each([undefined, "", "XYZ", "B5992C4B7552984B"])(
        "from=desktop with hint %p stops at the invalid handoff",
        async (hint) => {
            mockParams.current = { from: "desktop", desktop_account: hint };
            await mountSignedIn(ACCOUNT_A);
            await until(() => has("desktop-handoff-invalid"));
            expect(has("hosted-purchase")).toBe(false);
        },
    );

    test("signed out: the existing sign-in keeps the handoff", async () => {
        const { Providers } = harness;
        await act(async () => {
            renderer = create(
                <Providers>
                    <HostedSetupRoute />
                </Providers>,
            );
        });
        await until(() => has("signin-google"));
        expect(mockNavigation.calls).toEqual([]);
    });

    test("match without a subscription: plan step naming the account it buys for", async () => {
        await mountSignedIn(ACCOUNT_A);
        await until(() => enabled("hosted-purchase"));
        expect(texts()).toContain(
            en.DESKTOP_HANDOFF_BUYING_FOR_THIS_BROWSER_I18N.string,
        );
    });

    test("another browser account pauses with Switch account (in place) and Cancel", async () => {
        mockParams.current = {
            from: "desktop",
            desktop_account: computeDesktopAccountHint(ACCOUNT_B),
        };
        await mountSignedIn(ACCOUNT_A);
        await until(() => has("desktop-handoff-mismatch"));
        expect(has("hosted-purchase")).toBe(false);
        await press("desktop-handoff-cancel");
        expect(mockNavigation.calls).toContainEqual(["dismissAll"]);
        await press("desktop-handoff-switch-account");
        await until(() => has("signin-google"));
        expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
    });

    test("already subscribed: the status step (never Home) with Manage subscription", async () => {
        harness.hcb.respond("GET /v1/conduits", (request) =>
            request.accountId === ACCOUNT_A
                ? {
                      status: 200,
                      body: {
                          entitlement: active,
                          conduits: [
                              {
                                  conduit_id: "cond_synthetic_1",
                                  proxy_id: "proxy_synthetic_1",
                                  traffic_scope: "personal",
                                  status: "active",
                              },
                          ],
                      },
                  }
                : null,
        );
        await mountSignedIn(ACCOUNT_A, active);
        await until(() => has("desktop-handoff-active"));
        expect(mockNavigation.calls.some((call) => call[0] === "replace")).toBe(
            false,
        );
        await press("desktop-handoff-manage");
        expect(mockNavigation.calls).toContainEqual([
            "push",
            {
                pathname: "/(app)/account",
                params: { from: "desktop", desktop_account: hintA() },
            },
        ]);
    });

    test("Account's signed-out handoff returns to Account after a matching sign-in", async () => {
        mockParams.current = {
            from: "desktop",
            desktop_account: hintA(),
            desktop_return: "account",
        };
        await mountSignedIn(ACCOUNT_A);
        await until(() => mockNavigation.calls.length > 0);
        expect(mockNavigation.calls).toContainEqual([
            "replace",
            {
                pathname: "/(app)/account",
                params: { from: "desktop", desktop_account: hintA() },
            },
        ]);
    });

    test("desktop_return goes nowhere else", async () => {
        mockParams.current = {
            from: "desktop",
            desktop_account: hintA(),
            desktop_return: "https://example.com/",
        };
        await mountSignedIn(ACCOUNT_A);
        await until(() => enabled("hosted-purchase"));
        expect(mockNavigation.calls).toEqual([]);
    });
});

// Switch account whose saved sign-in can't be removed: signed out here,
// the setup sign-in step says so and offers a cleanup for that sign-out.
describe("Switch account when the saved sign-in can't be removed", () => {
    const WARNING = en.HOSTED_SIGN_OUT_SAVED_SIGN_IN_KEPT_I18N.string;
    async function switchWithFailedClear() {
        mockParams.current = {
            from: "desktop",
            desktop_account: computeDesktopAccountHint(ACCOUNT_B),
        };
        await mountSignedIn(ACCOUNT_A);
        await until(() => has("desktop-handoff-mismatch"));
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        await press("desktop-handoff-switch-account");
        await until(() => has("signin-google"));
        await until(() => texts().includes(WARNING));
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
    }

    test("the warning with Try again; Try again removes it without another sign-out", async () => {
        await switchWithFailedClear();
        expect(enabled("hosted-sign-out-cleanup-retry")).toBe(true);
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !texts().includes(WARNING));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(1);
        expect(has("signin-google")).toBe(true);
    });

    test("a repeated failure keeps the warning and Try again", async () => {
        await switchWithFailedClear();
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        await press("hosted-sign-out-cleanup-retry");
        await settle(100);
        expect(texts()).toContain(WARNING);
        expect(enabled("hosted-sign-out-cleanup-retry")).toBe(true);
    });

    test("signing in (B) retires it; B is untouched", async () => {
        await switchWithFailedClear();
        harness.hcb.entitlements.set(ACCOUNT_B, { status: "inactive" });
        await switchBrowserAccount(ACCOUNT_B);
        await settle(100);
        expect(texts()).not.toContain(WARNING);
        expect(has("hosted-sign-out-cleanup-retry")).toBe(false);
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_B);
    });
});

describe("the saved sign-in cleanup crosses routes (separate providers, one QueryClient)", () => {
    const WARNING = en.HOSTED_SIGN_OUT_SAVED_SIGN_IN_KEPT_I18N.string;
    test("W1 Use a different account fails to remove it; setup, with its own provider, offers it and Try again removes it", async () => {
        process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_synthetic";
        harness.hcb.entitlements.set(ACCOUNT_A, { status: "inactive" });
        await harness.seedSignedIn(ACCOUNT_A);
        const { Providers } = harness;
        const link =
            "?code_challenge=SyntheticChallenge_0123456789-abcdefghijklm&code_challenge_method=S256&state=synthetic-state-0123456789&port=49152&next=done";
        await act(async () => {
            renderer = create(
                <DesktopSignInScreen
                    search={link}
                    HostedProviders={Providers}
                    navigateToLoopback={() => {}}
                />,
            );
        });
        await until(() => has("desktop-sign-in-use-different-account"));
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        await press("desktop-sign-in-use-different-account");
        await until(() => texts().includes(WARNING));
        await act(async () => renderer?.unmount());
        await act(async () => {
            renderer = create(
                <Providers>
                    <HostedSetupRoute />
                </Providers>,
            );
        });
        await until(() => has("signin-google"));
        await until(() => texts().includes(WARNING));
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !texts().includes(WARNING));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(1);
    });
});
