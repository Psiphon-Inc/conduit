import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import {
    AppSkinPreview,
    useAppAppearance,
} from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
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
import { ToastProvider } from "@/src/components/ui/Toast";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import type { HostedAccountSignInMethod } from "@/src/hosted/auth/accountIdentity";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const ACCOUNT_STATES_SCENARIO_ID = "account-states";

/** Fixed lab clock so the fixture renewal date stays in the future. */
const LAB_NOW_MS = Date.parse("2026-10-27T12:00:00Z");

type Outcome = "succeed" | "fail" | "blocked" | "hang";

interface AccountLabParams {
    readonly state: "signed-out" | "signed-in";
    readonly subscription: "renews" | "active" | "ends" | "none" | "expired";
    readonly method: HostedAccountSignInMethod | "unknown";
    readonly email: boolean;
    readonly signIn: "idle" | "pending" | "error";
    readonly signOut: Outcome;
    readonly deleteOutcome: Outcome;
}

function readParams(): AccountLabParams {
    const search = new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
    );
    const pick = <T extends string>(key: string, values: readonly T[], d: T) =>
        values.find((value) => value === search.get(key)) ?? d;
    const outcomes = ["succeed", "fail", "blocked", "hang"] as const;
    return {
        state: pick(
            "accountState",
            ["signed-out", "signed-in"] as const,
            "signed-in",
        ),
        subscription: pick(
            "accountSubscription",
            ["renews", "active", "ends", "none", "expired"] as const,
            "renews",
        ),
        method: pick(
            "accountMethod",
            ["google", "apple", "email", "unknown"] as const,
            "google",
        ),
        email: search.get("accountEmail") !== "0",
        signIn: pick(
            "accountSignIn",
            ["idle", "pending", "error"] as const,
            "idle",
        ),
        signOut: pick("accountSignOut", outcomes, "succeed"),
        deleteOutcome: pick("accountDelete", outcomes, "succeed"),
    };
}

const SUBSCRIPTION_FIXTURES: Record<
    AccountLabParams["subscription"],
    { status: string | null; expiresAt: string | null }
> = {
    renews: { status: "active", expiresAt: "2026-11-19T12:00:00Z" },
    active: { status: "active", expiresAt: null },
    ends: { status: "canceled_not_expired", expiresAt: "2026-11-19T12:00:00Z" },
    none: { status: "inactive", expiresAt: null },
    expired: { status: "expired", expiresAt: "2026-09-19T12:00:00Z" },
};

function outcomeAction(outcome: Outcome, onSuccess: () => void) {
    return async () => {
        // Fixture latency below the 400ms minimum, so the minimum is visible.
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (outcome === "hang") await new Promise(() => {});
        if (outcome === "blocked") throw new AccountDeletionBlockedError(true);
        if (outcome === "fail") throw new Error("Lab fixture failure");
        onSuccess();
    };
}

/**
 * Visual-lab Account matrix (`/orb-lab?scenario=account-states`): the real
 * AccountView, confirm modals, ModalStore and toast against lab fixtures.
 * No hosted API, auth SDK or billing call is made, so nothing is deleted.
 *
 * Query parameters: `accountState=signed-out|signed-in`,
 * `accountSubscription=renews|active|ends|none|expired`,
 * `accountMethod=google|apple|email|unknown`, `accountEmail=0`,
 * `accountSignIn=idle|pending|error`, and outcomes for
 * `accountSignOut` / `accountDelete`: `succeed|fail|blocked|hang`.
 */
function AccountStatesPreview() {
    const params = React.useMemo(readParams, []);
    // Skin comes from the lab's AppSkinPreview; no saved preference is read.
    return (
        <NavigationClearanceProvider>
            <ToastProvider>
                <ModalProvider>
                    <AccountLabContent params={params} />
                    <ModalHost />
                </ModalProvider>
            </ToastProvider>
        </NavigationClearanceProvider>
    );
}

function AccountLabContent({ params }: { readonly params: AccountLabParams }) {
    const { skin } = useAppAppearance();
    const [signedIn, setSignedIn] = React.useState(
        params.state === "signed-in",
    );
    const method = params.method === "unknown" ? null : params.method;
    const { confirmSignOut, confirmDelete } = useAccountConfirmations({
        method,
        signOut: outcomeAction(params.signOut, () => setSignedIn(false)),
        deleteAccount: outcomeAction(params.deleteOutcome, () =>
            setSignedIn(false),
        ),
    });
    const fixture = SUBSCRIPTION_FIXTURES[params.subscription];
    const model: AccountSignedInModel = {
        email: params.email ? "alex@example.com" : null,
        method,
        subscription: resolveAccountSubscription({
            ...fixture,
            nowMs: LAB_NOW_MS,
            formatDate: (date) => formatAccountDate(date),
        }),
        onOpenSubscription: () => {},
        subscriptionActions:
            params.subscription === "none"
                ? [
                      {
                          testID: "account-restore",
                          label: "Restore purchases",
                          onPress: () => {},
                      },
                  ]
                : [],
        busy: false,
        onSignOut: confirmSignOut,
        onDelete: confirmDelete,
    };
    return (
        <View style={{ flex: 1 }}>
            <LinearGradient
                style={StyleSheet.absoluteFill}
                start={{ x: 0, y: 1 }}
                end={{ x: 0, y: 0 }}
                colors={skin.screenGradient}
                locations={[0.08, 0.19, 0.33, 0.78]}
            />
            <ScrollView
                contentContainerStyle={{
                    width: "100%",
                    maxWidth: APP_MAX_CONTENT_WIDTH,
                    alignSelf: "center",
                    paddingTop: 16,
                    paddingBottom: 96,
                }}
            >
                <AccountView
                    signedIn={signedIn ? model : null}
                    signIn={{
                        onPress: () => {},
                        loading: params.signIn === "pending",
                        error:
                            params.signIn === "error"
                                ? "Sign-in did not complete. Please try again."
                                : null,
                    }}
                />
            </ScrollView>
        </View>
    );
}

/** Full-window lab stage with the shared screenshot readiness marker. */
export function AccountStatesLab({
    skinId,
    ready,
}: {
    readonly skinId: AppSkinId;
    readonly ready: boolean;
}) {
    return (
        <AppSkinPreview skinId={skinId}>
            <div
                data-visualready={ready ? "true" : "false"}
                data-visualstage="native"
                style={{
                    width: "100vw",
                    height: "100vh",
                    position: "relative",
                    overflow: "hidden",
                    display: "flex",
                }}
            >
                <AccountStatesPreview key={skinId} />
            </div>
        </AppSkinPreview>
    );
}
