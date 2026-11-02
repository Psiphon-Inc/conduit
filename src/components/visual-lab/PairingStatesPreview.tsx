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
import React from "react";
import { ScrollView, View } from "react-native";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import {
    IDENTITY_CHOICE_LATER_TEST_ID,
    PersonalPairingIdentityChoiceModal,
    type PersonalPairingIdentityChoiceView,
} from "@/src/components/identity/PersonalPairingIdentityChoiceModal";
import { PersonalPairingScreen } from "@/src/components/pairing/PersonalPairingScreen";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    APP_MAX_CONTENT_WIDTH,
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_STATUS,
} from "@/src/constants";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";
import {
    PersonalPairingIdentityChoiceError,
    type PersonalPairingKeepOutcome,
} from "@/src/pairing/identitySync";
import { PersonalPairingResetError } from "@/src/pairing/reset";

export const PAIRING_STATES_SCENARIO_ID = "pairing-states";

// Redacted fixtures: all-zero / all-one-ish IDs, never real pairing identities.
const LAB_OLD_ID = "A".repeat(43);
const LAB_NEW_ID = `${"B".repeat(42)}A`;
const LAB_WRAPPER_BASE_URL = "https://pairing.example.test";

/** Identity sync Choice fixture outcomes (`pairingChoiceUse` / `pairingChoiceKeep`). */
type ChoiceUseOutcome = "succeed" | "fail" | "unconfirmed" | "hang";
type ChoiceKeepOutcome =
    | "succeed"
    | "fail"
    | "conflict"
    | "unsupported"
    | "rate-limited"
    | "hang";

type ResetOutcome =
    | "succeed"
    | "fail"
    | "unconfirmed"
    | "rate-limited"
    | "hang";

interface PairingLabParams {
    /** `applying` (Android readback) and `unavailable` (hosted not ready) both share nothing. */
    readonly state: "acknowledged" | "applying" | "unavailable";
    readonly reset: ResetOutcome;
    readonly running: boolean;
    /** Connected Public / Personal peers (restart sentence needs > 0 and running). */
    readonly peers: { readonly public: number; readonly personal: number };
    readonly wrapper: boolean;
    /** `modal` opens the Home Personal Pairing modal over the page. */
    readonly surface: "page" | "modal";
    readonly scope: "device" | "device-and-account" | "account";
    /** `pairingName=unnamed` starts with no station name (“Name your station”). */
    readonly named: boolean;
    /** `pairingChoice=1` opens the identity-sync device/account Choice over the page. */
    readonly choice: {
        readonly open: boolean;
        readonly use: ChoiceUseOutcome;
        readonly keep: ChoiceKeepOutcome;
    };
}

function readParams(): PairingLabParams {
    const search = new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
    );
    const pick = <T extends string>(key: string, values: readonly T[], d: T) =>
        values.find((value) => value === search.get(key)) ?? d;
    return {
        state: pick(
            "pairingState",
            ["acknowledged", "applying", "unavailable"] as const,
            "acknowledged",
        ),
        reset: pick(
            "pairingReset",
            ["succeed", "fail", "unconfirmed", "rate-limited", "hang"] as const,
            "succeed",
        ),
        running: search.get("pairingRunning") === "1",
        peers: {
            public: Number(search.get("pairingPublicPeers") ?? 0) || 0,
            personal: Number(search.get("pairingPersonalPeers") ?? 0) || 0,
        },
        scope: pick(
            "pairingScope",
            ["device", "device-and-account", "account"] as const,
            "device",
        ),
        wrapper: search.get("pairingWrapper") === "1",
        surface: pick("pairingSurface", ["page", "modal"] as const, "page"),
        named: search.get("pairingName") !== "unnamed",
        choice: {
            open: search.get("pairingChoice") === "1",
            use: pick(
                "pairingChoiceUse",
                ["succeed", "fail", "unconfirmed", "hang"] as const,
                "succeed",
            ),
            keep: pick(
                "pairingChoiceKeep",
                [
                    "succeed",
                    "fail",
                    "conflict",
                    "unsupported",
                    "rate-limited",
                    "hang",
                ] as const,
                "succeed",
            ),
        },
    };
}

function PairingStatesPreview() {
    const params = React.useMemo(readParams, []);
    const [client] = React.useState(() => {
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false, staleTime: Infinity } },
        });
        queryClient.setQueryData(
            [QUERYKEY_CONDUIT_NAME],
            params.named ? "Example Station" : "",
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_STATUS],
            params.running ? "RUNNING" : "STOPPED",
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS],
            params.peers.public,
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS],
            params.peers.personal,
        );
        return queryClient;
    });
    // Skin comes from the lab's AppSkinPreview; no saved preference is read.
    return (
        <QueryClientProvider client={client}>
            <NavigationClearanceProvider>
                <ToastProvider>
                    <ModalProvider>
                        <PairingLabContent params={params} />
                        <ModalHost />
                    </ModalProvider>
                </ToastProvider>
            </NavigationClearanceProvider>
        </QueryClientProvider>
    );
}

