import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";
import React from "react";
import {
    AppState,
    type AppStateStatus,
    Platform,
    StyleSheet,
    Text,
    TextInput,
} from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    AppAppearanceProvider,
    type SystemAppearance,
} from "@/src/appearance/AppAppearance";
import { APP_SKINS } from "@/src/appearance/appSkins";
import type { SkinPreferenceStorage } from "@/src/appearance/skinPreference";
import { AppearancePage } from "@/src/components/settings/AppearancePage";
import { RuntimeSettingsNotice } from "@/src/components/settings/RuntimeSettingsNotice";
import {
    AccountRow,
    AppearanceRow,
    ConduitCloudRow,
    PersonalPairingRow,
    RewardsRow,
    StationNameRow,
} from "@/src/components/settings/SettingsSections";
import { StationNamePage } from "@/src/components/settings/StationNamePage";
import {
    ACCOUNT_HREF,
    APPEARANCE_HREF,
    CONDUIT_CLOUD_RESOLVE_TIMEOUT_MS,
    DASHBOARD_CLOUD_HREF,
    HOSTED_SETUP_HREF,
    PERSONAL_PAIRING_HREF,
    STATION_NAME_HREF,
    conduitCloudSettingsHref,
    resolveConduitCloudSettingsTarget,
} from "@/src/components/settings/settingsRoutes";
import {
    ASYNCSTORAGE_APP_SKIN_KEY,
    QUERYKEY_CONDUIT_NAME,
    SECURESTORE_CONDUIT_NAME_KEY,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import { playSound } from "@/src/sound";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
    router: {
        canGoBack: jest.fn(() => true),
        back: jest.fn(),
        replace: jest.fn(),
    },
    useRouter: () => ({ push: mockPush }),
}));
const mockOpenRyve = jest.fn();
const mockClaimAgain = jest.fn();
const mockClaimSummary = {
    current: undefined as
        | { identities: readonly string[]; claimed: number }
        | undefined,
};
jest.mock("@/src/components/nav/useRyveAction", () => ({
    useRyveAction: () => ({
        onOpenRyve: mockOpenRyve,
        onClaimAgain: mockClaimAgain,
        claimSummary: mockClaimSummary.current,
    }),
}));
const mockHosted = {
    authPhase: "signed-out" as string,
    session: null as { accountId: string } | null,
    entitlementSnapshot: "inactive" as string,
    initialSessionResolved: true,
    snapshotBootstrapPending: false,
    updateAccountAlias: jest.fn(async (alias: string) => ({ alias })),
};
const mockFocus = { value: true };
jest.mock("expo-router/react-navigation", () => ({
    useIsFocused: () => mockFocus.value,
}));
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceState: () => ({
        authPhase: mockHosted.authPhase,
        session: mockHosted.session,
        entitlementSnapshot: mockHosted.entitlementSnapshot,
    }),
    useHostedExperienceInitialSessionResolved: () =>
        mockHosted.initialSessionResolved,
    useHostedExperienceSnapshotBootstrapPending: () =>
        mockHosted.snapshotBootstrapPending,
    useHostedExperienceActions: () => ({
        updateAccountAlias: mockHosted.updateAccountAlias,
    }),
}));
jest.mock("@/src/sound", () => ({
    playSound: jest.fn(),
    setSoundEnabled: jest.fn(),
    useSoundEnabled: () => true,
}));

