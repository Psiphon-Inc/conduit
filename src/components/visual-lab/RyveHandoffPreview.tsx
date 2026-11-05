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
import { ed25519 } from "@noble/curves/ed25519";
import { base64nopad, base64url } from "@scure/base";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";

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
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import { type RyveWebDevice } from "@/src/components/ryve/RyveHandoffModals";
import {
    createRyveClaimStatusStore,
    parseRyveClaimReport,
} from "@/src/components/ryve/ryveClaimStatus";
import {
    createHostedRyveClaimsStore,
    ryveClaimBundlesEnabled,
} from "@/src/components/ryve/ryveHandoff";
import {
    type RyveLinking,
    useRyveHandoff,
} from "@/src/components/ryve/useRyveHandoff";
import { type RyveClaimMaterial } from "@/src/components/ryveClaim";
import {
    SettingsGroup,
    SettingsTitle,
} from "@/src/components/settings/SettingsRows";
import { SettingsBackdrop } from "@/src/components/settings/SettingsScreenFrame";
import { RewardsRows } from "@/src/components/settings/SettingsSections";
import { BlurGlassScope } from "@/src/components/ui/BlurGlass";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    APP_MAX_CONTENT_WIDTH,
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_KEYPAIR,
    RYVE_CLAIM_DEEP_LINK,
    RYVE_CONDUITS_DEEP_LINK,
} from "@/src/constants";
import {
    NavigationClearanceProvider,
    usePublishNavigationClearance,
} from "@/src/layout/NavigationClearance";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const RYVE_HANDOFF_SCENARIO_ID = "ryve-handoff";

/** Fixture key pair from a fixed lab seed (never a real station key). */
function fixtureKeyPair(seedByte: number) {
    const privateKey = new Uint8Array(32).fill(seedByte);
    return {
        privateKey,
        publicKey: new Uint8Array(ed25519.getPublicKey(privateKey)),
    };
}

/** Fixture hosted claims: the lab never opens Ryve or a store. */
function fixtureHostedClaims(count: number): RyveClaimMaterial[] {
    return Array.from({ length: count }, (_, i) => {
        const pair = fixtureKeyPair(0x40 + i);
        return {
            version: 1,
            key: base64nopad.encode(
                new Uint8Array([...pair.privateKey, ...pair.publicKey]),
            ),
            default_name: `Fixture Cloud ${i + 1}`,
        };
    });
}
const FIXTURE_KEY_PAIR = fixtureKeyPair(0x3f);
const NO_CLAIMS: readonly RyveClaimMaterial[] = [];

interface RyveLabParams {
    readonly platform: "web" | "android";
    readonly installed: boolean;
    /** Hosted claims in the fixture snapshot (web default 1). */
    readonly hostedClaims: number;
    readonly bundles: boolean;
    readonly localIdentity: boolean;
    readonly openFails: boolean;
    readonly storeFails: boolean;
    /** Web only: the browser kind; undefined detects the real browser. */
    readonly webDevice: RyveWebDevice | undefined;
    /** Hosted claims still loading (`pending`) or failed to load (`error`). */
    readonly hosted: "ready" | "pending" | "error";
    /**
     * Android: Ryve's claim status report for the fixture stations: every
     * station claimed, all but the last, or no report (`unknown`).
     */
    readonly claimStatus: "claimed" | "partial" | "unknown";
    /** The report arrives 2 s after the first tap (a live update). */
    readonly claimStatusLater: boolean;
}

/** How long after the first tap `ryveHosted=pending` keeps loading. */
const LAB_HOSTED_PENDING_MS = 2000;

/**
 * `ryvePlatform=web|android` (default web: the real browser branch;
 * android simulates the native branch with fixture linking),
 * `ryveInstalled=0` (Android: Ryve absent), `ryveClaim=none` (no hosted
 * claim) or `ryveClaims=<n>` (n hosted claims), `ryveBundles=0|1` (claim
 * bundle gate OFF/ON for this lab only; default: the build's gate, ON unless
 * `EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=0`), `ryveIdentity=0` (Android: no local key pair),
 * `ryveOpenFails=1`, `ryveStoreFails=1`, `ryveWebDevice=mobile|desktop`
 * (web: the browser kind; default detected from the real browser),
 * `ryveHosted=pending` (the hosted claims arrive 2 s after the first tap) or
 * `ryveHosted=error` (they failed to load; Try again loads them),
 * `ryveClaimStatus=claimed|partial` (Android: Ryve on this device reports
 * every fixture station claimed, or all but the last) and
 * `ryveClaimStatusLater=1` (that report arrives 2 s after the first tap).
 */
