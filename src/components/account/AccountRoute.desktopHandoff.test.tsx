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
import { Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import AccountScreen from "@/src/app/(app)/account";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    type HostedAccountIdentity,
    HostedAccountIdentityProvider,
} from "@/src/hosted/auth/accountIdentity";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

// The /account route (gate + page) in a W3/W4 desktop handoff against
// recorded fakes: no network, SDK or real navigation. Synthetic IDs; the
// hints are SHA-256("conduit-desktop-account:" + ID) prefixes computed
// independently.
const ACCOUNT_A = "acct_synthetic_desktop_a";
const HINT_A = "b5992c4b7552984b";
const HINT_B = "32b6d0af7d6bb1aa";

const mockParams: { current: Record<string, string | undefined> } = {
    current: {},
};
const mockState: { current: Record<string, unknown> } = { current: {} };
const mockActions = {
    signIn: jest.fn(),
    signOut: jest.fn(async () => {}),
    deleteAccount: jest.fn(async () => {}),
    refreshSessionIfNeeded: jest.fn(async () => ({
        accountId: ACCOUNT_A,
        accessToken: "token-synthetic",
    })),
    restorePurchases: jest.fn(async () => {}),
    pollConduitsOnce: jest.fn(async () => {}),
};
const mockRevenueCat = {
    customerInfo: null,
    refreshCustomerInfo: jest.fn(async () => null),
};
const mockPortal = jest.fn(async () => ({ url: "https://billing.test/p" }));
const mockRouter = { push: jest.fn(), replace: jest.fn() };

jest.mock("expo-router", () => ({
    useLocalSearchParams: () => mockParams.current,
    useRouter: () => mockRouter,
    usePathname: () => "/account",
    router: { canGoBack: () => true, back: jest.fn(), replace: jest.fn() },
}));
jest.mock("@/src/layout/NavigationScroll", () => ({
    useNavigationScroll: () => ({}),
}));
jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    SafeAreaInsetsContext: jest.requireActual("react").createContext(null),
}));
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceState: () => mockState.current,
    useHostedExperienceActions: () => mockActions,
    useHostedExperienceLastAuthProvider: () => "google",
}));
jest.mock("@/src/hosted/experience/context", () => ({
    useHostedExperienceContext: () => ({
        authReadiness: { status: "ready" },
    }),
}));
jest.mock("@/src/hosted/revenuecatContext", () => ({
    useRevenueCatContext: () => mockRevenueCat,
}));
jest.mock("@/src/hosted/apiClient", () => ({
    createHostedApiClient: () => ({
        createBillingPortalSession: mockPortal,
    }),
}));
jest.mock("@/src/hosted/config", () => ({
    readHostedRuntimeConfig: () => ({ baseUrl: "https://hosted.test" }),
}));
jest.mock("expo-linking", () => ({ openURL: jest.fn(async () => true) }));
const Linking = jest.requireMock("expo-linking") as { openURL: jest.Mock };

const signedIn = (status: string, accountId = ACCOUNT_A) => ({
    authPhase: "authenticated",
    session: { accountId, accessToken: "token-synthetic" },
    authError: null,
    entitlementSnapshot: status,
    conduitsSnapshot: {
        conduits: [],
        entitlement: { status, expires_at: "2099-01-01T12:00:00Z" },
    },
});
const signedOut = {
    authPhase: "signed_out",
    session: null,
    authError: null,
    entitlementSnapshot: "inactive",
    conduitsSnapshot: null,
};
const DANA: HostedAccountIdentity = {
    email: "dana@example.com",
    linkedProviders: ["google"],
};

const platform = Platform.OS;
beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    mockParams.current = { from: "desktop", desktop_account: HINT_A };
});
afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(Platform, "OS", {
        value: platform,
        configurable: true,
    });
});

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));
const exists = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll((node) => node.props.testID === testID).length > 0;
const press = (renderer: ReactTestRenderer, testID: string) =>
    act(async () =>
        renderer.root
            .findAll(
                (node) =>
                    node.props.testID === testID &&
                    typeof node.props.onPress === "function",
            )[0]
            .props.onPress(),
    );
