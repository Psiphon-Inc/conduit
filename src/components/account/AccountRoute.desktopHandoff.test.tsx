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

import AccountScreen from "@/src/app/(app)/account";
import {
    type HostedAccountIdentity,
    HostedAccountIdentityProvider,
} from "@/src/hosted/auth/accountIdentity";
import { computeDesktopAccountHint } from "@/src/hosted/desktop/desktopAccountHandoff";
import {
    type HostedTestHarness,
    createHostedTestHarness,
} from "@/src/hosted/testing/hostedTestHarness";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

// /account against the real hosted provider, RevenueCat provider, session
// and API clients, with a faithful fake HCB/RevenueCat/auth SDK. Only
// framework adapters (router, linking, layout insets) are stand-ins. Every
// account-scoped action must act for the account it started for, or not
// at all. Synthetic values only.
const ACCOUNT_A = "acct_synthetic_desktop_a";
const ACCOUNT_B = "acct_synthetic_browser_b";
const DANA: HostedAccountIdentity = {
    email: "dana@example.com",
    linkedProviders: ["google"],
};

const mockParams: { current: Record<string, string | undefined> } = {
    current: {},
};
const mockOpenedUrls: string[] = [];
const mockNavigation: { push: unknown[]; replace: unknown[] } = {
    push: [],
    replace: [],
};
jest.mock("expo-router", () => ({
    useLocalSearchParams: () => mockParams.current,
    useRouter: () => ({
        push: (href: unknown) => mockNavigation.push.push(href),
        replace: (href: unknown) => mockNavigation.replace.push(href),
    }),
    usePathname: () => "/account",
    router: { canGoBack: () => true, back: () => {}, replace: () => {} },
}));
jest.mock("expo-linking", () => ({
    openURL: async (url: string) => {
        mockOpenedUrls.push(url);
        return true;
    },
}));
jest.mock("@/src/layout/NavigationScroll", () => ({
    useNavigationScroll: () => ({}),
}));
jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    SafeAreaInsetsContext: jest.requireActual("react").createContext(null),
}));

const platform = Platform.OS;
let harness: ReturnType<typeof createHostedTestHarness>;
let renderer: ReactTestRenderer | null = null;

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    harness = createHostedTestHarness();
    mockOpenedUrls.length = 0;
    mockNavigation.push.length = 0;
    mockNavigation.replace.length = 0;
    mockParams.current = {
        from: "desktop",
        desktop_account: computeDesktopAccountHint(ACCOUNT_A),
    };
});
afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = null;
    await harness.restore();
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
    for (let attempt = 0; attempt < 100; attempt += 1) {
        if (check()) return;
        await settle();
    }
    throw new Error("Account ownership test condition never held");
}
const has = (testID: string) =>
    (renderer?.root.findAll((node) => node.props.testID === testID).length ??
        0) > 0;
const texts = () =>
    renderer?.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join("")) ?? [];
async function press(testID: string) {
    await act(async () => {
        renderer!.root
            .findAll(
                (node) =>
                    node.props.testID === testID &&
                    typeof node.props.onPress === "function",
            )[0]
            .props.onPress();
    });
}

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
                <HostedAccountIdentityProvider value={DANA}>
                    <AccountScreen />
                </HostedAccountIdentityProvider>
            </Providers>,
        );
    });
    await until(() => harness.hosted().state.session?.accountId === accountId);
    await until(
        () => has("account-signed-in") || has("desktop-handoff-mismatch"),
    );
}

async function switchBrowserAccount(h: HostedTestHarness, accountId: string) {
    h.auth.nextAccountId = accountId;
    await act(async () => {
        await h.hosted().signIn("google");
    });
    await until(() => h.hosted().state.session?.accountId === accountId);
}

async function openDeleteDialogAndConfirm() {
    await press("account-delete");
    await settle(700);
    await press("account-delete-confirm");
}

test("deleting A while the browser switches to B during the store check deletes nobody (review repro)", async () => {
    await mountSignedIn(ACCOUNT_A);
    const storeCheck = harness.revenueCat.holdNext("getCustomerInfo");
    await openDeleteDialogAndConfirm();
    await switchBrowserAccount(harness, ACCOUNT_B);
    expect(has("desktop-handoff-mismatch")).toBe(true);
    await act(async () => storeCheck.resolve());
    await settle(500);
    expect(harness.hcb.deletedAccounts).toEqual([]);
    expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_B);
});

