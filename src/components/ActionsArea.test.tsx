import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import type { ComponentProps } from "react";
import { I18nextProvider } from "react-i18next";
import { Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ActionsArea,
    isHomeCloudCardDismissible,
    resolveHomeActionCard,
} from "@/src/components/ActionsArea";
import { ASYNCSTORAGE_HOSTED_PROMOTION_DISMISSED_AT_KEY } from "@/src/constants";
import { HostedPromotionProvider } from "@/src/hosted-promotion/HostedPromotion";
import type { HostedPromotionStorage } from "@/src/hosted-promotion/hostedPromotionPreference";
import translation from "@/src/i18n/locales/en/translation.json";

const START = Date.UTC(2026, 8, 14);
const originalPlatform = Platform.OS;
const i18n = createInstance();
const mounts: { renderer: ReactTestRenderer; client: QueryClient }[] = [];

beforeAll(async () => {
    await i18n.init({ lng: "en", resources: { en: { translation } } });
});
beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
    Platform.OS = "web";
});
afterEach(async () => {
    await act(async () => {
        for (const { renderer, client } of mounts.splice(0)) {
            renderer.unmount();
            client.clear();
        }
    });
    Platform.OS = originalPlatform;
    jest.useRealTimers();
});

async function mountActions(
    storage: HostedPromotionStorage,
    props: Partial<ComponentProps<typeof ActionsArea>> = {},
) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <I18nextProvider i18n={i18n}>
                    <HostedPromotionProvider storage={storage}>
                        <ActionsArea
                            hostedCallToActionMode="setup"
                            {...props}
                        />
                    </HostedPromotionProvider>
                </I18nextProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("Actions area test renderer did not mount");
    mounts.push({ renderer, client });
    await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
    });
    return renderer;
}

function hostedAction(renderer: ReactTestRenderer) {
    // The accessible pressable, not the card component wrapping it.
    return renderer.root.findAll(
        (node) =>
            node.props.testID === "hosted-cta" &&
            node.props.accessibilityRole === "button",
    )[0];
}

function closeButton(renderer: ReactTestRenderer, cardTestID: string) {
    return renderer.root
        .findAllByProps({ testID: cardTestID })[0]
        ?.findAll(
            (node) =>
                node.props.testID === "dismiss-hosted-promotion" &&
                node.props.accessibilityRole === "button",
        )[0];
}

/** Web's Cloud card for this state: present, with no X and no space reserved for one. */
function expectUndismissibleWebCard(
    renderer: ReactTestRenderer,
    cardTestID: string,
) {
    expect(
        renderer.root.findAllByProps({ testID: cardTestID }),
    ).not.toHaveLength(0);
    expect(
        renderer.root.findAllByProps({ testID: "dismiss-hosted-promotion" }),
    ).toHaveLength(0);
    expect(cardStyle(renderer, cardTestID).titlePadding).toMatchObject({
        paddingRight: 0,
    });
}

const suppressedReads: {
    name: string;
    getItem: HostedPromotionStorage["getItem"];
}[] = [
    { name: "pending", getItem: () => new Promise(() => {}) },
    { name: "saved dismissal", getItem: async () => String(START) },
    {
        name: "unavailable",
        getItem: async () => {
            throw new Error("Hosted promotion test read unavailable");
        },
    },
];

test.each(suppressedReads)(
    "web shows the Set up Conduit Cloud card without an X with $name preference",
    async ({ getItem }) => {
        const actions: string[] = [];
        const writes: string[] = [];
        const renderer = await mountActions(
            {
                getItem,
                setItem: async (_key, value) => {
                    writes.push(value);
                },
            },
            {
                onHostedCallToActionPress: () => {
                    actions.push("setup");
                },
            },
        );
        expectUndismissibleWebCard(renderer, "home-hosted-promotion");
        await act(async () => hostedAction(renderer)?.props.onPress());
        expect(actions).toEqual(["setup"]);
        expect(writes).toEqual([]);
    },
);

test.each(["ios", "android"] as const)(
    "%s Set up Cloud dismissal leaves no card and persists across remounts",
    async (platform) => {
        Platform.OS = platform;
        const { values, storage } = memoryStorage();
        const renderer = await mountActions(storage);
        await act(async () => {
            closeButton(renderer, "home-hosted-promotion")?.props.onPress();
            await jest.advanceTimersByTimeAsync(0);
        });
        expect(renderer.toJSON()).toBeNull();
        expect(values.get(ASYNCSTORAGE_HOSTED_PROMOTION_DISMISSED_AT_KEY)).toBe(
            String(START),
        );
        expect((await mountActions(storage)).toJSON()).toBeNull();
    },
);

