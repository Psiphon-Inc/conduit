import { BackHandler, Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { ACCOUNT_CONFIRM_COMPLETED } from "@/src/components/account/AccountConfirmModal";
import {
    type AccountSignedInModel,
    AccountView,
} from "@/src/components/account/AccountView";
import {
    formatAccountDate,
    resolveAccountSubscription,
} from "@/src/components/account/accountModel";
import {
    AccountDeletionBlockedError,
    useAccountConfirmations,
} from "@/src/components/account/useAccountConfirmations";
import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary";
import { ToastProvider } from "@/src/components/ui/Toast";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

jest.mock("expo-router", () => ({
    router: {
        canGoBack: jest.fn(() => false),
        back: jest.fn(),
        replace: jest.fn(),
    },
}));
const { router } = jest.requireMock("expo-router") as {
    router: { canGoBack: jest.Mock; back: jest.Mock; replace: jest.Mock };
};

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));

// The host button (guarded onPress), not the component that wraps it.
const pressable = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            node.props.accessibilityRole === "button" &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];

/** Press a row, let the source measurement settle, then the open morph. */
async function openFrom(renderer: ReactTestRenderer, testID: string) {
    await act(async () => pressable(renderer, testID).props.onPress());
    await advance(150);
    await advance(500);
}

const exists = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll((node) => node.props.testID === testID).length > 0;

function SignedIn({
    signOut,
    deleteAccount,
}: {
    readonly signOut: () => Promise<void>;
    readonly deleteAccount: () => Promise<void>;
}) {
    const { confirmSignOut, confirmDelete } = useAccountConfirmations({
        signOut,
        deleteAccount: () =>
            deleteAccount().then(() => ACCOUNT_CONFIRM_COMPLETED),
        method: "google",
    });
    const model: AccountSignedInModel = {
        email: "alex@example.com",
        method: "google",
        subscription: resolveAccountSubscription({
            status: "active",
            expiresAt: "2026-10-19T12:00:00Z",
            nowMs: Date.parse("2026-01-01T00:00:00Z"),
            formatDate: (date) => formatAccountDate(date, "en-US"),
        }),
        onOpenSubscription: () => {},
        subscriptionActions: [],
        busy: false,
        onSignOut: confirmSignOut,
        onDelete: confirmDelete,
    };
    return (
        <AccountView
            signedIn={model}
            signIn={{ onPress: () => {}, loading: false, error: null }}
        />
    );
}

async function mount(children: React.ReactNode) {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <ToastProvider>
                <ModalProvider>
                    {children}
                    <ModalHost />
                </ModalProvider>
            </ToastProvider>,
        );
    });
    if (!renderer) throw new Error("Account test did not mount");
    return renderer;
}

