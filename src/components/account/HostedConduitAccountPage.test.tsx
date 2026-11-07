import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { HostedConduitAccountPage } from "@/src/components/HostedConduitAccountPage";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    type HostedAccountIdentity,
    HostedAccountIdentityProvider,
} from "@/src/hosted/auth/accountIdentity";
import { HostedAuthServiceError } from "@/src/hosted/auth/types";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

// Route-container boundaries: hosted experience, RevenueCat, API client,
// linking and routing are recorded fakes; no network or SDK is involved.
const mockState: { current: Record<string, unknown> } = { current: {} };
const mockActions = {
    signIn: jest.fn(),
    signOut: jest.fn(async () => {}),
    deleteAccount: jest.fn(
        async (_options: { operation: unknown }): Promise<unknown> => ({
            _tag: "err" as const,
            error: { _tag: "HostedAccountChangedError" },
        }),
    ),
    refreshSessionIfNeeded: jest.fn(async () => ({ accessToken: "token" })),
    requireSessionForAccount: jest.fn(
        async (operation: { accountId: string }) => ({
            _tag: "ok" as const,
            value: { accountId: operation.accountId, accessToken: "token" },
        }),
    ),
    currentSessionOwner: () => {
        const session = mockState.current.session as
            | { accountId: string }
            | null
            | undefined;
        return session ? { accountId: session.accountId, generation: 1 } : null;
    },
    restorePurchases: jest.fn(async () => {}),
    pollConduitsOnce: jest.fn(async () => {}),
};
const mockRevenueCat: {
    customerInfo: unknown;
    refreshCustomerInfoForAccount: jest.Mock<Promise<unknown>, []>;
} = {
    customerInfo: null,
    refreshCustomerInfoForAccount: jest.fn(async () => ({
        _tag: "ok" as const,
        value: mockRevenueCat.customerInfo,
    })),
};
const mockPortal = jest.fn(async () => ({ url: "https://billing.test/p" }));
const mockPush = jest.fn();
const mockLastAuthProvider: { current: "google" | "apple" | null } = {
    current: "google",
};
const mockE2E = { current: false };

jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceState: () => mockState.current,
    useHostedExperienceActions: () => mockActions,
    useHostedExperienceLastAuthProvider: () => mockLastAuthProvider.current,
}));
jest.mock("@/src/common/e2e", () => ({
    ...jest.requireActual("@/src/common/e2e"),
    isE2E: () => mockE2E.current,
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
    ...jest.requireActual("@/src/hosted/apiClient"),
    createHostedApiClient: () => ({
        createBillingPortalSession: mockPortal,
    }),
}));
jest.mock("@/src/hosted/config", () => ({
    readHostedRuntimeConfig: () => ({ baseUrl: "https://hosted.test" }),
}));
jest.mock("expo-linking", () => ({ openURL: jest.fn(async () => true) }));
jest.mock("expo-router", () => ({
    useRouter: () => ({ push: mockPush }),
    router: { canGoBack: () => true, back: jest.fn(), replace: jest.fn() },
}));
const Linking = jest.requireMock("expo-linking") as { openURL: jest.Mock };

const SESSION = { accountId: "acct-1", accessToken: "token" };
const signedInState = (status: string) => ({
    authPhase: "authenticated",
    session: SESSION,
    authError: null,
    entitlementSnapshot: status,
    conduitsSnapshot: {
        conduits: [],
        entitlement: { status, expires_at: "2099-01-01T12:00:00Z" },
    },
});
const signedOutState = (
    authPhase: string,
    authError: string | null = null,
) => ({
    authPhase,
    session: null,
    authError,
    entitlementSnapshot: "inactive",
    conduitsSnapshot: null,
});

const platform = Platform.OS;
function setPlatform(value: typeof Platform.OS) {
    Object.defineProperty(Platform, "OS", { value, configurable: true });
}

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockRevenueCat.customerInfo = null;
    mockLastAuthProvider.current = "google";
    mockE2E.current = false;
});
afterEach(() => {
    jest.useRealTimers();
    setPlatform(platform);
});

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));
const exists = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll((node) => node.props.testID === testID).length > 0;
const pressable = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            node.props.accessibilityRole === "button" &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];