function PairingLabContent({ params }: { readonly params: PairingLabParams }) {
    const [id, setId] = React.useState<string | null>(
        params.state === "acknowledged" ? LAB_OLD_ID : null,
    );
    const reset = React.useCallback(async () => {
        // Fixture latency below the 400ms minimum, so the minimum is visible.
        await new Promise((resolve) => setTimeout(resolve, 150));
        switch (params.reset) {
            case "hang":
                await new Promise(() => {});
                return;
            case "fail":
                throw new PersonalPairingResetError("request-failed");
            case "unconfirmed":
                throw new PersonalPairingResetError("not-acknowledged");
            case "rate-limited":
                throw new PersonalPairingResetError("rate-limited", 60);
            case "succeed":
                // The real owner resolves only after the new ID is acknowledged.
                setId(LAB_NEW_ID);
        }
    }, [params.reset]);
    return (
        <View style={{ flex: 1 }}>
            <ScreenGradient />
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{
                    width: "100%",
                    maxWidth: APP_MAX_CONTENT_WIDTH,
                    alignSelf: "center",
                    paddingTop: 16,
                    paddingBottom: 96,
                }}
            >
                <PersonalPairingScreen
                    personalCompartmentId={id}
                    wrapperBaseUrl={
                        params.wrapper ? LAB_WRAPPER_BASE_URL : null
                    }
                    canReset={id != null}
                    resetScope={params.scope}
                    reset={reset}
                />
            </ScrollView>
            {params.choice.open ? (
                <OpenIdentityChoice choice={params.choice} />
            ) : null}
            {params.surface === "modal" ? (
                <OpenPairingModal
                    personalCompartmentId={id}
                    wrapperBaseUrl={
                        params.wrapper ? LAB_WRAPPER_BASE_URL : null
                    }
                />
            ) : null}
        </View>
    );
}

/** Opens the Home pairing modal once, as Home's PP button does (no morph source). */
function OpenPairingModal({
    personalCompartmentId,
    wrapperBaseUrl,
}: {
    readonly personalCompartmentId: string | null;
    readonly wrapperBaseUrl: string | null;
}) {
    const { openModal } = useModal();
    const opened = React.useRef(false);
    React.useEffect(() => {
        if (opened.current) return;
        opened.current = true;
        openModal(
            <PersonalPairingShareModal
                personalCompartmentId={personalCompartmentId}
                wrapperBaseUrl={wrapperBaseUrl}
            />,
        );
    }, [openModal, personalCompartmentId, wrapperBaseUrl]);
    return null;
}

/**
 * Opens the identity-sync Choice once (as `ConduitActionsProvider` does when the sync
 * publishes one) with fixture outcomes; no hosted API or native service.
 */
function OpenIdentityChoice({
    choice,
}: {
    readonly choice: PairingLabParams["choice"];
}) {
    const { openModal } = useModal();
    const opened = React.useRef(false);
    React.useEffect(() => {
        if (opened.current) return;
        opened.current = true;
        const store = createLabChoiceStore();
        let keepCalls = 0;
        const latency = () =>
            new Promise((resolve) => setTimeout(resolve, 150));
        const hang = () => new Promise<never>(() => {});
        openModal(
            <LiveLabChoice
                store={store}
                onUseAccountLink={async () => {
                    await latency();
                    switch (choice.use) {
                        case "hang":
                            return hang();
                        case "fail":
                            throw new PersonalPairingIdentityChoiceError(
                                "request-failed",
                            );
                        case "unconfirmed":
                            throw new PersonalPairingIdentityChoiceError(
                                "not-acknowledged",
                            );
                        case "succeed":
                            return;
                    }
                }}
                onKeepDeviceLink={async (): Promise<PersonalPairingKeepOutcome> => {
                    await latency();
                    keepCalls++;
                    switch (choice.keep) {
                        case "hang":
                            return hang();
                        case "fail":
                            throw new PersonalPairingIdentityChoiceError(
                                "request-failed",
                            );
                        case "unsupported":
                            store.set({
                                ...store.get(),
                                keepAvailable: false,
                            });
                            throw new PersonalPairingIdentityChoiceError(
                                "unsupported",
                            );
                        case "rate-limited":
                            throw new PersonalPairingIdentityChoiceError(
                                "rate-limited",
                                5,
                            );
                        case "conflict":
                            if (keepCalls > 1) return "kept";
                            store.set({
                                keepAvailable: true,
                                accountLinkChanged: true,
                                revision: store.get().revision + 1,
                            });
                            return "choose-again";
                        case "succeed":
                            return "kept";
                    }
                }}
                onDecideLater={() => {}}
            />,
            {
                dismissible: false,
                initialFocusTestID: IDENTITY_CHOICE_LATER_TEST_ID,
            },
        );
    }, [choice, openModal]);
    return null;
}

function createLabChoiceStore() {
    let view: PersonalPairingIdentityChoiceView = {
        keepAvailable: true,
        accountLinkChanged: false,
        revision: 0,
    };
    const listeners = new Set<() => void>();
    return {
        get: () => view,
        set(next: PersonalPairingIdentityChoiceView) {
            view = next;
            listeners.forEach((listener) => listener());
        },
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
}

function LiveLabChoice({
    store,
    ...actions
}: {
    readonly store: ReturnType<typeof createLabChoiceStore>;
} & Pick<
    React.ComponentProps<typeof PersonalPairingIdentityChoiceModal>,
    "onUseAccountLink" | "onKeepDeviceLink" | "onDecideLater"
>) {
    const view = React.useSyncExternalStore(store.subscribe, store.get);
    return <PersonalPairingIdentityChoiceModal choice={view} {...actions} />;
}

export function PairingStatesLab({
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
                <PairingStatesPreview key={skinId} />
            </div>
        </AppSkinPreview>
    );
}