async function advance(ms: number) {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

test("signed out shows the Sign in row and helper, and Back falls back to Settings", async () => {
    const presses: string[] = [];
    const renderer = await mount(
        <AccountView
            signedIn={null}
            signIn={{
                onPress: () => presses.push("sign-in"),
                loading: false,
                error: null,
            }}
        />,
    );
    try {
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                "Settings",
                "Account",
                "Sign in",
                "For Conduit Cloud and your subscription",
                "You don’t need an account to run your Conduit Station.",
            ]),
        );
        await act(async () =>
            pressable(renderer, "account-signin").props.onPress(),
        );
        expect(presses).toEqual(["sign-in"]);
        await act(async () =>
            pressable(renderer, "account-back").props.onPress(),
        );
        expect(router.replace).toHaveBeenCalledWith("/(app)/settings");
        // A pending sign-in keeps the row and blocks duplicate presses.
        await act(async () =>
            renderer.update(
                <ToastProvider>
                    <ModalProvider>
                        <AccountView
                            signedIn={null}
                            signIn={{
                                onPress: () => presses.push("duplicate"),
                                loading: true,
                                error: "Sign-in did not complete. Please try again.",
                            }}
                        />
                    </ModalProvider>
                </ToastProvider>,
            ),
        );
        await act(async () =>
            pressable(renderer, "account-signin").props.onPress(),
        );
        expect(presses).toEqual(["sign-in"]);
        expect(texts(renderer)).toContain(
            "Sign-in did not complete. Please try again.",
        );
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("signed in shows identity, the real renewal date and the action rows in order", async () => {
    const renderer = await mount(
        <SignedIn signOut={async () => {}} deleteAccount={async () => {}} />,
    );
    try {
        const shown = texts(renderer);
        for (const text of [
            "Signed in as",
            "A",
            "alex@example.com",
            "Signed in with Google",
            "Subscription",
            "Conduit Cloud",
            "Renews October 19, 2026",
            "Sign out",
            "Delete account",
        ])
            expect(shown).toContain(text);
        expect(shown.indexOf("Delete account")).toBeGreaterThan(
            shown.indexOf("Sign out"),
        );
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("delete confirm: verbatim copy, Cancel focus, scrim/Back/Escape ignored, pending blocks duplicates, failure inline then retry succeeds with a toast", async () => {
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        value: "android",
        configurable: true,
    });
    const backHandlers: (() => boolean | null | undefined)[] = [];
    jest.spyOn(BackHandler, "addEventListener").mockImplementation(
        (_event, handler) => {
            backHandlers.push(() =>
                handler({ type: "hardwareBackPress", timeStamp: 0 }),
            );
            return { remove: () => {} };
        },
    );
    const attempts: string[] = [];
    let outcome: "blocked" | "fail" | "succeed" = "blocked";
    const renderer = await mount(
        <SignedIn
            signOut={async () => {}}
            deleteAccount={async () => {
                attempts.push(outcome);
                if (outcome === "blocked")
                    throw new AccountDeletionBlockedError(true);
                if (outcome === "fail") throw new Error("HTTP 503 upstream");
            }}
        />,
    );
    try {
        await act(async () =>
            pressable(renderer, "account-delete").props.onPress(),
        );
        await advance(500);
        expect(exists(renderer, "account-delete-dialog")).toBe(true);
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                en.ACCOUNT_DELETE_CONFIRM_TITLE_I18N.string,
                "This deletes your Conduit Cloud Station and removes your account from our servers. You can’t undo this.\n\nIf you pay for a subscription, cancel it in the App Store or Google Play as well. Deleting your account doesn’t stop the billing.",
            ]),
        );
        expect(
            renderer.root.findByType(ModalFocusBoundary).props
                .initialFocusTestID,
        ).toBe("account-delete-cancel");

        // Scrim, Android Back and Escape do nothing on a destructive confirm.
        await act(async () => {
            renderer.root
                .find(
                    (node) =>
                        node.props.testID === "account-delete-dialog-scrim" &&
                        typeof node.props.onPress === "function",
                )
                .props.onPress();
            expect(backHandlers.at(-1)?.()).toBe(true);
            renderer.root.findByType(ModalFocusBoundary).props.onRequestClose();
        });
        await advance(500);
        expect(exists(renderer, "account-delete-dialog")).toBe(true);

        // Refused (web subscription), then failed: inline, retryable.
        for (const [next, message] of [
            ["blocked", en.ACCOUNT_DELETE_WEB_SUBSCRIPTION_I18N.string],
            ["fail", en.ACCOUNT_DELETE_FAILED_I18N.string],
        ] as const) {
            outcome = next;
            await act(async () => {
                pressable(renderer, "account-delete-confirm").props.onPress();
                pressable(renderer, "account-delete-confirm").props.onPress();
            });
            expect(exists(renderer, "account-delete-cancel")).toBe(false);
            await advance(399);
            expect(exists(renderer, "account-delete-dialog-error")).toBe(false);
            await advance(1);
            expect(texts(renderer)).toContain(message);
            expect(texts(renderer)).not.toContain("HTTP 503 upstream");
            expect(exists(renderer, "account-delete-cancel")).toBe(true);
            expect(exists(renderer, "account-delete-dialog")).toBe(true);
        }
        expect(attempts).toEqual(["blocked", "fail"]);

        outcome = "succeed";
        await act(async () =>
            pressable(renderer, "account-delete-confirm").props.onPress(),
        );
        await advance(400);
        await advance(300);
        expect(attempts).toEqual(["blocked", "fail", "succeed"]);
        expect(exists(renderer, "account-delete-dialog")).toBe(false);
        expect(texts(renderer)).toContain("Account deleted");
    } finally {
        await act(async () => renderer.unmount());
        Object.defineProperty(Platform, "OS", {
            value: platform,
            configurable: true,
        });
    }
});