class MemorySkinStorage implements SkinPreferenceStorage {
    readonly values = new Map<string, string>();
    failWrites = false;
    async getItem(key: string): Promise<string | null> {
        return this.values.get(key) ?? null;
    }
    async setItem(key: string, value: string): Promise<void> {
        if (this.failWrites) throw new Error("storage full");
        this.values.set(key, value);
    }
}
const lightSystem: SystemAppearance = {
    getColorScheme: () => "light",
    addChangeListener: () => ({ remove: () => {} }),
};

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    mockPush.mockClear();
    mockOpenRyve.mockClear();
    mockClaimAgain.mockClear();
    mockClaimSummary.current = undefined;
    mockHosted.authPhase = "signed-out";
    mockHosted.session = null;
    mockHosted.entitlementSnapshot = "inactive";
    mockHosted.initialSessionResolved = true;
    mockHosted.snapshotBootstrapPending = false;
    mockFocus.value = true;
    mockHosted.updateAccountAlias.mockClear();
    (
        SecureStore as typeof SecureStore & { __resetStore: () => void }
    ).__resetStore();
});
afterEach(() => jest.restoreAllMocks());

const mounted: { renderer: ReactTestRenderer; client: QueryClient }[] = [];
afterEach(async () => {
    for (const { renderer, client } of mounted.splice(0)) {
        await act(async () => renderer.unmount());
        client.clear();
    }
});

async function mount(
    children: React.ReactNode,
    storage: SkinPreferenceStorage = new MemorySkinStorage(),
) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <AppAppearanceProvider
                    storage={storage}
                    systemAppearance={lightSystem}
                >
                    {children}
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (!renderer) throw new Error("Settings test did not mount");
    const entry = { renderer, client };
    mounted.push(entry);
    return entry;
}

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));
const pressable = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function" &&
            node.props.accessibilityRole !== undefined,
        { deep: false },
    )[0];

