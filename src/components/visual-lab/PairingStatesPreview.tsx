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
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import {
    AppSkinPreview,
    useAppAppearance,
} from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import { PersonalPairingScreen } from "@/src/components/pairing/PersonalPairingScreen";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    APP_MAX_CONTENT_WIDTH,
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_STATUS,
} from "@/src/constants";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";
import { PersonalPairingResetError } from "@/src/pairing/reset";

export const PAIRING_STATES_SCENARIO_ID = "pairing-states";

// Redacted fixtures: all-zero / all-one-ish IDs, never real pairing identities.
const LAB_OLD_ID = "A".repeat(43);
const LAB_NEW_ID = `${"B".repeat(42)}A`;
const LAB_WRAPPER_BASE_URL = "https://pairing.example.test";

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
    };
}

function PairingStatesPreview() {
    const params = React.useMemo(readParams, []);
    const [client] = React.useState(() => {
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false, staleTime: Infinity } },
        });
        queryClient.setQueryData([QUERYKEY_CONDUIT_NAME], "Example Station");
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
    const { skin } = useAppAppearance();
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