function readParams(): RyveLabParams {
    const params = new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
    );
    return {
        platform: params.get("ryvePlatform") === "android" ? "android" : "web",
        installed: params.get("ryveInstalled") !== "0",
        hostedClaims:
            params.get("ryveClaim") === "none"
                ? 0
                : Math.max(0, Number(params.get("ryveClaims") ?? "1") || 0),
        bundles:
            params.get("ryveBundles") === null
                ? ryveClaimBundlesEnabled()
                : params.get("ryveBundles") === "1",
        localIdentity: params.get("ryveIdentity") !== "0",
        openFails: params.get("ryveOpenFails") === "1",
        storeFails: params.get("ryveStoreFails") === "1",
        webDevice: (["mobile", "desktop"] as const).find(
            (device) => device === params.get("ryveWebDevice"),
        ),
        hosted:
            (["pending", "error"] as const).find(
                (hosted) => hosted === params.get("ryveHosted"),
            ) ?? "ready",
        claimStatus:
            (["claimed", "partial"] as const).find(
                (status) => status === params.get("ryveClaimStatus"),
            ) ?? "unknown",
        claimStatusLater: params.get("ryveClaimStatusLater") === "1",
    };
}

/** Destination and station count only; the payload (keys) is never shown. */
function describeRyveLink(url: string): string {
    if (!url.startsWith(RYVE_CLAIM_DEEP_LINK))
        return "Ryve Conduits screen (no claim)";
    try {
        const json = JSON.parse(
            new TextDecoder().decode(
                base64url.decode(url.slice(RYVE_CLAIM_DEEP_LINK.length)),
            ),
        ) as { version: number; data: { stations?: unknown[] } };
        const count =
            json.version === 2 ? (json.data.stations?.length ?? 0) : 1;
        return `Ryve Conduits screen (v${json.version}, ${count} station${count === 1 ? "" : "s"})`;
    } catch {
        return "Ryve Conduits screen";
    }
}