describe("Settings rows", () => {
    it("navigate to their destinations; Rewards uses the shared Ryve action", async () => {
        await SecureStore.setItemAsync(
            SECURESTORE_CONDUIT_NAME_KEY,
            "Kitchen radio",
        );
        const { renderer } = await mount(
            <>
                <StationNameRow />
                <ConduitCloudRow />
                <AccountRow />
                <AppearanceRow />
                <PersonalPairingRow preparing={false} />
                <RewardsRow />
            </>,
        );
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                "Station name",
                "Kitchen radio",
                "Conduit Cloud",
                "Account",
                "Appearance",
                "Match system",
                "Personal Pairing",
                "Rewards",
                "Claim rewards in Ryve",
            ]),
        );
        for (const [testID, href] of [
            ["settings-station-name", STATION_NAME_HREF],
            ["settings-conduit-cloud", HOSTED_SETUP_HREF],
            ["settings-account", ACCOUNT_HREF],
            ["skin-picker", APPEARANCE_HREF],
            ["settings-personal-pairing", PERSONAL_PAIRING_HREF],
        ] as const) {
            await act(async () => pressable(renderer, testID).props.onPress());
            expect(mockPush).toHaveBeenLastCalledWith(href);
        }
        expect(PERSONAL_PAIRING_HREF).toBe("/(app)/personal-pairing");
        await act(async () =>
            pressable(renderer, "settings-rewards").props.onPress(),
        );
        expect(mockOpenRyve).toHaveBeenCalledTimes(1);
    });

    it("Rewards: nothing claimed in Ryve on this device keeps the row as it was, with no Claim again", async () => {
        mockClaimSummary.current = { identities: ["a", "b"], claimed: 0 };
        const { renderer } = await mount(<RewardsRow />);
        expect(texts(renderer)).toEqual(["Rewards", "Claim rewards in Ryve"]);
        expect(pressable(renderer, "settings-rewards-claim-again")).toBe(
            undefined,
        );
    });

    it("Rewards: every station claimed shows the claim status and Claim again, which opens the warning", async () => {
        mockClaimSummary.current = { identities: ["a", "b"], claimed: 2 };
        const { renderer } = await mount(<RewardsRow />);
        expect(texts(renderer)).toEqual([
            "Rewards",
            "Claimed in Ryve on this device",
            "Claim again",
            "With a different Ryve wallet",
        ]);
        await act(async () =>
            pressable(renderer, "settings-rewards").props.onPress(),
        );
        expect(mockOpenRyve).toHaveBeenCalledTimes(1);
        expect(mockClaimAgain).not.toHaveBeenCalled();
        await act(async () =>
            pressable(renderer, "settings-rewards-claim-again").props.onPress(),
        );
        expect(mockClaimAgain).toHaveBeenCalledTimes(1);
    });

    it("Rewards: some stations claimed shows how many", async () => {
        mockClaimSummary.current = { identities: ["a", "b", "c"], claimed: 1 };
        const { renderer } = await mount(<RewardsRow />);
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                "1 of 3 claimed in Ryve on this device",
                "Claim again",
            ]),
        );
    });

    it.each([
        ["signed out", "signed-out", false, "inactive", HOSTED_SETUP_HREF],
        [
            "signed in, no plan",
            "authenticated",
            true,
            "inactive",
            HOSTED_SETUP_HREF,
        ],
        [
            "signed in, expired plan",
            "authenticated",
            true,
            "expired",
            HOSTED_SETUP_HREF,
        ],
        [
            "signed in, active plan",
            "authenticated",
            true,
            "active",
            DASHBOARD_CLOUD_HREF,
        ],
        [
            "signed in, grace period",
            "authenticated",
            true,
            "grace",
            DASHBOARD_CLOUD_HREF,
        ],
        [
            "signed in, plan not renewing",
            "authenticated",
            true,
            "canceled_not_expired",
            DASHBOARD_CLOUD_HREF,
        ],
        // A remembered plan without a session is not usable.
        [
            "session missing",
            "authenticated",
            false,
            "active",
            HOSTED_SETUP_HREF,
        ],
    ])(
        "Conduit Cloud (%s) opens %s",
        async (_name, authPhase, hasSession, entitlement, href) => {
            mockHosted.authPhase = authPhase;
            mockHosted.session = hasSession ? { accountId: "acct" } : null;
            mockHosted.entitlementSnapshot = entitlement;
            const { renderer } = await mount(<ConduitCloudRow />);
            await act(async () =>
                pressable(renderer, "settings-conduit-cloud").props.onPress(),
            );
            expect(mockPush).toHaveBeenLastCalledWith(href);
        },
    );

    describe("Conduit Cloud while the session or plan is still loading", () => {
        // Re-renders the row after the mocked hosted state changes.
        let rerenderRow: () => void = () => {};
        function RowHarness() {
            const [, setTick] = React.useState(0);
            rerenderRow = () => setTick((tick) => tick + 1);
            return <ConduitCloudRow />;
        }
        const row = (renderer: ReactTestRenderer) =>
            pressable(renderer, "settings-conduit-cloud");
        async function resolve(
            renderer: ReactTestRenderer,
            plan: "active" | "signed-out",
        ) {
            mockHosted.initialSessionResolved = true;
            mockHosted.snapshotBootstrapPending = false;
            if (plan === "active") {
                mockHosted.authPhase = "authenticated";
                mockHosted.session = { accountId: "acct" };
                mockHosted.entitlementSnapshot = "active";
            }
            await act(async () => rerenderRow());
            return renderer;
        }

        it.each([
            ["the session", { initialSessionResolved: false }],
            [
                "the first plan snapshot",
                {
                    authPhase: "authenticated",
                    session: { accountId: "acct" },
                    snapshotBootstrapPending: true,
                },
            ],
        ])(
            "a tap while %s loads waits, busy, then opens the Dashboard's Cloud view for a subscriber",
            async (_name, loading) => {
                Object.assign(mockHosted, loading);
                const { renderer } = await mount(<RowHarness />);
                await act(async () => row(renderer).props.onPress());
                expect(mockPush).not.toHaveBeenCalled();
                expect(row(renderer).props.accessibilityState).toEqual({
                    disabled: true,
                    busy: true,
                });
                await resolve(renderer, "active");
                expect(mockPush).toHaveBeenCalledTimes(1);
                expect(mockPush).toHaveBeenLastCalledWith(DASHBOARD_CLOUD_HREF);
                expect(row(renderer).props.accessibilityState).toEqual({
                    disabled: false,
                    busy: false,
                });
            },
        );

        it("resolving to signed out opens setup", async () => {
            mockHosted.initialSessionResolved = false;
            const { renderer } = await mount(<RowHarness />);
            await act(async () => row(renderer).props.onPress());
            expect(mockPush).not.toHaveBeenCalled();
            await resolve(renderer, "signed-out");
            expect(mockPush).toHaveBeenLastCalledWith(HOSTED_SETUP_HREF);
        });

        it("leaving Settings before it resolves cancels the navigation", async () => {
            mockHosted.initialSessionResolved = false;
            const { renderer } = await mount(<RowHarness />);
            await act(async () => row(renderer).props.onPress());
            mockFocus.value = false;
            await act(async () => rerenderRow());
            await resolve(renderer, "active");
            expect(mockPush).not.toHaveBeenCalled();
        });

        it("a resolution that never ends opens setup after the timeout", async () => {
            mockHosted.initialSessionResolved = false;
            const { renderer } = await mount(<RowHarness />);
            jest.useFakeTimers();
            try {
                await act(async () => row(renderer).props.onPress());
                await act(async () => {
                    jest.advanceTimersByTime(
                        CONDUIT_CLOUD_RESOLVE_TIMEOUT_MS - 1,
                    );
                });
                expect(mockPush).not.toHaveBeenCalled();
                await act(async () => {
                    jest.advanceTimersByTime(1);
                });
                expect(mockPush).toHaveBeenLastCalledWith(HOSTED_SETUP_HREF);
            } finally {
                jest.useRealTimers();
            }
        });

        it("resolveConduitCloudSettingsTarget never reads a loading state as no plan", () => {
            const signedOut = {
                authPhase: "signed_out",
                session: null,
                entitlementSnapshot: "inactive",
            } as const;
            expect(
                resolveConduitCloudSettingsTarget({
                    state: signedOut,
                    initialSessionResolved: false,
                    snapshotBootstrapPending: false,
                }),
            ).toEqual({ kind: "resolving" });
            expect(
                resolveConduitCloudSettingsTarget({
                    state: signedOut,
                    initialSessionResolved: true,
                    snapshotBootstrapPending: true,
                }),
            ).toEqual({ kind: "resolving" });
            expect(
                resolveConduitCloudSettingsTarget({
                    state: signedOut,
                    initialSessionResolved: true,
                    snapshotBootstrapPending: false,
                }),
            ).toEqual({ kind: "ready", href: HOSTED_SETUP_HREF });
        });
    });

    it("Conduit Cloud's Dashboard link selects the Cloud view; setup is the Cloud setup route", () => {
        expect(DASHBOARD_CLOUD_HREF).toBe(
            "/(app)/hosted-dashboard?station=cloud",
        );
        expect(HOSTED_SETUP_HREF).toBe("/(app)/hosted-setup");
        expect(
            conduitCloudSettingsHref({
                authPhase: "authenticated",
                session: null,
                entitlementSnapshot: "active",
            }),
        ).toBe(HOSTED_SETUP_HREF);
    });

    it("Rewards shows the nav's OAT seed (not the gift) in the row icon colour", async () => {
        const { renderer } = await mount(<RewardsRow />);
        const row = pressable(renderer, "settings-rewards");
        const oat = row.findAll(
            (node) =>
                node.props.testID === "settings-icon-oat" &&
                node.props.source !== undefined,
            { deep: true },
        )[0];
        expect(oat.props).toMatchObject({
            source: require("@/assets/images/oat-seed.svg"),
            tintColor: APP_SKINS.current.home.text,
            accessible: false,
        });
        expect(oat.props.style.height).toBe(20);
        expect(oat.props.style.width).toBeCloseTo(10.52, 1);
        // No Lucide gift paths remain in the row.
        expect(
            row.findAll((node) => node.props.viewBox === "0 0 24 24"),
        ).toHaveLength(0);
    });

    it("shows the Conduit Station fallback when no name is saved", async () => {
        const { renderer } = await mount(<StationNameRow />);
        expect(texts(renderer)).toContain("Conduit Station");
    });
});