test.each(["ios", "android"] as const)(
    "%s retains native acquisition dismissal policy",
    async (platform) => {
        Platform.OS = platform;
        const renderer = await mountActions({
            getItem: async () => String(START),
            setItem: async () => {},
        });
        expect(hostedAction(renderer)).toBeUndefined();
    },
);

test.each([
    {
        mode: "loading",
        label: translation.LOADING_HOSTED_STATUS_I18N.string,
        disabled: true,
    },
    {
        mode: "preparing",
        label: translation.PREPARING_PERSONAL_PAIRING_I18N.string,
        disabled: true,
    },
] as const)(
    "dismissal leaves $mode behavior intact",
    async ({ mode, label, disabled }) => {
        const actions: string[] = [];
        const renderer = await mountActions(
            { getItem: async () => String(START), setItem: async () => {} },
            {
                hostedCallToActionMode: mode,
                hasRecentHostedSignIn: true,
                onHostedCallToActionPress: () => {
                    actions.push(mode);
                },
            },
        );
        const action = hostedAction(renderer);
        expect(action).toBeDefined();
        expect(action?.props.disabled).toBe(disabled);
        expect(
            action?.findAllByType(Text).map((node) => node.props.children),
        ).toContain(label);
        if (!disabled) {
            await act(async () => action?.props.onPress());
            expect(actions).toEqual([mode]);
        }
    },
);

test("signed out after a hosted sign-in shows a Sign in card that says why, never a Cloud card", async () => {
    const actions: string[] = [];
    const renderer = await mountActions(
        { getItem: async () => null, setItem: async () => {} },
        {
            hostedCallToActionMode: "setup",
            hasRecentHostedSignIn: true,
            onHostedCallToActionPress: () => actions.push("sign-in"),
        },
    );
    const card = renderer.root.findAllByProps({
        testID: "home-cloud-sign-in",
    })[0];
    expect(card).toBeDefined();
    expect(
        renderer.root.findAllByProps({ testID: "home-card-cloud" }),
    ).toHaveLength(0);
    expect(
        card?.findAllByType(Text).map((node) => node.props.children),
    ).toEqual([
        translation.HOME_SIGN_IN_CLOUD_TITLE_I18N.string,
        translation.HOME_SIGN_IN_CLOUD_BODY_I18N.string,
        translation.HOME_SIGN_IN_CLOUD_REASON_I18N.string,
        translation.SIGN_IN_I18N.string,
    ]);
    expect(
        card?.findAllByProps({ testID: "home-cloud-sign-in-note" }),
    ).not.toHaveLength(0);
    await act(async () => hostedAction(renderer)?.props.onPress());
    expect(actions).toEqual(["sign-in"]);
});

test.each(["ios", "android"] as const)(
    "%s Sign in card has the X, shares the 60-day dismissal and stays dismissed on remount",
    async (platform) => {
        Platform.OS = platform;
        const { values, storage } = memoryStorage();
        const props = {
            hostedCallToActionMode: "setup",
            hasRecentHostedSignIn: true,
        } as const;
        const renderer = await mountActions(storage, props);
        const close = closeButton(renderer, "home-cloud-sign-in");
        expect(close?.props.accessibilityLabel).toBe(
            translation.DISMISS_HOSTED_PROMOTION_I18N.string,
        );
        await act(async () => {
            close?.props.onPress();
            await jest.advanceTimersByTimeAsync(0);
        });
        expect(values.get(ASYNCSTORAGE_HOSTED_PROMOTION_DISMISSED_AT_KEY)).toBe(
            String(START),
        );
        const remounted = await mountActions(storage, props);
        for (const view of [renderer, remounted]) {
            expect(view.toJSON()).toBeNull();
        }
        // The same dismissal hides the Set up Cloud promotion.
        expect(
            (await mountActions(storage)).root.findAllByProps({
                testID: "home-hosted-promotion",
            }),
        ).toHaveLength(0);
    },
);

test.each([
    {
        name: "Sign in",
        props: { hasRecentHostedSignIn: true },
        card: "home-cloud-sign-in",
    },
    { name: "Set up Cloud", props: {}, card: "home-hosted-promotion" },
    {
        name: "Restore",
        props: { hostedCallToActionMode: "restore" },
        card: "home-cloud-restore",
    },
] as const)(
    "web $name card has no X and ignores a stored dismissal",
    async ({ props, card }) => {
        const writes: string[] = [];
        const renderer = await mountActions(
            {
                getItem: async () => String(START),
                setItem: async (_key, value) => {
                    writes.push(value);
                },
            },
            props,
        );
        expectUndismissibleWebCard(renderer, card);
        expect(writes).toEqual([]);
    },
);