test("ordinary /account: an account switch during the store check also deletes nobody", async () => {
    mockParams.current = {};
    await mountSignedIn(ACCOUNT_A);
    const storeCheck = harness.revenueCat.holdNext("getCustomerInfo");
    await openDeleteDialogAndConfirm();
    await switchBrowserAccount(harness, ACCOUNT_B);
    await act(async () => storeCheck.resolve());
    await settle(500);
    expect(harness.hcb.deletedAccounts).toEqual([]);
    expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_B);
});

test("leaving the page during the store check deletes nobody", async () => {
    await mountSignedIn(ACCOUNT_A);
    const storeCheck = harness.revenueCat.holdNext("getCustomerInfo");
    await openDeleteDialogAndConfirm();
    await act(async () => renderer?.unmount());
    renderer = null;
    await act(async () => storeCheck.resolve());
    await settle(300);
    expect(harness.hcb.deletedAccounts).toEqual([]);
});

test("a changed handoff link during the store check deletes nobody", async () => {
    await mountSignedIn(ACCOUNT_A);
    const storeCheck = harness.revenueCat.holdNext("getCustomerInfo");
    await openDeleteDialogAndConfirm();
    mockParams.current = { ...mockParams.current, desktop_return: "account" };
    mockParams.current = {
        from: "desktop",
        desktop_account: "0000000000000000",
    };
    const { Providers } = harness;
    await act(async () => {
        renderer!.update(
            <Providers>
                <HostedAccountIdentityProvider value={DANA}>
                    <AccountScreen />
                </HostedAccountIdentityProvider>
            </Providers>,
        );
    });
    await act(async () => storeCheck.resolve());
    await settle(300);
    expect(harness.hcb.deletedAccounts).toEqual([]);
});

test("deletion of the shown account uses its own token, then ends with Return to Conduit", async () => {
    await mountSignedIn(ACCOUNT_A);
    await openDeleteDialogAndConfirm();
    await until(() => harness.hcb.deletedAccounts.length > 0);
    await settle(300);
    expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
    expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
    expect(texts()).toContain(
        en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string,
    );
});

test("the provider refuses a delete bound to A once B is signed in (no API call)", async () => {
    await mountSignedIn(ACCOUNT_A);
    await switchBrowserAccount(harness, ACCOUNT_B);
    await expect(
        harness.hosted().deleteAccount({ expectedAccountId: ACCOUNT_A }),
    ).rejects.toMatchObject({ _tag: "HostedAccountChangedError" });
    expect(harness.hcb.requestsFor("DELETE /v1/account")).toEqual([]);
});

test("a delete of A whose response arrives after B signed in never signs B out", async () => {
    mockParams.current = {};
    await mountSignedIn(ACCOUNT_A);
    const deletion = harness.hcb.hold("DELETE /v1/account");
    await openDeleteDialogAndConfirm();
    await until(() => harness.hcb.requestsFor("DELETE /v1/account").length > 0);
    await switchBrowserAccount(harness, ACCOUNT_B);
    await act(async () => deletion.resolve());
    await settle(300);
    expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
    expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_B);
    expect(harness.auth.signOuts).toEqual([]);
});

test("Manage: a switch while the portal is being created never opens it", async () => {
    await mountSignedIn(ACCOUNT_A, { status: "active" });
    const portal = harness.hcb.hold("POST /v1/account/billing-portal");
    await press("account-subscription");
    await until(
        () =>
            harness.hcb.requestsFor("POST /v1/account/billing-portal").length >
            0,
    );
    await switchBrowserAccount(harness, ACCOUNT_B);
    await act(async () => portal.resolve());
    await settle(300);
    expect(mockOpenedUrls).toEqual([]);
    expect(
        harness.hcb
            .requestsFor("POST /v1/account/billing-portal")
            .map((request) => request.accountId),
    ).toEqual([ACCOUNT_A]);
});

test("Manage opens only A's portal and says what to do after changes, never that one was made", async () => {
    await mountSignedIn(ACCOUNT_A, { status: "active" });
    await press("account-subscription");
    await until(() => mockOpenedUrls.length > 0);
    await settle(100);
    expect(mockOpenedUrls).toEqual([
        `https://billing.example.test/portal/${ACCOUNT_A}`,
    ]);
    expect(texts()).toContain(
        en.DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string,
    );
    expect(texts()).not.toContain(
        en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string,
    );
    // An observed change (cancelled in the portal) completes the ending.
    harness.hcb.entitlements.set(ACCOUNT_A, {
        status: "canceled_not_expired",
        expires_at: "2099-01-01T12:00:00Z",
    });
    await act(async () => {
        await harness.hosted().pollConduitsOnce();
    });
    await until(() =>
        texts().includes(en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string),
    );
});