describe("Station name page", () => {
    const input = (renderer: ReactTestRenderer) =>
        renderer.root.findByType(TextInput);
    async function type(renderer: ReactTestRenderer, text: string) {
        await act(async () => input(renderer).props.onChangeText(text));
    }

    it("writes nothing per keystroke or when left unedited", async () => {
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Old");
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const unedited = await mount(<StationNamePage />);
        expect(input(unedited.renderer).props.value).toBe("Old");
        await act(async () => unedited.renderer.unmount());
        mounted.splice(0);
        expect(setItem).not.toHaveBeenCalled();

        const { renderer } = await mount(<StationNamePage />);
        for (const text of ["O", "Ol", "Old n", "Old name"])
            await type(renderer, text);
        expect(setItem).not.toHaveBeenCalled();
    });

    it("saves once on leave with normalization and publishes the name", async () => {
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Old");
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const { renderer, client } = await mount(<StationNamePage />);
        await type(renderer, "  Roof   top ");
        await act(async () => renderer.unmount());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(setItem.mock.calls).toEqual([
            [SECURESTORE_CONDUIT_NAME_KEY, "Roof top"],
        ]);
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Roof top");
    });

    it("confirms a saved name with the success sound (no haptic), never an unchanged one", async () => {
        // Regression: 2.5.0 Settings renamed through the old alias editor,
        // which played successConfirm; the first 2.6 page (3a64fa9) saved silently.
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Old");
        const played = jest.mocked(playSound);
        played.mockClear();
        const unchanged = await mount(<StationNamePage />);
        await type(unchanged.renderer, "Old");
        await act(async () => unchanged.renderer.unmount());
        mounted.splice(0);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(played).not.toHaveBeenCalled();

        const { renderer } = await mount(<StationNamePage />);
        await type(renderer, "Roof top");
        await act(async () => renderer.unmount());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(played.mock.calls).toEqual([
            ["successConfirm", { haptic: false }],
        ]);
    });

    it("plays no success sound when the save fails", async () => {
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Old");
        jest.spyOn(SecureStore, "setItemAsync").mockRejectedValueOnce(
            new Error("keystore unavailable"),
        );
        jest.spyOn(console, "error").mockImplementation(() => {});
        const played = jest.mocked(playSound);
        played.mockClear();
        const { renderer } = await mount(<StationNamePage />);
        await type(renderer, "Roof top");
        await act(async () => renderer.unmount());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(played).not.toHaveBeenCalled();
    });

    it("has no visible field label; the input sits on the glass card, labelled by the page title", async () => {
        const { renderer } = await mount(<StationNamePage />);
        expect(texts(renderer)).not.toContain("Name");
        const field = input(renderer);
        expect(field.props.accessibilityLabel).toBe("Station name");
        expect(field.props.accessibilityLabelledBy).toBeUndefined();
        expect(field.props.underlineColorAndroid).toBe("transparent");
        // Conduit's deep purple caret/selection, never
        // the platform default (jest renders as iOS: one selectionColor).
        expect(field.props.selectionColor).toBe(
            APP_SKINS.current.home.outlineBorder,
        );
        // The hint must not read as a typed name (light mutedText = text).
        expect(field.props.placeholderTextColor).toBe(
            APP_SKINS.current.aliasPlaceholder,
        );
        expect(field.props.placeholderTextColor).not.toBe(
            APP_SKINS.current.home.text,
        );
        expect(field.props.style[0].backgroundColor).toBe("transparent");
        const card = renderer.root.find(
            (node) =>
                node.props.testID === "station-name-field" &&
                typeof node.props.onResponderRelease === "function",
        );
        expect(StyleSheet.flatten(card.props.style).backgroundColor).toBe(
            APP_SKINS.current.home.cardSurface,
        );
    });

    it("the whole field card focuses a 44px text field", async () => {
        const { renderer } = await mount(<StationNamePage />);
        const field = input(renderer);
        expect(field.props.style[0].minHeight).toBeGreaterThanOrEqual(44);
        // Negative margins keep the 32px line inside the 56px card.
        expect(
            field.props.style[0].minHeight +
                2 * field.props.style[0].marginVertical,
        ).toBe(32);
        const focus = jest.fn();
        field.instance.focus = focus;
        const card = renderer.root.find(
            (node) =>
                node.props.testID === "station-name-field" &&
                typeof node.props.onResponderRelease === "function",
        );
        expect(
            card.props.onStartShouldSetResponder({
                nativeEvent: { target: "card" },
            }),
        ).toBe(true);
        // Presses on the input itself stay with it (caret, drag selection).
        expect(
            card.props.onStartShouldSetResponder({
                nativeEvent: { target: field.instance },
            }),
        ).toBe(false);
        await act(async () => card.props.onResponderRelease());
        expect(focus).toHaveBeenCalledTimes(1);
    });

    it("limits input to 32 characters and accepts non-ASCII names", async () => {
        const { renderer } = await mount(<StationNamePage />);
        await type(renderer, "ب".repeat(40));
        expect(Array.from(input(renderer).props.value)).toHaveLength(32);
    });

    it("clear × empties to the Conduit Station fallback and saves the empty name on leave", async () => {
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Old");
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const { renderer } = await mount(<StationNamePage />);
        await act(async () =>
            pressable(renderer, "station-name-clear").props.onPress(),
        );
        expect(input(renderer).props.value).toBe("");
        expect(input(renderer).props.placeholder).toBe(
            "Input your Conduit name",
        );
        expect(texts(renderer)).toContain(
            "Leave empty to use “Conduit Station”.",
        );
        await act(async () => renderer.unmount());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(setItem.mock.calls).toEqual([
            [SECURESTORE_CONDUIT_NAME_KEY, ""],
        ]);
    });

    it("explains and keeps the current name when the typed name is invalid", async () => {
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Old");
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const { renderer } = await mount(<StationNamePage />);
        await type(renderer, "ab");
        expect(
            texts(renderer).some((text) =>
                text.startsWith(
                    "This name can’t be used, so your current name will be kept.",
                ),
            ),
        ).toBe(true);
        await act(async () => renderer.unmount());
        expect(setItem).not.toHaveBeenCalled();
    });

    it("backgrounding is not leaving", async () => {
        const listeners: ((state: AppStateStatus) => void)[] = [];
        jest.spyOn(AppState, "addEventListener").mockImplementation(
            (_type, listener) => {
                listeners.push(listener as (state: AppStateStatus) => void);
                return { remove: () => {} };
            },
        );
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const { renderer } = await mount(<StationNamePage />);
        await type(renderer, "Night shift");
        await act(async () => listeners.forEach((l) => l("background")));
        expect(setItem).not.toHaveBeenCalled();
        await act(async () => renderer.unmount());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(setItem).toHaveBeenCalledTimes(1);
    });

    it("signed in, saves through the hosted owner and never clears the hosted alias", async () => {
        mockHosted.authPhase = "authenticated";
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Cloud");
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const empty = await mount(<StationNamePage />);
        await act(async () =>
            empty.renderer.root.findByType(TextInput).props.onChangeText(""),
        );
        expect(texts(empty.renderer)).toContain(
            "Your Conduit Cloud account needs a station name, so your current name will be kept.",
        );
        await act(async () => empty.renderer.unmount());
        mounted.splice(0);
        expect(mockHosted.updateAccountAlias).not.toHaveBeenCalled();

        const { renderer } = await mount(<StationNamePage />);
        await type(renderer, "Cloud two");
        await act(async () => renderer.unmount());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(mockHosted.updateAccountAlias.mock.calls).toEqual([
            ["Cloud two"],
        ]);
        expect(setItem).not.toHaveBeenCalled();
    });
});