async function advance(ms: number) {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

/** Mutations and the 400ms minimum chain timers through microtasks. */
async function settle() {
    for (let step = 0; step < 6; step++) await advance(200);
}

type Identity = HostedAccountIdentity | null;
const ALEX: Identity = {
    email: "alex@example.com",
    linkedProviders: ["google"],
};

async function mountPage(identity: Identity = ALEX) {
    const client = new QueryClient({
        defaultOptions: { mutations: { retry: false } },
    });
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <HostedAccountIdentityProvider value={identity}>
                    <ToastProvider>
                        <ModalProvider>
                            <HostedConduitAccountPage />
                            <ModalHost />
                        </ModalProvider>
                    </ToastProvider>
                </HostedAccountIdentityProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("Account page did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        dispose: async () => {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

test("signed-in gating: only an authenticated session shows the signed-in page", async () => {
    for (const [state, signedIn] of [
        [signedInState("active"), true],
        [signedOutState("authenticating"), false],
        [signedOutState("auth_error", "Sign-in did not complete."), false],
        [signedOutState("signed_out"), false],
        [{ ...signedInState("active"), session: null }, false],
    ] as const) {
        mockState.current = state;
        const page = await mountPage();
        try {
            expect(exists(page.renderer, "account-signed-in")).toBe(signedIn);
            expect(exists(page.renderer, "account-signed-out")).toBe(!signedIn);
            if (signedIn)
                expect(texts(page.renderer)).toContain(
                    "Renews January 1, 2099",
                );
        } finally {
            await page.dispose();
        }
    }
});

test("identity row: email with its method, else the remembered provider (release) or Signed in", async () => {
    mockState.current = signedInState("active");
    const cases: {
        name: string;
        identity: Identity;
        lastProvider: "google" | "apple" | null;
        e2e: boolean;
        heading: string;
        label: string;
        secondary: string | null;
    }[] = [
        {
            name: "SDK email",
            identity: ALEX,
            lastProvider: "google",
            e2e: false,
            heading: "Signed in as",
            label: "alex@example.com",
            secondary: "Signed in with Google",
        },
        {
            name: "no SDK user, remembered Apple (release)",
            identity: null,
            lastProvider: "apple",
            e2e: false,
            heading: "Account",
            label: "Signed in with Apple",
            secondary: null,
        },
        {
            name: "no SDK user, remembered Google (release)",
            identity: null,
            lastProvider: "google",
            e2e: false,
            heading: "Account",
            label: "Signed in with Google",
            secondary: null,
        },
        {
            name: "no SDK user, nothing remembered",
            identity: null,
            lastProvider: null,
            e2e: false,
            heading: "Account",
            label: "Signed in",
            secondary: null,
        },
        {
            // E2E email-code sign-ins also record google: not proof there.
            name: "no SDK user, remembered Google (E2E)",
            identity: null,
            lastProvider: "google",
            e2e: true,
            heading: "Account",
            label: "Signed in",
            secondary: null,
        },
    ];
    for (const entry of cases) {
        mockLastAuthProvider.current = entry.lastProvider;
        mockE2E.current = entry.e2e;
        const page = await mountPage(entry.identity);
        try {
            const profile = page.renderer.root.find(
                (node) => node.props.testID === "account-profile",
            );
            const profileTexts = profile
                .findAllByType(Text)
                .map((node) => [node.props.children].flat().join(""));
            const withEmail = entry.label === "alex@example.com";
            // Monogram “A” with an email; a generic person glyph without.
            expect([entry.name, profileTexts]).toEqual([
                entry.name,
                [
                    entry.heading,
                    ...(withEmail ? ["A"] : []),
                    entry.label,
                    entry.secondary,
                ].filter((text): text is string => text !== null),
            ]);
            expect([
                entry.name,
                exists(page.renderer, "account-avatar-person"),
            ]).toEqual([entry.name, !withEmail]);
            expect(texts(page.renderer)).not.toContain(
                withEmail ? "Signed in" : "Signed in as",
            );
        } finally {
            await page.dispose();
        }
    }
});

test("Android sign-in uses the hosted Google chooser; a cancelled chooser leaves the page unchanged", async () => {
    setPlatform("android");
    mockState.current = signedOutState("signed_out");
    mockActions.signIn.mockRejectedValueOnce(
        new HostedAuthServiceError({
            code: "cancelled",
            message: "OAuth sign-in was cancelled",
            userMessage: "Sign-in was cancelled.",
        }),
    );
    const page = await mountPage();
    try {
        const before = texts(page.renderer);
        await act(async () =>
            pressable(page.renderer, "account-signin").props.onPress(),
        );
        await settle();
        expect(mockActions.signIn).toHaveBeenCalledWith("google");
        expect(
            pressable(page.renderer, "account-signin").props.accessibilityState,
        ).toEqual({ disabled: false, busy: false });
        expect(mockPush).not.toHaveBeenCalled();
        expect(
            page.renderer.root.findAll(
                (node) =>
                    node.type === Text &&
                    node.props.testID === "account-signin-error",
            ),
        ).toHaveLength(0);
        expect(texts(page.renderer)).toEqual(before);

        // A real failure is shown once, without raw SDK details.
        mockActions.signIn.mockRejectedValueOnce(new Error("raw SDK detail"));
        await act(async () =>
            pressable(page.renderer, "account-signin").props.onPress(),
        );
        await settle();
        expect(mockActions.signIn).toHaveBeenCalledTimes(2);
        expect(texts(page.renderer)).toContain(
            en.ACCOUNT_SIGN_IN_FAILED_I18N.string,
        );
        expect(texts(page.renderer)).not.toContain("raw SDK detail");
    } finally {
        await page.dispose();
    }
});

test("web keeps the setup sign-in flow", async () => {
    setPlatform("web");
    mockState.current = signedOutState("signed_out");
    const page = await mountPage();
    try {
        await act(async () =>
            pressable(page.renderer, "account-signin").props.onPress(),
        );
        expect(mockPush).toHaveBeenCalledWith("/(app)/hosted-setup");
        expect(mockActions.signIn).not.toHaveBeenCalled();
    } finally {
        await page.dispose();
    }
});

async function confirmDelete(page: Awaited<ReturnType<typeof mountPage>>) {
    await act(async () =>
        pressable(page.renderer, "account-delete").props.onPress(),
    );
    await advance(150);
    await advance(500);
    await act(async () =>
        pressable(page.renderer, "account-delete-confirm").props.onPress(),
    );
    await advance(500);
    await advance(500);
}

test.each([
    ["active entitlement", "active", null],
    ["grace entitlement", "grace", null],
    [
        "renewing RevenueCat entitlement",
        "inactive",
        {
            entitlements: {
                active: { cloud: { isActive: true, willRenew: true } },
            },
        },
    ],
] as const)(
    "web %s: opens the billing portal and refuses deletion without calling deleteAccount",
    async (_name, status, customerInfo) => {
        setPlatform("web");
        mockState.current = signedInState(status);
        mockRevenueCat.customerInfo = customerInfo;
        const page = await mountPage();
        try {
            await confirmDelete(page);
            expect(
                mockRevenueCat.refreshCustomerInfoForAccount,
            ).toHaveBeenCalled();
            expect(mockPortal).toHaveBeenCalledWith("token");
            expect(Linking.openURL).toHaveBeenCalledWith(
                "https://billing.test/p",
            );
            expect(mockActions.deleteAccount).not.toHaveBeenCalled();
            expect(texts(page.renderer)).toContain(
                en.ACCOUNT_DELETE_WEB_SUBSCRIPTION_I18N.string,
            );
            expect(exists(page.renderer, "account-delete-dialog")).toBe(true);
        } finally {
            await page.dispose();
        }
    },
);

test("web refusal never claims a billing portal that failed to open", async () => {
    setPlatform("web");
    mockState.current = signedInState("active");
    mockPortal.mockRejectedValueOnce(new Error("portal unavailable"));
    const page = await mountPage();
    try {
        await confirmDelete(page);
        expect(mockActions.deleteAccount).not.toHaveBeenCalled();
        const shown = texts(page.renderer);
        expect(shown).toContain(
            en.ACCOUNT_DELETE_WEB_SUBSCRIPTION_NO_PORTAL_I18N.string,
        );
        expect(shown).not.toContain(
            en.ACCOUNT_DELETE_WEB_SUBSCRIPTION_I18N.string,
        );
    } finally {
        await page.dispose();
    }
});

test("Android deletion calls deleteAccount once, then closes to signed out with a toast", async () => {
    setPlatform("android");
    mockState.current = signedInState("active");
    mockActions.deleteAccount.mockImplementationOnce(async (options) => {
        mockState.current = signedOutState("signed_out");
        // The provider's proof of the owner's own completed deletion.
        return {
            _tag: "ok" as const,
            value: {
                operation: options.operation,
                isFeedbackOwned: () => true,
            },
        };
    });
    const page = await mountPage();
    try {
        await confirmDelete(page);
        expect(mockPortal).not.toHaveBeenCalled();
        expect(mockActions.deleteAccount).toHaveBeenCalledTimes(1);
        expect(texts(page.renderer)).toContain(en.ACCOUNT_DELETED_I18N.string);
        expect(exists(page.renderer, "account-delete-dialog")).toBe(false);
        expect(exists(page.renderer, "account-signed-out")).toBe(true);
    } finally {
        await page.dispose();
    }
});
