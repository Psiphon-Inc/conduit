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

import HostedSetupRoute from "@/src/app/(app)/hosted-setup";
import { createInitialHostedExperienceState } from "@/src/hosted/experience/stateMachine";
import type { HostedExperienceState } from "@/src/hosted/experience/types";
import type { HostedPlanOption } from "@/src/hosted/planUtils";
import translationEN from "@/src/i18n/locales/en/translation.json";

// The route against faked owners: no auth SDK, store, hosted API or
// navigation is touched. Covers the S3 screen each state shows and the
// actions that leave or retry setup.
const mockRouter = {
    back: jest.fn(),
    canGoBack: jest.fn(() => true),
    replace: jest.fn(),
    push: jest.fn(),
    dismissAll: jest.fn(),
    dismissTo: jest.fn(),
};
const mockParams: {
    intent?: string;
    from?: string;
    desktop_account?: string;
    desktop_return?: string;
} = {};
jest.mock("expo-router", () => ({
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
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
jest.mock("expo-network", () => ({
    useNetworkState: () => ({ isConnected: true, isInternetReachable: true }),
}));
jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));
jest.mock("@/src/hosted/config", () => ({
    readHostedRuntimeConfig: () => ({
        baseUrl: "https://hcb.example.test",
        defaultProvider: "google",
        revenueCatPublicKeys: { ios: "appl_x", android: "goog_x" },
        devSimulatedDataEnabled: false,
    }),
}));
jest.mock("@/src/hosted/auth/clerk", () => ({
    readHostedClerkPublishableKey: () => "pk_test_lab",
}));
jest.mock("@/src/hosted/revenuecatClient", () => ({
    resolveRevenueCatApiKey: () => "key",
}));
jest.mock("@/src/hosted/revenuecatContext", () => ({
    useRevenueCatContext: () => ({ getOfferings: jest.fn() }),
}));
jest.mock("@/src/telemetry/clientEvents", () => ({
    recordVisibleClientError: jest.fn(),
}));

const PLAN: HostedPlanOption = {
    key: "yearly",
    package: {} as HostedPlanOption["package"],
    title: "Friends & Family · Yearly",
    features: ["Private connections for up to 99 trusted friends and family"],
    priceText: "$99.99",
    badge: "Recommended",
    sortOrder: 0,
    matchedPlanId: "yearly",
    isGenericFallback: false,
};
jest.mock("@/src/hosted/planCatalogQueries", () => ({
    useHostedPlanOptionsQuery: () => ({
        data: {
            options: [mockPlan()],
            blockingError: null,
            offeringIdentifier: "default",
        },
        error: null,
        isPending: false,
        isSuccess: true,
        refetch: jest.fn(),
    }),
}));
function mockPlan() {
    return PLAN;
}

let mockState: HostedExperienceState = createInitialHostedExperienceState();
let mockLastAuthProvider: string | null = null;
const mockActions = {
    signIn: jest.fn(async () => {}),
    startEmailCodeSignIn: jest.fn(async () => {}),
    completeEmailCodeSignIn: jest.fn(async () => {}),
    signOut: jest.fn(async () => {}),
    deleteAccount: jest.fn(async () => {}),
    pollConduitsOnce: jest.fn(async () => {}),
    refreshSessionIfNeeded: jest.fn(),
    refreshSession: jest.fn(),
    restorePurchases: jest.fn(async () => {}),
    purchasePackage: jest.fn(async () => {}),
    updateAccountAlias: jest.fn(),
};
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceState: () => mockState,
    useHostedExperienceInitialSessionResolved: () => true,
    useHostedExperienceRevenueCatNativeActionPending: () => false,
    useHostedExperienceLastAuthProvider: () => mockLastAuthProvider,
    useHostedExperienceActions: () => mockActions,
}));
jest.mock("@/src/hosted/experience/context", () => ({
    useHostedExperienceContext: () => ({ authReadiness: { status: "ready" } }),
}));

const SIGNED_IN: Partial<HostedExperienceState> = {
    authPhase: "authenticated",
    session: {
        accountId: "acc_1",
        accessToken: "token",
        accessTokenExpiresAtMs: 1,
        refreshToken: "refresh",
        refreshTokenExpiresAtMs: 2,
        personalPairingWrapperBaseUrl: null,
        accountProfile: null,
    },
    conduitsSnapshot: { entitlement: { status: "inactive" }, conduits: [] },
};

const mounted: { renderer: ReactTestRenderer; client: QueryClient }[] = [];