describe("Station name leave triggers on web", () => {
    const listeners: Record<string, ((event: unknown) => void)[]> = {};
    const platform = Platform.OS;
    const target = globalThis as unknown as {
        addEventListener?: unknown;
        removeEventListener?: unknown;
    };
    const original = {
        add: target.addEventListener,
        remove: target.removeEventListener,
    };
    beforeEach(() => {
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "web",
        });
        for (const key of Object.keys(listeners)) delete listeners[key];
        target.addEventListener = (
            type: string,
            listener: (event: unknown) => void,
        ) => {
            (listeners[type] ??= []).push(listener);
        };
        target.removeEventListener = (
            type: string,
            listener: (event: unknown) => void,
        ) => {
            listeners[type] = (listeners[type] ?? []).filter(
                (entry) => entry !== listener,
            );
        };
    });
    afterEach(() => {
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
        target.addEventListener = original.add;
        target.removeEventListener = original.remove;
    });
    const emit = async (type: string, event: unknown = {}) =>
        act(async () => {
            for (const listener of listeners[type] ?? []) listener(event);
        });
    const settle = () =>
        act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    const input = (renderer: ReactTestRenderer) =>
        renderer.root.findByType(TextInput);

    it("Escape then unmount writes exactly once and goes back", async () => {
        const { router } = jest.requireMock("expo-router") as {
            router: { back: jest.Mock };
        };
        router.back.mockClear();
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const { renderer } = await mount(<StationNamePage />);
        await act(async () => input(renderer).props.onChangeText("Porch"));
        await emit("keydown", { key: "Escape" });
        await settle();
        expect(router.back).toHaveBeenCalledTimes(1);
        await act(async () => renderer.unmount());
        await settle();
        expect(setItem.mock.calls).toEqual([
            [SECURESTORE_CONDUIT_NAME_KEY, "Porch"],
        ]);
    });

    it("pagehide then unmount writes exactly once; other keys do nothing", async () => {
        const setItem = jest.spyOn(SecureStore, "setItemAsync");
        setItem.mockClear();
        const { renderer } = await mount(<StationNamePage />);
        await act(async () => input(renderer).props.onChangeText("Shed"));
        await emit("keydown", { key: "Enter" });
        expect(setItem).not.toHaveBeenCalled();
        await emit("pagehide");
        await settle();
        await act(async () => renderer.unmount());
        await settle();
        expect(setItem.mock.calls).toEqual([
            [SECURESTORE_CONDUIT_NAME_KEY, "Shed"],
        ]);
        expect(listeners.keydown ?? []).toHaveLength(0);
        expect(listeners.pagehide ?? []).toHaveLength(0);
    });

    it("a failed write lets the next leave retry, then never writes twice", async () => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        mockHosted.authPhase = "authenticated";
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "Cloud");
        mockHosted.updateAccountAlias
            .mockRejectedValueOnce(new Error("offline"))
            .mockImplementation(async (alias: string) => ({ alias }));
        const { renderer, client } = await mount(<StationNamePage />);
        await act(async () => input(renderer).props.onChangeText("Cloud two"));
        await emit("keydown", { key: "Escape" });
        await settle();
        expect(mockHosted.updateAccountAlias).toHaveBeenCalledTimes(1);
        // The failed write rolled the shown name back.
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Cloud");
        await emit("pagehide");
        await settle();
        expect(mockHosted.updateAccountAlias).toHaveBeenCalledTimes(2);
        await act(async () => renderer.unmount());
        await settle();
        expect(mockHosted.updateAccountAlias.mock.calls).toEqual([
            ["Cloud two"],
            ["Cloud two"],
        ]);
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Cloud two");
    });
});