async function advance(ms: number) {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

/** Mutations chain through timers and microtasks. */
async function settle() {
    for (let step = 0; step < 6; step++) await advance(200);
}

async function mountRoute() {
    const client = new QueryClient({
        defaultOptions: { mutations: { retry: false } },
    });
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <HostedAccountIdentityProvider value={DANA}>
                    <ToastProvider>
                        <ModalProvider>
                            <AccountScreen />
                            <ModalHost />
                        </ModalProvider>
                    </ToastProvider>
                </HostedAccountIdentityProvider>
            </QueryClientProvider>,
        );
    });
    const mounted = renderer!;
    return {
        renderer: mounted,
        dispose: async () => {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

test("ordinary /account ignores a hint without from=desktop", async () => {
    mockParams.current = { desktop_account: HINT_B };
    mockState.current = signedIn("active");
    const page = await mountRoute();
    try {
        expect(exists(page.renderer, "account-signed-in")).toBe(true);
        expect(exists(page.renderer, "desktop-handoff-mismatch")).toBe(false);
        await press(page.renderer, "account-subscription");
        await settle();
        // Ordinary: only the billing portal's own session read, no recheck.
        expect(mockActions.refreshSessionIfNeeded).toHaveBeenCalledTimes(1);
        expect(Linking.openURL).toHaveBeenCalledWith("https://billing.test/p");
        expect(texts(page.renderer)).not.toContain(
            en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string,
        );
    } finally {
        await page.dispose();
    }
});

test("a malformed hint stops at the invalid handoff", async () => {
    mockParams.current = { from: "desktop", desktop_account: "nothex" };
    mockState.current = signedIn("active");
    const page = await mountRoute();
    try {
        expect(texts(page.renderer)).toContain(
            en.DESKTOP_HANDOFF_INVALID_BODY_I18N.string,
        );
        expect(exists(page.renderer, "account-signed-in")).toBe(false);
    } finally {
        await page.dispose();
    }
});

test("mismatch pauses the handoff, shows the masked browser account, Switch/Cancel", async () => {
    mockParams.current = { from: "desktop", desktop_account: HINT_B };
    mockState.current = signedIn("active");
    const page = await mountRoute();
    try {
        expect(texts(page.renderer)).toEqual(
            expect.arrayContaining([
                en.DESKTOP_HANDOFF_MISMATCH_BODY_I18N.string,
                "Signed in on this browser as d•••@example.com",
            ]),
        );
        expect(texts(page.renderer).join(" ")).not.toContain(
            "dana@example.com",
        );
        expect(exists(page.renderer, "account-subscription")).toBe(false);
        await press(page.renderer, "desktop-handoff-switch-account");
        expect(mockActions.signOut).toHaveBeenCalledWith({ stayOnPage: true });
        await press(page.renderer, "desktop-handoff-cancel");
        expect(mockRouter.replace).toHaveBeenCalledWith("/(app)/account");
    } finally {
        await page.dispose();
    }
});

test("match: Manage rechecks the account, opens billing, then says return to Conduit", async () => {
    mockState.current = signedIn("active");
    const page = await mountRoute();
    try {
        await press(page.renderer, "account-subscription");
        await settle();
        expect(mockActions.refreshSessionIfNeeded).toHaveBeenCalled();
        expect(Linking.openURL).toHaveBeenCalledWith("https://billing.test/p");
        expect(texts(page.renderer)).toContain(
            en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string,
        );
    } finally {
        await page.dispose();
    }
});

test("the browser account changed before Manage: no billing, the handoff pauses", async () => {
    mockState.current = signedIn("active");
    mockActions.refreshSessionIfNeeded.mockResolvedValueOnce({
        accountId: "acct_synthetic_browser_b",
        accessToken: "token-synthetic-b",
    });
    const page = await mountRoute();
    try {
        await press(page.renderer, "account-subscription");
        await settle();
        expect(mockPortal).not.toHaveBeenCalled();
        expect(Linking.openURL).not.toHaveBeenCalled();
        expect(exists(page.renderer, "desktop-handoff-mismatch")).toBe(true);
    } finally {
        await page.dispose();
    }
});

test("renew from the desktop keeps the handoff on setup", async () => {
    Object.defineProperty(Platform, "OS", {
        value: "android",
        configurable: true,
    });
    mockState.current = signedIn("canceled_not_expired");
    const page = await mountRoute();
    try {
        await press(page.renderer, "account-renew");
        await settle();
        expect(mockRouter.push).toHaveBeenCalledWith({
            pathname: "/(app)/hosted-setup",
            params: {
                intent: "renew",
                from: "desktop",
                desktop_account: HINT_A,
            },
        });
    } finally {
        await page.dispose();
    }
});

test("signed out: sign in on setup keeps the handoff and returns to Account", async () => {
    mockState.current = signedOut;
    const page = await mountRoute();
    try {
        await press(page.renderer, "account-signin");
        expect(mockRouter.push).toHaveBeenCalledWith({
            pathname: "/(app)/hosted-setup",
            params: {
                from: "desktop",
                desktop_account: HINT_A,
                desktop_return: "account",
            },
        });
    } finally {
        await page.dispose();
    }
});

test("delete from the desktop stays on the page and says return to Conduit", async () => {
    mockState.current = signedIn("inactive");
    mockActions.deleteAccount.mockImplementationOnce(async () => {
        mockState.current = signedOut;
    });
    const page = await mountRoute();
    try {
        await press(page.renderer, "account-delete");
        await advance(150);
        await advance(500);
        await press(page.renderer, "account-delete-confirm");
        await advance(500);
        await advance(500);
        expect(mockActions.deleteAccount).toHaveBeenCalledWith({
            stayOnPage: true,
        });
        expect(texts(page.renderer)).toContain(
            en.DESKTOP_HANDOFF_RETURN_AFTER_CHANGE_I18N.string,
        );
    } finally {
        await page.dispose();
    }
});