test("sign out confirm: verbatim copy, Cancel closes without signing out, confirm holds loading for 400ms", async () => {
    const signOuts: string[] = [];
    const renderer = await mount(
        <SignedIn
            signOut={async () => {
                signOuts.push("signed-out");
            }}
            deleteAccount={async () => {}}
        />,
    );
    try {
        await openFrom(renderer, "account-signout");
        expect(texts(renderer)).toEqual(
            expect.arrayContaining([
                "Sign out?",
                "You can sign in again at any time with the same Google account.",
            ]),
        );
        expect(
            renderer.root.findByType(ModalFocusBoundary).props
                .initialFocusTestID,
        ).toBe("account-signout-cancel");
        await act(async () =>
            pressable(renderer, "account-signout-cancel").props.onPress(),
        );
        await advance(300);
        expect(exists(renderer, "account-signout-dialog")).toBe(false);
        expect(signOuts).toEqual([]);

        await openFrom(renderer, "account-signout");
        await act(async () =>
            pressable(renderer, "account-signout-confirm").props.onPress(),
        );
        expect(signOuts).toEqual(["signed-out"]);
        await advance(399);
        expect(exists(renderer, "account-signout-dialog")).toBe(true);
        expect(exists(renderer, "account-signout-cancel")).toBe(false);
        await advance(1);
        await advance(300);
        expect(exists(renderer, "account-signout-dialog")).toBe(false);
    } finally {
        await act(async () => renderer.unmount());
    }
});

test.each([
    ["delete", "account-delete", "account-delete-dialog"],
    ["signout", "account-signout", "account-signout-dialog"],
] as const)(
    "%s: a confirm press during the Cancel close morph never runs the action",
    async (_name, rowId, dialogId) => {
        const calls: string[] = [];
        const renderer = await mount(
            <SignedIn
                signOut={async () => {
                    calls.push("signOut");
                }}
                deleteAccount={async () => {
                    calls.push("deleteAccount");
                }}
            />,
        );
        try {
            await openFrom(renderer, rowId);
            const prefix = dialogId.replace("-dialog", "");
            // Both presses land before the panel re-renders (e.g. a double
            // tap): Cancel starts the close morph, so confirm is ignored.
            const cancel = pressable(renderer, `${prefix}-cancel`).props
                .onPress;
            const confirm = pressable(renderer, `${prefix}-confirm`).props
                .onPress;
            await act(async () => {
                cancel();
                confirm();
            });
            await advance(1000);
            expect(calls).toEqual([]);
            expect(exists(renderer, dialogId)).toBe(false);
        } finally {
            await act(async () => renderer.unmount());
        }
    },
);

test("Android Back cancels an idle Sign out confirm but is ignored while pending", async () => {
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        value: "android",
        configurable: true,
    });
    const backHandlers: (() => boolean | null | undefined)[] = [];
    jest.spyOn(BackHandler, "addEventListener").mockImplementation(
        (_event, handler) => {
            backHandlers.push(() =>
                handler({ type: "hardwareBackPress", timeStamp: 0 }),
            );
            return { remove: () => {} };
        },
    );
    const signOuts: string[] = [];
    let finish: (() => void) | undefined;
    const renderer = await mount(
        <SignedIn
            signOut={() =>
                new Promise<void>((resolve) => {
                    signOuts.push("signOut");
                    finish = resolve;
                })
            }
            deleteAccount={async () => {}}
        />,
    );
    try {
        await openFrom(renderer, "account-signout");
        await act(async () => {
            expect(backHandlers.at(-1)?.()).toBe(true);
        });
        await advance(300);
        expect(exists(renderer, "account-signout-dialog")).toBe(false);
        expect(signOuts).toEqual([]);

        await openFrom(renderer, "account-signout");
        await act(async () =>
            pressable(renderer, "account-signout-confirm").props.onPress(),
        );
        await act(async () => {
            expect(backHandlers.at(-1)?.()).toBe(true);
        });
        await advance(500);
        expect(exists(renderer, "account-signout-dialog")).toBe(true);
        await act(async () => finish?.());
        await advance(10);
        await advance(500);
        expect(signOuts).toEqual(["signOut"]);
        expect(exists(renderer, "account-signout-dialog")).toBe(false);
    } finally {
        await act(async () => renderer.unmount());
        Object.defineProperty(Platform, "OS", {
            value: platform,
            configurable: true,
        });
    }
});