test("the Sign in card returns once the 60-day dismissal expires", async () => {
    Platform.OS = "android";
    const storage = {
        getItem: async () => String(START - 61 * 24 * 60 * 60 * 1000),
        setItem: async () => {},
    };
    const renderer = await mountActions(storage, {
        hostedCallToActionMode: "setup",
        hasRecentHostedSignIn: true,
    });
    expect(
        renderer.root.findAllByProps({ testID: "home-cloud-sign-in" }),
    ).not.toHaveLength(0);
});

test("the Set up Conduit Cloud promotion is outline with an X on native and opens setup", async () => {
    Platform.OS = "android";
    const actions: string[] = [];
    const renderer = await mountActions(
        { getItem: async () => null, setItem: async () => {} },
        { onHostedCallToActionPress: () => actions.push("setup") },
    );
    const card = renderer.root.findAllByProps({
        testID: "home-hosted-promotion",
    })[0];
    expect(card).toBeDefined();
    expect(
        card?.findAllByType(Text).map((node) => node.props.children),
    ).toEqual(
        expect.arrayContaining([
            translation.HOME_SET_UP_CLOUD_TITLE_I18N.string,
            translation.HOME_SET_UP_CLOUD_ACTION_I18N.string,
        ]),
    );
    expect(
        card?.findAllByProps({ testID: "dismiss-hosted-promotion" }),
    ).not.toHaveLength(0);
    await act(async () => hostedAction(renderer)?.props.onPress());
    expect(actions).toEqual(["setup"]);
});

function cardStyle(renderer: ReactTestRenderer, testID: string) {
    const card = renderer.root.findAll(
        (node) => node.props.testID === testID && node.props.style != null,
    )[0];
    const title = card?.findAllByProps({ accessibilityRole: "header" })[0];
    return { gap: card?.props.style.gap, titlePadding: title?.props.style };
}

function memoryStorage() {
    const values = new Map<string, string>();
    const storage: HostedPromotionStorage = {
        getItem: async (key) => values.get(key) ?? null,
        setItem: async (key, value) => {
            values.set(key, value);
        },
    };
    return { values, storage };
}

test.each(["ios", "android"] as const)(
    "%s restore card keeps its Primary action, gains the X and leaves no card once dismissed",
    async (platform) => {
        Platform.OS = platform;
        const { values, storage } = memoryStorage();
        const actions: string[] = [];
        const renderer = await mountActions(storage, {
            hostedCallToActionMode: "restore",
            onHostedCallToActionPress: () => actions.push("restore"),
        });
        const card = renderer.root.findAllByProps({
            testID: "home-cloud-restore",
        })[0];
        expect(card).toBeDefined();
        expect(
            card?.findAllByType(Text).map((node) => node.props.children),
        ).toEqual(
            expect.arrayContaining([
                translation.RESTORE_YOUR_CONDUIT_I18N.string,
                translation.RESTORE_CONDUIT_DESCRIPTION_I18N.string,
            ]),
        );
        const close = closeButton(renderer, "home-cloud-restore");
        expect(close?.props.accessibilityLabel).toBe(
            translation.DISMISS_HOSTED_PROMOTION_I18N.string,
        );
        await act(async () => hostedAction(renderer)?.props.onPress());
        expect(actions).toEqual(["restore"]);

        await act(async () => {
            close?.props.onPress();
            await jest.advanceTimersByTimeAsync(0);
        });
        expect(values.get(ASYNCSTORAGE_HOSTED_PROMOTION_DISMISSED_AT_KEY)).toBe(
            String(START),
        );
        expect(renderer.toJSON()).toBeNull();
        expect(
            (
                await mountActions(storage, {
                    hostedCallToActionMode: "restore",
                })
            ).toJSON(),
        ).toBeNull();
    },
);

test("restore and Sign in keep the 8 stack and reserve the X beside their titles on native; Set up Cloud stacks at 6", async () => {
    Platform.OS = "android";
    const storage = { getItem: async () => null, setItem: async () => {} };
    const restore = cardStyle(
        await mountActions(storage, { hostedCallToActionMode: "restore" }),
        "home-cloud-restore",
    );
    expect(restore.gap).toBe(8);
    expect(restore.titlePadding).toMatchObject({ paddingRight: 32 });
    const promotion = cardStyle(
        await mountActions(storage),
        "home-hosted-promotion",
    );
    expect(promotion.gap).toBe(6);
    expect(promotion.titlePadding).toMatchObject({ paddingRight: 32 });
    const signIn = cardStyle(
        await mountActions(storage, { hasRecentHostedSignIn: true }),
        "home-cloud-sign-in",
    );
    expect(signIn.gap).toBe(8);
    expect(signIn.titlePadding).toMatchObject({ paddingRight: 32 });
});