test("ordinary /account: Manage opens the portal with no desktop wording", async () => {
    mockParams.current = {};
    await mountSignedIn(ACCOUNT_A, { status: "active" });
    await press("account-subscription");
    await until(() => mockOpenedUrls.length > 0);
    await settle(100);
    expect(texts()).not.toContain(
        en.DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string,
    );
});

test("Restore is attributed to A only; a switch mid-restore shows no notice", async () => {
    await mountSignedIn(ACCOUNT_A);
    const restore = harness.revenueCat.holdNext("restorePurchases");
    await press("account-restore");
    await until(() => harness.revenueCat.restores.length > 0);
    expect(harness.revenueCat.restores).toEqual([ACCOUNT_A]);
    await switchBrowserAccount(harness, ACCOUNT_B);
    await act(async () => restore.resolve());
    await settle(300);
    expect(texts()).not.toContain(en.PURCHASES_RESTORED_I18N.string);
});

describe("desktop handoff gate on /account (W3)", () => {
    test("ordinary /account ignores a hint without from=desktop", async () => {
        mockParams.current = {
            desktop_account: computeDesktopAccountHint(ACCOUNT_B),
        };
        await mountSignedIn(ACCOUNT_A, { status: "active" });
        expect(has("account-signed-in")).toBe(true);
        expect(has("desktop-handoff-mismatch")).toBe(false);
    });

    test("a malformed hint stops at the invalid handoff", async () => {
        mockParams.current = { from: "desktop", desktop_account: "nothex" };
        harness.hcb.entitlements.set(ACCOUNT_A, { status: "active" });
        await harness.seedSignedIn(ACCOUNT_A);
        const { Providers } = harness;
        await act(async () => {
            renderer = create(
                <Providers>
                    <AccountScreen />
                </Providers>,
            );
        });
        await until(() => has("desktop-handoff-invalid"));
        expect(texts()).toContain(en.DESKTOP_HANDOFF_INVALID_BODY_I18N.string);
        expect(has("account-signed-in")).toBe(false);
    });

    test("another browser account pauses with the masked account, Switch account and Cancel", async () => {
        mockParams.current = {
            from: "desktop",
            desktop_account: computeDesktopAccountHint(ACCOUNT_B),
        };
        await mountSignedIn(ACCOUNT_A, { status: "active" });
        expect(texts()).toEqual(
            expect.arrayContaining([
                en.DESKTOP_HANDOFF_MISMATCH_BODY_I18N.string,
                "Signed in on this browser as d•••@example.com",
            ]),
        );
        expect(texts().join(" ").includes("dana@example.com")).toBe(false);
        expect(has("account-subscription")).toBe(false);
        await press("desktop-handoff-cancel");
        expect(mockNavigation.replace).toEqual(["/(app)/account"]);
        await press("desktop-handoff-switch-account");
        await until(() => has("account-signed-out"));
        expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
    });

    test("renew from the desktop keeps the handoff on setup", async () => {
        Object.defineProperty(Platform, "OS", {
            value: "android",
            configurable: true,
        });
        await mountSignedIn(ACCOUNT_A, {
            status: "canceled_not_expired",
            expires_at: "2099-01-01T12:00:00Z",
        });
        await press("account-renew");
        await settle(100);
        expect(mockNavigation.push).toEqual([
            {
                pathname: "/(app)/hosted-setup",
                params: {
                    intent: "renew",
                    from: "desktop",
                    desktop_account: computeDesktopAccountHint(ACCOUNT_A),
                },
            },
        ]);
    });

    test("signed out: sign-in on setup keeps the handoff and returns to Account", async () => {
        const { Providers } = harness;
        await act(async () => {
            renderer = create(
                <Providers>
                    <AccountScreen />
                </Providers>,
            );
        });
        await until(() => has("account-signin"));
        await press("account-signin");
        expect(mockNavigation.push).toEqual([
            {
                pathname: "/(app)/hosted-setup",
                params: {
                    from: "desktop",
                    desktop_account: computeDesktopAccountHint(ACCOUNT_A),
                    desktop_return: "account",
                },
            },
        ]);
    });
});