async function renderRoute(state: Partial<HostedExperienceState> = {}) {
    mockState = { ...createInitialHostedExperienceState(), ...state };
    const i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    const client = new QueryClient({
        defaultOptions: {
            // No gc timers, so nothing outlives the test.
            queries: { retry: false, gcTime: Infinity },
            mutations: { retry: false, gcTime: Infinity },
        },
    });
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <I18nextProvider i18n={i18n}>
                    <HostedSetupRoute />
                </I18nextProvider>
            </QueryClientProvider>,
        );
    });
    mounted.push({ renderer, client });
    return renderer;
}

function texts(renderer: ReactTestRenderer): string[] {
    return renderer.root
        .findAllByType(Text)
        .map((text) => [text.props.children].flat().join(""));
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

/**
 * `hosted-setup-ready` is the real, laid-out container of the interactive
 * screen (it holds `childTestID`), never an empty 1×1 marker that Android's
 * hierarchy can drop (seen in a device run of `hosted/setup.yaml`).
 */
function expectReadyContainer(
    renderer: ReactTestRenderer,
    childTestID: string,
) {
    const ready = renderer.root.findAll(
        (node) =>
            node.props.testID === "hosted-setup-ready" &&
            typeof node.type === "string",
    );
    expect(ready).toHaveLength(1);
    const style = [ready[0].props.style]
        .flat()
        .reduce((merged, part) => ({ ...merged, ...part }), {});
    expect(style).toMatchObject({ flex: 1 });
    expect(style.width).toBeUndefined();
    expect(style.position).toBeUndefined();
    expect(ready[0].props.pointerEvents).toBeUndefined();
    expect(ready[0].props.collapsable).toBe(false);
    expect(
        ready[0].findAll((node) => node.props.testID === childTestID),
    ).not.toHaveLength(0);
}

const originalOs = Platform.OS;
beforeEach(() => {
    jest.clearAllMocks();
    mockParams.intent = undefined;
    mockParams.from = undefined;
    mockParams.desktop_account = undefined;
    mockParams.desktop_return = undefined;
    mockActions.refreshSessionIfNeeded.mockImplementation(
        async () => mockState.session,
    );
    mockLastAuthProvider = null;
    mockRouter.canGoBack.mockReturnValue(true);
    Platform.OS = "android";
});
afterEach(async () => {
    Platform.OS = originalOs;
    await act(async () => {
        for (const { renderer, client } of mounted.splice(0)) {
            renderer.unmount();
            client.clear();
        }
    });
});

describe("hosted-setup route (Figma S3)", () => {
    it("signed out: S3 sign in, step 1 of 2, no promotional hero; × goes back", async () => {
        const route = await renderRoute();
        expect(texts(route)).toEqual(
            expect.arrayContaining([
                "Step 1 of 2",
                "Set up Conduit Cloud",
                "Sign in with Google",
                translationEN.CLOUD_SETUP_PRIVACY_NOTE_I18N.string,
            ]),
        );
        expectReadyContainer(route, "signin-google");
        expect(
            route.root.findAllByProps({ testID: "hosted-setup-promotion" }),
        ).toHaveLength(0);
        await press(route, "signin-google");
        expect(mockActions.signIn).toHaveBeenCalledWith("google");
        await press(route, "hosted-setup-close");
        expect(mockRouter.back).toHaveBeenCalledTimes(1);
    });

    it("× without history replaces with Home", async () => {
        mockRouter.canGoBack.mockReturnValue(false);
        const route = await renderRoute();
        await press(route, "hosted-setup-close");
        expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
    });

    it("a returning sign-in keeps its copy without the setup step pill", async () => {
        mockLastAuthProvider = "google";
        const route = await renderRoute();
        expect(texts(route)).toContain(
            translationEN.HOSTED_ONBOARDING_SIGN_IN_RETURNING_HEADLINE_I18N
                .string,
        );
        expect(texts(route)).not.toContain("Step 1 of 2");
    });

    it("signed in without a plan: Choose a plan, step 2 of 2", async () => {
        const route = await renderRoute(SIGNED_IN);
        expectReadyContainer(route, "hosted-purchase");
        expect(texts(route)).toEqual(
            expect.arrayContaining([
                "Step 2 of 2",
                "Choose a plan",
                "Friends & Family · Yearly",
                "$99.99",
                "/ year",
                "Continue",
                "Restore purchases",
            ]),
        );
        expect(
            route.root
                .findAllByProps({ testID: "plan-yearly" })
                .some((node) => node.props.accessibilityState?.checked),
        ).toBe(true);
    });

    it("a cancelled store purchase returns to the plan with the S3 5b notice", async () => {
        mockActions.purchasePackage.mockRejectedValueOnce(
            new Error("Purchase was cancelled."),
        );
        const route = await renderRoute(SIGNED_IN);
        await press(route, "hosted-purchase");
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(mockActions.purchasePackage).toHaveBeenCalledWith(PLAN.package);
        expect(texts(route)).toContain(
            "Purchase cancelled. You haven’t been charged.",
        );
        expect(texts(route).some((text) => text.startsWith("Error:"))).toBe(
            false,
        );
    });

    it("renewal shows the plan without the setup step pill", async () => {
        mockParams.intent = "renew";
        const route = await renderRoute({
            ...SIGNED_IN,
            entitlementSnapshot: "canceled_not_expired",
            stationPhase: "active",
            conduitsSnapshot: {
                entitlement: { status: "canceled_not_expired" },
                conduits: [
                    { conduit_id: "c", proxy_id: "p", status: "active" },
                ],
            },
        });
        expect(texts(route)).toContain("Choose a plan");
        expect(texts(route)).not.toContain("Step 2 of 2");
    });

    it("provisioning: Setting up (S3 5c) without ×; Go to Home switches to the Home tab", async () => {
        const route = await renderRoute({
            ...SIGNED_IN,
            entitlementSnapshot: "active",
            stationPhase: "provisioning",
            conduitsSnapshot: {
                entitlement: { status: "active" },
                conduits: [
                    { conduit_id: "c", proxy_id: "p", status: "provisioning" },
                ],
            },
        });
        expect(texts(route)).toContain("Setting up your Cloud station…");
        // Not the interactive setup screen: no ready container (as before).
        expect(
            route.root.findAllByProps({ testID: "hosted-setup-ready" }),
        ).toHaveLength(0);
        expect(
            route.root.findAllByProps({ testID: "hosted-setup-close" }),
        ).toHaveLength(0);
        await press(route, "hosted-setup-go-home");
        expect(mockRouter.dismissAll).toHaveBeenCalledTimes(1);
    });

    it("needs attention keeps its actions in the setup frame", async () => {
        const route = await renderRoute({
            ...SIGNED_IN,
            entitlementSnapshot: "active",
            stationPhase: "suspended",
            conduitsSnapshot: {
                entitlement: { status: "active" },
                conduits: [
                    { conduit_id: "c", proxy_id: "p", status: "suspended" },
                ],
            },
        });
        expect(texts(route)).toEqual(
            expect.arrayContaining([
                translationEN.HOSTED_ONBOARDING_NEEDS_ATTENTION_HEADLINE_I18N
                    .string,
                translationEN.CONTINUE_RETRY_INFRA_CHECK_I18N.string,
                "Restore purchases",
            ]),
        );
        expect(
            route.root.findAllByProps({ testID: "hosted-setup-close" }),
        ).not.toHaveLength(0);
    });
});

// W3/W4 desktop handoff. Hints are SHA-256("conduit-desktop-account:" + ID)
// prefixes of the synthetic IDs, computed independently.
const HINT_ACC_1 = "427466339074745b";
const HINT_ACC_2 = "9c54c0bd50d2096f";
const ACTIVE: Partial<HostedExperienceState> = {
    ...SIGNED_IN,
    entitlementSnapshot: "active",
    stationPhase: "active",
    conduitsSnapshot: {
        entitlement: { status: "active" },
        conduits: [{ conduit_id: "c", proxy_id: "p", status: "active" }],
    },
};

function fromDesktop(hint: string | undefined) {
    mockParams.from = "desktop";
    mockParams.desktop_account = hint;
}

describe("hosted-setup desktop handoff (W3/W4)", () => {
    it("ordinary visits ignore an account hint and keep the normal plan step", async () => {
        mockParams.desktop_account = HINT_ACC_2;
        const route = await renderRoute(SIGNED_IN);
        expect(texts(route)).toContain("Choose a plan");
        expect(
            route.root.findAllByProps({ testID: "hosted-plan-account" }),
        ).toHaveLength(0);
        expect(
            route.root.findAllByProps({ testID: "desktop-handoff-mismatch" }),
        ).toHaveLength(0);
    });

    it("ordinary active visits still go Home", async () => {
        await renderRoute(ACTIVE);
        expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
    });

    it.each([undefined, "", "XYZ", HINT_ACC_1.toUpperCase()])(
        "from=desktop with hint %p stops at the invalid handoff, even signed out",
        async (hint) => {
            fromDesktop(hint);
            for (const state of [{}, SIGNED_IN]) {
                const route = await renderRoute(state);
                expect(texts(route)).toEqual(
                    expect.arrayContaining([
                        translationEN.DESKTOP_HANDOFF_INVALID_TITLE_I18N.string,
                        translationEN.DESKTOP_HANDOFF_INVALID_BODY_I18N.string,
                    ]),
                );
                expect(
                    route.root.findAllByProps({ testID: "hosted-purchase" }),
                ).toHaveLength(0);
            }
        },
    );

    it("signed out: the existing sign-in, with the handoff kept for the check", async () => {
        fromDesktop(HINT_ACC_1);
        const route = await renderRoute();
        expect(texts(route)).toContain("Sign in with Google");
        expect(mockRouter.replace).not.toHaveBeenCalled();
    });

    it("match without a subscription: plan step showing the account it buys for", async () => {
        fromDesktop(HINT_ACC_1);
        const route = await renderRoute(SIGNED_IN);
        expect(texts(route)).toEqual(
            expect.arrayContaining([
                "Choose a plan",
                translationEN.DESKTOP_HANDOFF_BUYING_FOR_THIS_BROWSER_I18N
                    .string,
            ]),
        );
    });

    it("match: rechecks the account right before buying", async () => {
        fromDesktop(HINT_ACC_1);
        const route = await renderRoute(SIGNED_IN);
        await press(route, "hosted-purchase");
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(mockActions.refreshSessionIfNeeded).toHaveBeenCalled();
        expect(mockActions.purchasePackage).toHaveBeenCalledWith(PLAN.package);
    });

    it("a browser account change found at purchase time pauses the handoff without buying", async () => {
        fromDesktop(HINT_ACC_1);
        mockActions.refreshSessionIfNeeded.mockImplementation(async () => ({
            ...SIGNED_IN.session!,
            accountId: "acc_2",
        }));
        const route = await renderRoute(SIGNED_IN);
        await press(route, "hosted-purchase");
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(mockActions.purchasePackage).not.toHaveBeenCalled();
        expect(texts(route)).toContain(
            translationEN.DESKTOP_HANDOFF_MISMATCH_BODY_I18N.string,
        );
    });

    it("mismatch pauses with Switch account (sign out in place) and Cancel", async () => {
        fromDesktop(HINT_ACC_2);
        const route = await renderRoute(SIGNED_IN);
        expect(texts(route)).toEqual(
            expect.arrayContaining([
                translationEN.DESKTOP_HANDOFF_MISMATCH_TITLE_I18N.string,
                translationEN.DESKTOP_HANDOFF_MISMATCH_BODY_I18N.string,
            ]),
        );
        expect(
            route.root.findAllByProps({ testID: "hosted-purchase" }),
        ).toHaveLength(0);
        await press(route, "desktop-handoff-switch-account");
        expect(mockActions.signOut).toHaveBeenCalledWith({ stayOnPage: true });
        await press(route, "desktop-handoff-cancel");
        expect(mockRouter.dismissAll).toHaveBeenCalled();
    });

    it("already subscribed: the status step (never Home) with Manage subscription", async () => {
        fromDesktop(HINT_ACC_1);
        const route = await renderRoute(ACTIVE);
        expect(texts(route)).toEqual(
            expect.arrayContaining([
                translationEN.DESKTOP_HANDOFF_ACTIVE_TITLE_I18N.string,
                translationEN.DESKTOP_HANDOFF_ACTIVE_BODY_I18N.string,
            ]),
        );
        expect(mockRouter.replace).not.toHaveBeenCalled();
        await press(route, "desktop-handoff-manage");
        expect(mockRouter.push).toHaveBeenCalledWith({
            pathname: "/(app)/account",
            params: { from: "desktop", desktop_account: HINT_ACC_1 },
        });
    });

    it("setting up after a desktop purchase says to return to Conduit", async () => {
        fromDesktop(HINT_ACC_1);
        const route = await renderRoute({
            ...ACTIVE,
            stationPhase: "provisioning",
            conduitsSnapshot: {
                entitlement: { status: "active" },
                conduits: [
                    { conduit_id: "c", proxy_id: "p", status: "provisioning" },
                ],
            },
        });
        expect(texts(route)).toContain(
            translationEN.DESKTOP_HANDOFF_RETURN_AFTER_PURCHASE_I18N.string,
        );
    });

    it("Account's signed-out handoff returns to Account after a matching sign-in", async () => {
        fromDesktop(HINT_ACC_1);
        mockParams.desktop_return = "account";
        await renderRoute(SIGNED_IN);
        expect(mockRouter.replace).toHaveBeenCalledWith({
            pathname: "/(app)/account",
            params: { from: "desktop", desktop_account: HINT_ACC_1 },
        });
    });

    it("desktop_return goes nowhere else and never for a mismatch", async () => {
        fromDesktop(HINT_ACC_2);
        mockParams.desktop_return = "account";
        await renderRoute(SIGNED_IN);
        expect(mockRouter.replace).not.toHaveBeenCalled();
        mockParams.desktop_account = HINT_ACC_1;
        mockParams.desktop_return = "https://example.com/";
        await renderRoute(SIGNED_IN);
        expect(mockRouter.replace).not.toHaveBeenCalled();
    });
});