test("restore and Set up Cloud share one dismissal on native", async () => {
    Platform.OS = "android";
    const fromRestore = memoryStorage();
    const restore = await mountActions(fromRestore.storage, {
        hostedCallToActionMode: "restore",
    });
    await act(async () => {
        restore.root
            .findByProps({ testID: "dismiss-hosted-promotion" })
            .props.onPress();
        await jest.advanceTimersByTimeAsync(0);
    });
    expect((await mountActions(fromRestore.storage)).toJSON()).toBeNull();

    const fromPromotion = memoryStorage();
    const promotion = await mountActions(fromPromotion.storage);
    await act(async () => {
        promotion.root
            .findByProps({ testID: "dismiss-hosted-promotion" })
            .props.onPress();
        await jest.advanceTimersByTimeAsync(0);
    });
    expect(
        (
            await mountActions(fromPromotion.storage, {
                hostedCallToActionMode: "restore",
            })
        ).toJSON(),
    ).toBeNull();
});

test("share mode adds no Home card; pairing opens from the header PP button", async () => {
    const renderer = await mountActions(
        { getItem: async () => String(START), setItem: async () => {} },
        { hostedCallToActionMode: "share" },
    );
    expect(hostedAction(renderer)).toBeUndefined();
    expect(renderer.toJSON()).toBeNull();
});

test("renew and provisioning retain precedence over the hosted setup action", async () => {
    const storage: HostedPromotionStorage = {
        getItem: async () => String(START),
        setItem: async () => {},
    };
    const actions: string[] = [];
    const onRenew = () => {
        actions.push("renew");
    };
    const renew = await mountActions(storage, { showRenew: true, onRenew });
    expect(hostedAction(renew)).toBeUndefined();
    await act(async () =>
        renew.root.findAllByProps({ onPress: onRenew })[0]?.props.onPress(),
    );
    expect(actions).toEqual(["renew"]);
    const provisioning = await mountActions(storage, {
        showProvisioning: true,
        showRenew: true,
    });
    expect(
        provisioning.root.findAll(
            (node) => typeof node.props.onPress === "function",
        ),
    ).toHaveLength(0);
    expect(
        provisioning.root
            .findAllByType(Text)
            .map((node) => node.props.children),
    ).toContain(translation.SETTING_UP_INFRASTRUCTURE_I18N.string);
});

// The pure precedence `ActionsArea` renders from.
test.each([
    [{ showProvisioning: true, showRenew: true }, "provisioning"],
    [{ showRenew: true, canRenew: true }, "renew"],
    [{ showRenew: true }, null],
    [{ mode: "loading" as const }, "loading"],
    [{ mode: "preparing" as const }, "loading"],
    [{ mode: "restore" as const, promotionVisible: true }, "restore"],
    [{ mode: "restore" as const }, null],
    [{ mode: "restore" as const, platform: "web" }, "restore"],
    [{ mode: "restore" as const, hasRecentHostedSignIn: true }, null],
    [{ mode: "restore" as const, showRenew: true, canRenew: true }, "renew"],
    [{ mode: "restore" as const, showProvisioning: true }, "provisioning"],
    [{ hasRecentHostedSignIn: true, promotionVisible: true }, "sign-in"],
    [{ hasRecentHostedSignIn: true }, null],
    [{ hasRecentHostedSignIn: true, platform: "web" }, "sign-in"],
    [{ hasRecentHostedSignIn: true, showRenew: true, canRenew: true }, "renew"],
    [{ promotionVisible: true }, "promotion"],
    [{ platform: "web" }, "promotion"],
    [{ platform: "android" }, null],
    [{ mode: "share" as const, promotionVisible: true }, null],
    [{ mode: "share" as const, platform: "web" }, null],
    [{ mode: "loading" as const, platform: "web" }, "loading"],
])("resolveHomeActionCard(%j) → %s", (input, card) => {
    const resolved = resolveHomeActionCard({
        mode: "setup",
        promotionVisible: false,
        platform: "android",
        ...input,
    });
    expect(resolved).toBe(card);
});

test.each([
    ["web", false],
    ["ios", true],
    ["android", true],
] as const)("isHomeCloudCardDismissible(%s) → %s", (platform, dismissible) => {
    expect(isHomeCloudCardDismissible(platform)).toBe(dismissible);
});