function RyveLabContent({ params }: { readonly params: RyveLabParams }) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { isOpen } = useModal();
    const publish = usePublishNavigationClearance();
    const [navHeight, setNavHeight] = React.useState(56);
    const [opened, setOpened] = React.useState<string[]>([]);
    React.useEffect(() => {
        publish(navHeight + 24);
    }, [navHeight, publish]);
    const linking = React.useMemo<RyveLinking>(
        () => ({
            canOpenURL: async () => params.installed,
            openURL: async (url: string) => {
                const ryve = url.startsWith(RYVE_CONDUITS_DEEP_LINK);
                if (ryve ? params.openFails : params.storeFails)
                    throw new Error("Lab: cannot open");
                // Destination kind only; the claim payload is never shown.
                setOpened((previous) => [
                    ...previous,
                    ryve ? describeRyveLink(url) : `Store ${url}`,
                ]);
            },
        }),
        [params],
    );
    const [hosted, setHosted] = React.useState(params.hosted);
    const [tapped, setTapped] = React.useState(false);
    React.useEffect(() => {
        if (hosted !== "pending" || !tapped) return;
        const timer = setTimeout(
            () => setHosted("ready"),
            LAB_HOSTED_PENDING_MS,
        );
        return () => clearTimeout(timer);
    }, [hosted, tapped]);
    const loadedClaims = React.useMemo(
        () => fixtureHostedClaims(params.hostedClaims),
        [params.hostedClaims],
    );
    const refreshHostedClaims = React.useCallback(async () => {
        setHosted("ready");
    }, []);
    // As ConduitActionsProvider: a live store the open modal follows.
    const [hostedClaims] = React.useState(createHostedRyveClaimsStore);
    React.useLayoutEffect(() => {
        hostedClaims.publish({
            claims: hosted === "ready" ? loadedClaims : NO_CLAIMS,
            status: hosted === "pending" ? "loading" : hosted,
            refresh: refreshHostedClaims,
        });
    }, [hosted, hostedClaims, loadedClaims, refreshHostedClaims]);
    // As useRyveClaimStatusOwner: Ryve's report and install detection.
    const [claimStatus] = React.useState(() =>
        createRyveClaimStatusStore({ ryveInstalled: params.installed }),
    );
    const {
        onOpenRyve: openRyve,
        onClaimAgain,
        claimSummary,
    } = useRyveHandoff({
        hostedClaims,
        bundles: params.bundles,
        platform: params.platform,
        linking,
        webDevice: params.webDevice,
        claimStatus,
        openSettings: () =>
            setOpened((previous) => [...previous, "Settings › Rewards"]),
    });
    const reportReady =
        params.claimStatus !== "unknown" &&
        (!params.claimStatusLater || tapped);
    const identities = claimSummary.identities;
    React.useEffect(() => {
        if (!reportReady || identities.length === 0) return;
        const claimed =
            params.claimStatus === "claimed"
                ? identities
                : identities.slice(0, -1);
        const publish = () =>
            claimStatus.publish({
                report: parseRyveClaimReport(
                    JSON.stringify({
                        schema: 1,
                        checked: identities,
                        claimed,
                        receivedAt: 1,
                    }),
                ),
            });
        if (!params.claimStatusLater) {
            publish();
            return;
        }
        const timer = setTimeout(publish, LAB_HOSTED_PENDING_MS);
        return () => clearTimeout(timer);
    }, [claimStatus, identities, params, reportReady]);
    const onOpenRyve = React.useCallback(
        (source?: View | null) => {
            setTapped(true);
            openRyve(source);
        },
        [openRyve],
    );
    return (
        <View testID="ryve-lab" style={{ flex: 1 }}>
            <SettingsBackdrop />
            <BlurGlassScope
                overlay={
                    <View
                        pointerEvents={isOpen ? "none" : "box-none"}
                        // As AppBottomNav: inert beneath the modal scrim, not hidden.
                        aria-hidden={isOpen ? true : undefined}
                        accessibilityElementsHidden={isOpen}
                        importantForAccessibility={
                            isOpen ? "no-hide-descendants" : "auto"
                        }
                        style={{
                            position: "absolute",
                            bottom: 8,
                            left: 0,
                            right: 0,
                        }}
                    >
                        <FloatingBottomNav
                            activeTab="settings"
                            onLayout={(event) =>
                                setNavHeight(event.nativeEvent.layout.height)
                            }
                            onSelectTab={() => {}}
                            onOpenRyve={onOpenRyve}
                        />
                    </View>
                }
            >
                <ScrollView
                    contentContainerStyle={{
                        width: "100%",
                        maxWidth: APP_MAX_CONTENT_WIDTH,
                        alignSelf: "center",
                        paddingHorizontal: 16,
                        paddingTop: 8,
                        paddingBottom: navHeight + 40,
                        gap: 20,
                    }}
                >
                    <SettingsTitle title={t("SETTINGS_I18N.string")} />
                    <SettingsGroup heading={t("SETTINGS_NETWORK_I18N.string")}>
                        <RewardsRows
                            claimed={claimSummary.claimed}
                            total={claimSummary.identities.length}
                            onOpenRyve={onOpenRyve}
                            onClaimAgain={onClaimAgain}
                        />
                    </SettingsGroup>
                    <Text
                        testID="ryve-lab-opened"
                        style={{
                            color: skin.home.text,
                            fontFamily: "JuraMedium",
                            fontSize: 14,
                        }}
                    >
                        {opened.length
                            ? opened.join("\n")
                            : "Nothing opened yet"}
                    </Text>
                </ScrollView>
            </BlurGlassScope>
        </View>
    );
}

/**
 * Visual-lab Ryve handoff (`/orb-lab?scenario=ryve-handoff`): the real
 * `useRyveHandoff` owner, OAT button and a Rewards row with fixture linking
 * and a redacted fixture claim. Nothing is opened: the readout
 * `ryve-lab-opened` lists only the destination kind.
 */
export function RyveHandoffLab({
    skinId,
    ready,
}: {
    readonly skinId: AppSkinId;
    readonly ready: boolean;
}) {
    const params = React.useMemo(readParams, []);
    const [client] = React.useState(() => {
        const created = new QueryClient({
            defaultOptions: {
                queries: {
                    retry: false,
                    gcTime: Infinity,
                    staleTime: Infinity,
                },
            },
        });
        created.setQueryData(
            [QUERYKEY_INPROXY_KEYPAIR],
            params.localIdentity ? FIXTURE_KEY_PAIR : {},
        );
        created.setQueryData([QUERYKEY_CONDUIT_NAME], "Fixture Station");
        return created;
    });
    React.useEffect(() => () => client.clear(), [client]);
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
                <QueryClientProvider client={client}>
                    <NavigationClearanceProvider>
                        <ToastProvider>
                            <ModalProvider>
                                <View style={{ flex: 1 }}>
                                    <RyveLabContent
                                        key={skinId}
                                        params={params}
                                    />
                                </View>
                                <ModalHost />
                            </ModalProvider>
                        </ToastProvider>
                    </NavigationClearanceProvider>
                </QueryClientProvider>
            </div>
        </AppSkinPreview>
    );
}