describe("Appearance page", () => {
    const radio = (renderer: ReactTestRenderer, id: string) =>
        renderer.root.findAll(
            (node) =>
                node.props.testID === `appearance-${id}` &&
                node.props.accessibilityRole === "radio",
            { deep: false },
        )[0];

    it("offers three radios; a selection applies at once and persists, and the Settings row follows", async () => {
        const storage = new MemorySkinStorage();
        const { renderer } = await mount(
            <>
                <AppearancePage />
                <AppearanceRow />
            </>,
            storage,
        );
        expect(
            ["current", "classic-dark", "match-system"].map(
                (id) => radio(renderer, id).props.accessibilityState.checked,
            ),
        ).toEqual([false, false, true]);
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                "Classic Light",
                "Classic Dark",
                "Match system",
            ]),
        );
        await act(async () => radio(renderer, "classic-dark").props.onPress());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(
            radio(renderer, "classic-dark").props.accessibilityState,
        ).toEqual({ checked: true });
        expect(storage.values.get(ASYNCSTORAGE_APP_SKIN_KEY)).toBe(
            "classic-dark",
        );
        expect(
            pressable(renderer, "skin-picker").props.accessibilityLabel,
        ).toBe("Appearance, Classic Dark");
    });

    it("reports a failed save and retries when the same option is chosen again", async () => {
        const storage = new MemorySkinStorage();
        const { renderer } = await mount(<AppearancePage />, storage);
        storage.failWrites = true;
        await act(async () => radio(renderer, "match-system").props.onPress());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(texts(renderer)).toContain(
            "Skin applied, but could not be saved. Select it again to retry.",
        );
        storage.failWrites = false;
        await act(async () => radio(renderer, "match-system").props.onPress());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(storage.values.get(ASYNCSTORAGE_APP_SKIN_KEY)).toBe(
            "match-system",
        );
        expect(texts(renderer)).not.toContain(
            "Skin applied, but could not be saved. Select it again to retry.",
        );
    });
});

