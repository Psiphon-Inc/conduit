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
import type { HostedCommittedSignIn } from "@/src/hosted/experience/context";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import { captureConsole } from "@/src/hosted/testing/consoleCapture";
import {
    type HostedTestHarness,
    SYNTHETIC_HCB_BASE_URL,
    createDeferred,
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
    await until(() => !has("account-delete-dialog"));
    expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
    expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
    // The owner's own deletion: the toast and the ending are published.
    expect(texts()).toContain(en.ACCOUNT_DELETED_I18N.string);
    expect(texts()).toContain(
        en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string,
    );
});

test("the provider refuses a delete bound to A once B is signed in (no API call)", async () => {
    await mountSignedIn(ACCOUNT_A);
    const operationForA = harness.operation("delete_account");
    await switchBrowserAccount(harness, ACCOUNT_B);
    await expect(
        harness.hosted().deleteAccount({ operation: operationForA }),
    ).resolves.toMatchObject({
        _tag: "err",
        error: { _tag: "HostedAccountChangedError", effectStarted: false },
    });
    expect(harness.hcb.requestsFor("DELETE /v1/account")).toEqual([]);
});

describe("a delete of A whose response arrives after a newer session", () => {
    test.each([
        ["ordinary /account", "B signs in"],
        ["ordinary /account", "A signs in again"],
        ["desktop handoff", "B signs in"],
        ["desktop handoff", "A signs in again"],
    ] as const)(
        "%s, %s: A is deleted, but no toast, ending, error or sign-out reaches the new session",
        async (visit, change) => {
            if (visit === "ordinary /account") mockParams.current = {};
            await mountSignedIn(ACCOUNT_A);
            const deletion = harness.hcb.hold("DELETE /v1/account");
            await openDeleteDialogAndConfirm();
            await until(
                () => harness.hcb.requestsFor("DELETE /v1/account").length > 0,
            );
            const next = change === "B signs in" ? ACCOUNT_B : ACCOUNT_A;
            harness.hcb.entitlements.set(next, { status: "inactive" });
            await switchBrowserAccount(harness, next);
            const ownerAfter = harness.hosted().currentSessionOwner();
            await act(async () => deletion.resolve());
            await until(() => !has("account-delete-dialog"));
            await settle(200);
            // The remote effect stands; it is presented to nobody.
            expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
            expect(harness.hosted().currentSessionOwner()).toEqual(ownerAfter);
            expect(harness.auth.signOuts).toEqual([]);
            expect(harness.revenueCat.appUserId).toBe(next);
            expect(texts()).not.toContain(en.ACCOUNT_DELETED_I18N.string);
            expect(texts()).not.toContain(en.ACCOUNT_DELETE_FAILED_I18N.string);
            expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
            expect(has("account-delete-dialog-error")).toBe(false);
        },
    );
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
    // B's session commits at once; the store login for B waits for A's
    // restore instead of switching the SDK user underneath it.
    harness.auth.nextAccountId = ACCOUNT_B;
    let switching: Promise<HostedCommittedSignIn | void> = Promise.resolve();
    await act(async () => {
        switching = harness.hosted().signIn("google");
    });
    await until(() => harness.hosted().state.session?.accountId === ACCOUNT_B);
    expect(harness.revenueCat.logIns.at(-1)).toBe(ACCOUNT_A);
    await act(async () => restore.resolve());
    await act(async () => {
        await switching;
    });
    await settle(300);
    expect(harness.revenueCat.logIns.at(-1)).toBe(ACCOUNT_B);
    expect(harness.revenueCat.restores).toEqual([ACCOUNT_A]);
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

async function rerenderAccount(params: Record<string, string | undefined>) {
    mockParams.current = params;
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
}

/** Replaces A's session with an expired copy (same generation): the next lookup refreshes. */
async function expireAccessToken(accountId: string) {
    const expired = harness.hcb.issueSession(accountId, {
        accessExpiresInMs: 0,
    });
    await act(async () => {
        harness.queryClient.setQueryData(
            hostedQueryKeys.session(SYNTHETIC_HCB_BASE_URL),
            expired,
        );
    });
}

const RETURN_AFTER_CHANGE = en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string;
const RETURN_AFTER_MANAGEMENT =
    en.DESKTOP_HANDOFF_RETURN_AFTER_MANAGEMENT_I18N.string;

describe("delete × provider token refresh (corrective review)", () => {
    // The reviewer's reproduction: the pause is inside the provider (its
    // shared token refresh), after the screen handed over its operation.
    test("provider refresh outlives a departed delete owner", async () => {
        await mountSignedIn(ACCOUNT_A);
        await expireAccessToken(ACCOUNT_A);
        const refreshing = harness.hcb.hold("POST /auth/refresh");
        await openDeleteDialogAndConfirm();
        await until(
            () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
        );
        const { Providers } = harness;
        // Keep global auth/session providers mounted, as a route navigation
        // does. Only the Account route and its operation owner unmount.
        await act(async () => {
            renderer!.update(<Providers>{null}</Providers>);
        });
        await act(async () => refreshing.resolve());
        await settle(500);
        expect(harness.hcb.deletedAccounts).toEqual([]);
        expect(harness.auth.signOuts).toEqual([]);
    });

    test("a handoff link change while the refresh is held deletes nobody", async () => {
        await mountSignedIn(ACCOUNT_A);
        await expireAccessToken(ACCOUNT_A);
        const refreshing = harness.hcb.hold("POST /auth/refresh");
        await openDeleteDialogAndConfirm();
        await until(
            () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
        );
        await rerenderAccount({});
        await act(async () => refreshing.resolve());
        await settle(500);
        expect(harness.hcb.deletedAccounts).toEqual([]);
    });

    test("A→B→A while the refresh is held deletes nobody and keeps the new A session", async () => {
        mockParams.current = {};
        await mountSignedIn(ACCOUNT_A);
        await expireAccessToken(ACCOUNT_A);
        const refreshing = harness.hcb.hold("POST /auth/refresh");
        await openDeleteDialogAndConfirm();
        await until(
            () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
        );
        await switchBrowserAccount(harness, ACCOUNT_B);
        await switchBrowserAccount(harness, ACCOUNT_A);
        await act(async () => refreshing.resolve());
        await settle(500);
        expect(harness.hcb.deletedAccounts).toEqual([]);
        expect(harness.auth.signOuts).toEqual([]);
        expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_A);
    });

    test("an unchanged owner deletes A after the same-account token refresh", async () => {
        await mountSignedIn(ACCOUNT_A);
        await expireAccessToken(ACCOUNT_A);
        const refreshing = harness.hcb.hold("POST /auth/refresh");
        await openDeleteDialogAndConfirm();
        await until(
            () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
        );
        await act(async () => refreshing.resolve());
        await until(() => harness.hcb.deletedAccounts.length > 0);
        // The dialog finishes (minimum pending, close morph) in this test.
        await until(() => !has("account-delete-dialog"));
        expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
        expect(texts()).toContain(RETURN_AFTER_CHANGE);
    });
});

describe("W4 endings belong to the handoff and session that started them", () => {
    const handoffA = () => ({
        from: "desktop",
        desktop_account: computeDesktopAccountHint(ACCOUNT_A),
    });

    async function observedChange() {
        await mountSignedIn(ACCOUNT_A, { status: "active" });
        await press("account-subscription");
        await until(() => texts().includes(RETURN_AFTER_MANAGEMENT));
        harness.hcb.entitlements.set(ACCOUNT_A, {
            status: "canceled_not_expired",
            expires_at: "2099-01-01T12:00:00Z",
        });
        await act(async () => {
            await harness.hosted().pollConduitsOnce();
        });
        await until(() => texts().includes(RETURN_AFTER_CHANGE));
    }

    test("an observed change, then the handoff params removed: no ending, not even after they return", async () => {
        await observedChange();
        await rerenderAccount({});
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
        await rerenderAccount(handoffA());
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
    });

    test("an observed change, then a new handoff link: no ending", async () => {
        await observedChange();
        await rerenderAccount({
            ...handoffA(),
            desktop_account: computeDesktopAccountHint(ACCOUNT_B),
        });
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
    });

    test("A's ending is not shown to B, nor to A's next session", async () => {
        mockParams.current = handoffA();
        await mountSignedIn(ACCOUNT_A, { status: "active" });
        await press("account-subscription");
        await until(() => texts().includes(RETURN_AFTER_MANAGEMENT));
        harness.hcb.entitlements.set(ACCOUNT_B, { status: "active" });
        await switchBrowserAccount(harness, ACCOUNT_B);
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
        await switchBrowserAccount(harness, ACCOUNT_A);
        await until(() => has("account-signed-in"));
        // A's entitlement changes now: it belongs to no captured action.
        harness.hcb.entitlements.set(ACCOUNT_A, {
            status: "canceled_not_expired",
            expires_at: "2099-01-01T12:00:00Z",
        });
        await act(async () => {
            await harness.hosted().pollConduitsOnce();
        });
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
    });

    test("A's ending is not shown after A signs in again on the same page (a new logical session)", async () => {
        mockParams.current = handoffA();
        await mountSignedIn(ACCOUNT_A, { status: "active" });
        await press("account-subscription");
        await until(() => texts().includes(RETURN_AFTER_MANAGEMENT));
        // Same account, same link, the page stays mounted: only the
        // logical session changes.
        await switchBrowserAccount(harness, ACCOUNT_A);
        await settle(100);
        expect(has("account-signed-in")).toBe(true);
        expect(texts()).not.toContain(RETURN_AFTER_MANAGEMENT);
        harness.hcb.entitlements.set(ACCOUNT_A, {
            status: "canceled_not_expired",
            expires_at: "2099-01-01T12:00:00Z",
        });
        await act(async () => {
            await harness.hosted().pollConduitsOnce();
        });
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
    });

    test("an actual deletion's ending ends once anyone signs in again (its proof is no longer the latest)", async () => {
        await mountSignedIn(ACCOUNT_A);
        await openDeleteDialogAndConfirm();
        await until(() => texts().includes(RETURN_AFTER_CHANGE));
        await until(() => !has("account-delete-dialog"));
        harness.hcb.entitlements.set(ACCOUNT_A, { status: "inactive" });
        await switchBrowserAccount(harness, ACCOUNT_A);
        await until(() => has("account-signed-in"));
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
    });

    test("an actual deletion keeps its ending signed out, until its handoff link changes", async () => {
        await mountSignedIn(ACCOUNT_A);
        await openDeleteDialogAndConfirm();
        await until(() => harness.hcb.deletedAccounts.length > 0);
        await until(() => texts().includes(RETURN_AFTER_CHANGE));
        await until(() => !has("account-delete-dialog"));
        expect(harness.hosted().state.session).toBeNull();
        expect(texts()).toContain(en.ACCOUNT_DELETED_I18N.string);
        // A re-render with the same link keeps it.
        await rerenderAccount(handoffA());
        await settle(100);
        expect(texts()).toContain(RETURN_AFTER_CHANGE);
        // An ordinary visit never inherits it.
        await rerenderAccount({});
        await settle(100);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
    });
});

describe("owner-bound failures say only a safe, localized message (sentinel)", () => {
    const SENTINEL = "RawSentinel_acct_synthetic_7d21_server_detail";
    let consoleOutput: ReturnType<typeof captureConsole>;
    beforeEach(() => {
        consoleOutput = captureConsole();
    });
    afterEach(() => consoleOutput.restore());
    const noSentinelAnywhere = () => {
        expect(texts().join("\n")).not.toContain(SENTINEL);
        expect(consoleOutput.text()).not.toContain(SENTINEL);
    };

    test("Manage: HCB 503 while refreshing the session, then Retry opens A's portal", async () => {
        await mountSignedIn(ACCOUNT_A, { status: "active" });
        await expireAccessToken(ACCOUNT_A);
        harness.hcb.respond("POST /auth/refresh", () => ({
            status: 503,
            body: { error: { code: SENTINEL, message: SENTINEL } },
        }));
        await press("account-subscription");
        await until(() =>
            texts().includes(en.HOSTED_ACCOUNT_SESSION_UNAVAILABLE_I18N.string),
        );
        expect(mockOpenedUrls).toEqual([]);
        noSentinelAnywhere();
        harness.hcb.respond("POST /auth/refresh", () => null);
        await press("account-subscription");
        await until(() => mockOpenedUrls.length > 0);
        expect(mockOpenedUrls).toEqual([
            `https://billing.example.test/portal/${ACCOUNT_A}`,
        ]);
        noSentinelAnywhere();
    });

    test("Manage: the portal can't be created (HCB 500 with a raw body): billing message, Retry works", async () => {
        await mountSignedIn(ACCOUNT_A, { status: "active" });
        harness.hcb.respond("POST /v1/account/billing-portal", () => ({
            status: 500,
            body: { error: { code: SENTINEL, message: SENTINEL } },
        }));
        await press("account-subscription");
        await until(() =>
            texts().includes(
                en.HOSTED_ACCOUNT_BILLING_PORTAL_UNAVAILABLE_I18N.string,
            ),
        );
        expect(mockOpenedUrls).toEqual([]);
        noSentinelAnywhere();
        harness.hcb.respond("POST /v1/account/billing-portal", () => null);
        await press("account-subscription");
        await until(() => mockOpenedUrls.length > 0);
        noSentinelAnywhere();
    });

    test("delete: a store failure with a raw message shows the localized delete failure only", async () => {
        await mountSignedIn(ACCOUNT_A);
        harness.revenueCat.failNext("getCustomerInfo", new Error(SENTINEL));
        await openDeleteDialogAndConfirm();
        await until(() => has("account-delete-dialog-error"));
        expect(texts()).toContain(en.ACCOUNT_DELETE_FAILED_I18N.string);
        expect(harness.hcb.deletedAccounts).toEqual([]);
        noSentinelAnywhere();
        await press("account-delete-cancel");
        await until(() => !has("account-delete-dialog"));
    });
});

// The delete dialog's feedback (toast, W4 ending, inline failure) belongs
// to the owner whose DELETE completed: its session lineage and this page
// instance with its intent, rechecked when the dialog publishes it.
describe("delete feedback belongs to its page, intent and session", () => {
    const handoffA = () => ({
        from: "desktop",
        desktop_account: computeDesktopAccountHint(ACCOUNT_A),
    });
    /** The auth SDK sign-out (after the DELETE) waits until released. */
    function holdSdkSignOut() {
        const held = createDeferred<void>();
        const state = { started: false };
        const real = harness.auth.signOut.bind(harness.auth);
        harness.auth.signOut = async (options) => {
            state.started = true;
            await held.promise;
            await real(options);
        };
        return { held, state };
    }
    const deleteFailure = (sentinel = "synthetic failure") =>
        harness.hcb.respond("DELETE /v1/account", () => ({
            status: 500,
            body: { error: { code: "synthetic_failure", message: sentinel } },
        }));
    const feedback = () => ({
        toast: texts().includes(en.ACCOUNT_DELETED_I18N.string),
        ending: texts().includes(RETURN_AFTER_CHANGE),
        failure: texts().includes(en.ACCOUNT_DELETE_FAILED_I18N.string),
    });

    test.each([
        [
            "the handoff params are removed and restored",
            async () => {
                await rerenderAccount({});
                await rerenderAccount(handoffA());
            },
        ],
        [
            "the handoff link changes",
            async () =>
                rerenderAccount({
                    ...handoffA(),
                    desktop_account: computeDesktopAccountHint(ACCOUNT_B),
                }),
        ],
    ] as const)(
        "A deleted, then %s while A is signed out: no toast, no ending",
        async (_label, changeIntent) => {
            await mountSignedIn(ACCOUNT_A);
            const sdk = holdSdkSignOut();
            await openDeleteDialogAndConfirm();
            await until(() => sdk.state.started);
            expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
            await changeIntent();
            await act(async () => sdk.held.resolve());
            await until(() => !has("account-delete-dialog"));
            await settle(200);
            expect(feedback()).toEqual({
                toast: false,
                ending: false,
                failure: false,
            });
            expect(harness.hosted().currentSessionOwner()).toBeNull();
        },
    );

    test("A deleted, then the page is left while A is signed out: no toast", async () => {
        await mountSignedIn(ACCOUNT_A);
        const sdk = holdSdkSignOut();
        await openDeleteDialogAndConfirm();
        await until(() => sdk.state.started);
        const { Providers } = harness;
        await act(async () => {
            renderer!.update(<Providers>{null}</Providers>);
        });
        await act(async () => sdk.held.resolve());
        await until(() => !has("account-delete-dialog"));
        await settle(200);
        expect(feedback().toast).toBe(false);
    });

    test.each(["desktop handoff", "ordinary /account"] as const)(
        "%s: A's own deletion with a slow sign-out still says so on its page",
        async (visit) => {
            if (visit === "ordinary /account") mockParams.current = {};
            await mountSignedIn(ACCOUNT_A);
            const sdk = holdSdkSignOut();
            await openDeleteDialogAndConfirm();
            await until(() => sdk.state.started);
            await act(async () => sdk.held.resolve());
            await until(() => !has("account-delete-dialog"));
            expect(feedback()).toEqual({
                toast: true,
                ending: visit === "desktop handoff",
                failure: false,
            });
        },
    );

    test("HTTP 500 for the shown account: the failure inline, Retry deletes A", async () => {
        await mountSignedIn(ACCOUNT_A);
        deleteFailure();
        await openDeleteDialogAndConfirm();
        await until(() => has("account-delete-dialog-error"));
        expect(feedback().failure).toBe(true);
        expect(harness.hcb.deletedAccounts).toEqual([]);
        expect(harness.auth.signOuts).toEqual([]);
        harness.hcb.respond("DELETE /v1/account", () => null);
        await press("account-delete-confirm");
        await until(() => !has("account-delete-dialog"));
        expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
        expect(feedback()).toEqual({
            toast: true,
            ending: true,
            failure: false,
        });
    });

    test.each([
        ["ordinary /account", "B signs in", "http"],
        ["ordinary /account", "A signs in again", "http"],
        ["desktop handoff", "B signs in", "http"],
        ["ordinary /account", "B signs in", "network"],
    ] as const)(
        "%s: %s, then the held DELETE fails (%s): nothing for the new session",
        async (visit, change, failure) => {
            if (visit === "ordinary /account") mockParams.current = {};
            await mountSignedIn(ACCOUNT_A);
            const deleting = harness.hcb.hold("DELETE /v1/account");
            if (failure === "http") deleteFailure();
            else harness.hcb.failNetworkNext("DELETE /v1/account");
            await openDeleteDialogAndConfirm();
            await until(
                () => harness.hcb.requestsFor("DELETE /v1/account").length > 0,
            );
            const next = change === "B signs in" ? ACCOUNT_B : ACCOUNT_A;
            harness.hcb.entitlements.set(next, { status: "inactive" });
            await switchBrowserAccount(harness, next);
            const ownerAfter = harness.hosted().currentSessionOwner();
            await act(async () => deleting.resolve());
            await until(() => !has("account-delete-dialog"));
            await settle(200);
            expect(feedback()).toEqual({
                toast: false,
                ending: false,
                failure: false,
            });
            expect(harness.hosted().currentSessionOwner()).toEqual(ownerAfter);
            expect(harness.auth.signOuts).toEqual([]);
            expect(harness.revenueCat.appUserId).toBe(next);
        },
    );

    test("the page is left before the held DELETE fails: the dialog closes without a failure", async () => {
        mockParams.current = {};
        await mountSignedIn(ACCOUNT_A);
        const deleting = harness.hcb.hold("DELETE /v1/account");
        deleteFailure();
        await openDeleteDialogAndConfirm();
        await until(
            () => harness.hcb.requestsFor("DELETE /v1/account").length > 0,
        );
        const { Providers } = harness;
        await act(async () => {
            renderer!.update(<Providers>{null}</Providers>);
        });
        await act(async () => deleting.resolve());
        await until(() => !has("account-delete-dialog"));
        await settle(200);
        expect(feedback().failure).toBe(false);
        expect(harness.hosted().currentSessionOwner()?.accountId).toBe(
            ACCOUNT_A,
        );
    });

    test("a failure owned when it completed, but B signs in before the dialog publishes it: nothing shown", async () => {
        mockParams.current = {};
        await mountSignedIn(ACCOUNT_A);
        harness.hcb.entitlements.set(ACCOUNT_B, { status: "inactive" });
        let failed = false;
        harness.hcb.respond("DELETE /v1/account", () => {
            failed = true;
            return {
                status: 500,
                body: { error: { code: "synthetic_failure", message: "x" } },
            };
        });
        await press("account-delete");
        await settle(700);
        // Within the dialog's minimum pending time.
        await act(async () => {
            renderer!.root
                .findAll(
                    (node) =>
                        node.props.testID === "account-delete-confirm" &&
                        typeof node.props.onPress === "function",
                )[0]
                .props.onPress();
            for (let i = 0; i < 50 && !failed; i += 1) {
                await new Promise((resolve) => setTimeout(resolve, 2));
            }
            // The failure has completed for A (still the owner); the
            // dialog is still within its 400 ms minimum.
            await new Promise((resolve) => setTimeout(resolve, 40));
            expect(harness.hosted().currentSessionOwner()?.accountId).toBe(
                ACCOUNT_A,
            );
            harness.auth.nextAccountId = ACCOUNT_B;
            await harness.hosted().signIn("google");
        });
        await until(() => !has("account-delete-dialog"));
        await settle(200);
        expect(failed).toBe(true);
        expect(feedback().failure).toBe(false);
        expect(harness.hosted().currentSessionOwner()?.accountId).toBe(
            ACCOUNT_B,
        );
    });

    test("a raw server message reaches neither the screen nor any log", async () => {
        const SENTINEL = "RawSentinel_acct_synthetic_delete_9f02";
        const output = captureConsole();
        try {
            await mountSignedIn(ACCOUNT_A);
            deleteFailure(SENTINEL);
            await openDeleteDialogAndConfirm();
            await until(() => has("account-delete-dialog-error"));
            const leaked =
                texts().join("\n").includes(SENTINEL) ||
                output.text().includes(SENTINEL);
            expect(leaked).toBe(false);
        } finally {
            output.restore();
        }
    });
});

// A sign-out (or deletion) whose saved sign-in can't be removed: the
// signed-out Account page says so and offers Try again, which only
// retries that removal (no auth SDK sign-out, never another session).
describe("signed out, but the saved sign-in can't be removed", () => {
    const WARNING = en.HOSTED_SIGN_OUT_SAVED_SIGN_IN_KEPT_I18N.string;
    const failClear = () =>
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
    const retryBusy = () =>
        (renderer?.root.findAll(
            (node) =>
                node.props.testID === "hosted-sign-out-cleanup-retry" &&
                node.props.loading === true,
        ).length ?? 0) > 0;

    async function signOutFromConfirmation() {
        mockParams.current = {};
        await mountSignedIn(ACCOUNT_A);
        failClear();
        await press("account-signout");
        await settle(700);
        await press("account-signout-confirm");
        await until(() => !has("account-signout-dialog"));
        await until(() => texts().includes(WARNING));
        expect(has("account-signed-out")).toBe(true);
        expect(has("account-signout-dialog-error")).toBe(false);
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
    }

    test("ordinary sign-out confirmation: the dialog closes; the page warns; Try again removes it with no second sign-out", async () => {
        await signOutFromConfirmation();
        expect(harness.auth.signOuts).toHaveLength(1);
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !texts().includes(WARNING));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(1);
    });

    test("Try again is busy while it runs; a failure keeps the warning", async () => {
        await signOutFromConfirmation();
        const held = harness.storage.holdNext("session.clear");
        failClear();
        await press("hosted-sign-out-cleanup-retry");
        await until(retryBusy);
        await act(async () => held.resolve());
        await until(() => !retryBusy());
        expect(texts()).toContain(WARNING);
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
    });

    test("Try again held, then B signs in: the warning goes, B keeps memory, storage and store", async () => {
        await signOutFromConfirmation();
        const held = harness.storage.holdNext("session.clear");
        await press("hosted-sign-out-cleanup-retry");
        await until(retryBusy);
        harness.hcb.entitlements.set(ACCOUNT_B, { status: "inactive" });
        harness.auth.nextAccountId = ACCOUNT_B;
        let signingIn: Promise<HostedCommittedSignIn | void> =
            Promise.resolve();
        await act(async () => {
            signingIn = harness.hosted().signIn("google");
        });
        await until(() => has("account-signed-in"));
        expect(texts()).not.toContain(WARNING);
        await act(async () => held.resolve());
        await act(async () => {
            await signingIn;
        });
        await settle(200);
        expect(texts()).not.toContain(WARNING);
        expect(harness.hosted().currentSessionOwner()?.accountId).toBe(
            ACCOUNT_B,
        );
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_B);
        expect(harness.revenueCat.appUserId).toBe(ACCOUNT_B);
    });

    test("W3 Switch account: the signed-out page warns with Try again", async () => {
        mockParams.current = {
            from: "desktop",
            desktop_account: computeDesktopAccountHint(ACCOUNT_B),
        };
        await mountSignedIn(ACCOUNT_A);
        expect(has("desktop-handoff-mismatch")).toBe(true);
        failClear();
        await press("desktop-handoff-switch-account");
        await until(() => has("account-signed-out"));
        await until(() => texts().includes(WARNING));
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !texts().includes(WARNING));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(1);
    });

    test("deleted, but the saved sign-in can't be removed: Account deleted, the warning, and Try again never repeats the DELETE", async () => {
        await mountSignedIn(ACCOUNT_A);
        failClear();
        await openDeleteDialogAndConfirm();
        await until(() => !has("account-delete-dialog"));
        expect(texts()).toContain(en.ACCOUNT_DELETED_I18N.string);
        expect(texts()).not.toContain(en.ACCOUNT_DELETE_FAILED_I18N.string);
        await until(() => texts().includes(WARNING));
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !texts().includes(WARNING));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.hcb.requestsFor("DELETE /v1/account")).toHaveLength(1);
        expect(harness.auth.signOuts).toHaveLength(1);
    });
});

describe("after a deletion whose saved sign-in stays, a remounted page", () => {
    const WARNING = en.HOSTED_SIGN_OUT_SAVED_SIGN_IN_KEPT_I18N.string;
    test("still offers the cleanup, but never the toast or the Return to Conduit ending", async () => {
        await mountSignedIn(ACCOUNT_A);
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        await openDeleteDialogAndConfirm();
        await until(() => !has("account-delete-dialog"));
        expect(texts()).toContain(en.ACCOUNT_DELETED_I18N.string);
        expect(texts()).toContain(RETURN_AFTER_CHANGE);
        await until(() => texts().includes(WARNING));
        // Leave the route (its providers too) and come back.
        await act(async () => renderer?.unmount());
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
        await until(() => has("account-signed-out"));
        await until(() => texts().includes(WARNING));
        await settle(200);
        expect(texts()).not.toContain(en.ACCOUNT_DELETED_I18N.string);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
        await press("hosted-sign-out-cleanup-retry");
        await until(() => !texts().includes(WARNING));
        expect(await harness.storedSession()).toBeNull();
        expect(harness.hcb.requestsFor("DELETE /v1/account")).toHaveLength(1);
        expect(harness.auth.signOuts).toHaveLength(1);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
    });

    test("a DELETE completing after the page left: the next page offers the cleanup, not the deletion's feedback", async () => {
        await mountSignedIn(ACCOUNT_A);
        const deleting = harness.hcb.hold("DELETE /v1/account");
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        await openDeleteDialogAndConfirm();
        await until(
            () => harness.hcb.requestsFor("DELETE /v1/account").length > 0,
        );
        const { Providers } = harness;
        await act(async () => renderer!.update(<Providers>{null}</Providers>));
        await act(async () => deleting.resolve());
        await settle(300);
        await act(async () => {
            renderer!.update(
                <Providers>
                    <HostedAccountIdentityProvider value={DANA}>
                        <AccountScreen />
                    </HostedAccountIdentityProvider>
                </Providers>,
            );
        });
        await until(() => has("account-signed-out"));
        await until(() => texts().includes(WARNING));
        await settle(200);
        expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
        expect(texts()).not.toContain(en.ACCOUNT_DELETED_I18N.string);
        expect(texts()).not.toContain(RETURN_AFTER_CHANGE);
    });
});