describe("This Device runtime-settings notice", () => {
    it("offers Try again for an apply failure only when the page can retry", async () => {
        const retries: string[] = [];
        const { renderer } = await mount(
            <RuntimeSettingsNotice
                error="restart-failed"
                onReload={() => {}}
                onRetry={() => retries.push("retry")}
            />,
        );
        await act(async () =>
            pressable(renderer, "settings-runtime-retry").props.onPress(),
        );
        expect(retries).toEqual(["retry"]);
        expect(
            renderer.root.findAll(
                (node) => node.props.testID === "settings-runtime-reload",
            ),
        ).toHaveLength(0);
    });

    it("uses the opaque danger token and offers Try again only for a failed load", async () => {
        const reloads: string[] = [];
        const { renderer } = await mount(
            <RuntimeSettingsNotice
                error="load-failed"
                onReload={() => reloads.push("reload")}
            />,
        );
        const [message] = renderer.root.findAll(
            (node) =>
                node.type === Text &&
                node.props.testID === "settings-runtime-error",
        );
        expect(message.props.style.color).toBe(
            APP_SKINS.current.home.errorText,
        );
        await act(async () =>
            pressable(renderer, "settings-runtime-reload").props.onPress(),
        );
        expect(reloads).toEqual(["reload"]);
        await act(async () =>
            renderer.update(
                <QueryClientProvider client={new QueryClient()}>
                    <RuntimeSettingsNotice
                        error="selection-failed"
                        onReload={() => {}}
                    />
                </QueryClientProvider>,
            ),
        );
        expect(
            renderer.root.findAll(
                (node) => node.props.testID === "settings-runtime-reload",
            ),
        ).toHaveLength(0);
    });
});
