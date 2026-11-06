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
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import React from "react";
import { Platform, type View } from "react-native";

import { useConduitKeyPair } from "@/src/auth/hooks";
import { isMobileWebDevice } from "@/src/common/webInstallPrompt";
import { useModal } from "@/src/components/ModalStore";
import {
    type ModalSourceRect,
    measureModalSource,
} from "@/src/components/home/MorphModalPanel";
import {
    RyveClaimModal,
    type RyveModalState,
    type RyveWebDevice,
} from "@/src/components/ryve/RyveHandoffModals";
import {
    NO_RYVE_CLAIM_STATUS,
    type RyveClaimStatusSource,
    countClaimedRyveStations,
    honoursRyveClaimReport,
} from "@/src/components/ryve/ryveClaimStatus";
import {
    type HostedRyveClaimsSource,
    localRyveClaim,
    planRyveClaim,
    ryveClaimBundlesEnabled,
    ryveClaimStationIdentities,
} from "@/src/components/ryve/ryveHandoff";
import {
    canOpenRyveClaimDeepLink,
    getRyveInstallUrl,
} from "@/src/components/ryveClaim";
import { RYVE_CONDUITS_DEEP_LINK } from "@/src/constants";
import { useConduitName } from "@/src/hooks";

/** The platform link capabilities the handoff uses (injectable for the lab/tests). */
export interface RyveLinking {
    /** Android install detection (package visibility `<queries>` for `network.ryve.app`). */
    readonly canOpenURL: (url: string) => Promise<boolean>;
    readonly openURL: (url: string) => Promise<unknown>;
}

/**
 * expo-linking's web `openURL` assigns `window.location`, navigating this
 * tab away from Conduit (its route and state would be lost); web store/site
 * links therefore open in a new tab (a blocked tab rejects, so the panel
 * reports it). The Ryve deep link keeps expo-linking (assigning a custom
 * scheme hands it to the OS and leaves the page in place).
 */
async function openSystemURL(url: string): Promise<void> {
    if (
        Platform.OS === "web" &&
        /^https?:/i.test(url) &&
        typeof window.open === "function"
    ) {
        const tab = window.open(url, "_blank");
        if (!tab) throw new Error("The new tab was blocked");
        tab.opener = null;
        return;
    }
    await Linking.openURL(url);
}

const systemLinking: RyveLinking = {
    canOpenURL: canOpenRyveClaimDeepLink,
    openURL: openSystemURL,
};

export interface RyveHandoffOptions {
    /**
     * The live hosted claims, their load status and refresh
     * (`ConduitActions.hostedRyveClaimsSource`). Read at each plan, so an
     * open modal follows it even after this hook's component unmounts.
     */
    readonly hostedClaims: HostedRyveClaimsSource;
    readonly platform?: string;
    readonly linking?: RyveLinking;
    /** Claim bundle release gate (default `RYVE_CLAIM_BUNDLES_ENABLED`). */
    readonly bundles?: boolean;
    /**
     * The browser on web (default `isMobileWebDevice()` at each tap);
     * ignored on native.
     */
    readonly webDevice?: RyveWebDevice;
    /**
     * Ryve's claim status on this device (`ConduitActions.ryveClaimStatus`,
     * Android). Default: none, so every station is unknown.
     */
    readonly claimStatus?: RyveClaimStatusSource;
    /**
     * Switches to Settings › Rewards; the claimed state links to it when
     * given (omitted while Settings is already showing).
     */
    readonly openSettings?: () => void;
}

/** What one tap starts: the claim, or the warning before claiming again. */
type RyveHandoffMode = "claim" | "claim-again";

/**
 * The stations a claim from this device covers and how many of them Ryve
 * on this device reports claimed (always 0 off Android, without a report,
 * or while Ryve is not installed).
 */
export interface RyveClaimSummary {
    readonly identities: readonly string[];
    readonly claimed: number;
}

const NO_STATIONS: readonly string[] = [];

/** The browser kind the web claim modal adapts to (`ryveModalLayout`). */
function detectRyveWebDevice(): RyveWebDevice {
    return isMobileWebDevice() ? "mobile" : "desktop";
}

/**
 * The one OAT / Settings › Rewards handoff owner. Every tap opens the Ryve
 * claim modal (`RyveClaimModal`), morphing out of the tapped control, on Android and web:
 *
 * - The claim comes from one snapshot (`planRyveClaim`): every eligible
 *   station as a bundle (gate ON, the default) or one station (gate OFF,
 *   `EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=0`).
 * - Android: `canOpenURL` decides the primary action (installed → Open in
 *   Ryve, else Get Ryve ↗); the claim QR is behind Reveal QR either way.
 * - iOS (no reliable install detection, no local identity): Open in Ryve
 *   and Get Ryve ↗ with the QR; no hosted claim → Get Ryve only.
 * - Web (no install detection, no local identity): a phone browser offers
 *   Open in Ryve (or Open Ryve without a hosted claim) first and
 *   “Don’t have Ryve?” Get Ryve ↗ second; a desktop browser offers the
 *   claim QR with Get Ryve ↗ below (`ryveModalLayout`).
 * - Hosted claims not loaded yet (signed in, or the session still being
 *   restored): the modal shows a loading state and follows the snapshot
 *   (`hostedClaims`, not this hook's component) until it can plan, so an
 *   empty list is never mistaken for “no hosted claim”. A failed load (or offline, with nothing loaded) is shown
 *   truthfully; Try again fetches the snapshot again. Only where hosted
 *   claims are part of the claim: everywhere except Android with the
 *   bundle gate OFF (this device's station only).
 * - A failed plan (no local identity, malformed claim, more than 16
 *   stations) is shown truthfully in the modal; nothing is handed over, and
 *   Try again re-plans from a fresh snapshot.
 *
 * - Claim status (Android, `claimStatus`): while Ryve is installed, stations
 *   Ryve on this device reports claimed are left out. All of them claimed
 *   shows the claimed state (Open Ryve, a link to Settings › Rewards); some
 *   claims the rest and says how many were left out; no report (or Ryve
 *   not installed) is the claim above. An open modal re-plans whenever a
 *   new report arrives.
 * - Claim again (`onClaimAgain`, Settings › Rewards): a warning first, then
 *   the claim of every eligible station regardless of claim status.
 *
 * Leaving for Ryve or the store never changes the Conduit route.
 */
export function useRyveHandoff({
    hostedClaims,
    platform = Platform.OS,
    linking = systemLinking,
    bundles = ryveClaimBundlesEnabled(),
    webDevice,
    claimStatus = NO_RYVE_CLAIM_STATUS,
    openSettings,
}: RyveHandoffOptions): {
    readonly onOpenRyve: (sourceNode?: View | null) => void;
    readonly onClaimAgain: (sourceNode?: View | null) => void;
    readonly claimSummary: RyveClaimSummary;
} {
    const { openModal } = useModal();
    const keyPair = useConduitKeyPair();
    const conduitName = useConduitName();
    const snapshot = {
        hostedClaims,
        keyPair: keyPair.data,
        name: conduitName.data,
        platform,
        linking,
        bundles,
        webDevice,
        openModal,
        claimStatus,
        openSettings,
    };
    const latest = React.useRef(snapshot);
    React.useLayoutEffect(() => {
        latest.current = snapshot;
    });
    const busy = React.useRef(false);
    /**
     * The hosted `statusVersion` a successful Try again fetch left behind:
     * until the status changes, the fetched snapshot has not been
     * published yet, so the modal keeps loading rather than failing.
     */
    const refreshedAt = React.useRef<number | null>(null);
    const subscribe = React.useCallback(
        (listener: () => void) =>
            latest.current.hostedClaims.subscribe(listener),
        [],
    );
    const subscribeClaimStatus = React.useCallback(
        (listener: () => void) =>
            latest.current.claimStatus.subscribe(listener),
        [],
    );

    /**
     * The station identities Ryve on this device reports claimed, when the
     * report counts (Android, Ryve installed); otherwise none.
     */
    const knownClaimed = React.useCallback(async (): Promise<
        ReadonlySet<string> | undefined
    > => {
        const current = latest.current;
        const status = current.claimStatus.getSnapshot();
        if (
            current.platform !== "android" ||
            !status.report ||
            status.report.claimed.size === 0
        )
            return undefined;
        const installed =
            status.assumeRyveInstalled ||
            (await current.linking.canOpenURL(RYVE_CONDUITS_DEEP_LINK));
        return honoursRyveClaimReport(current.platform, installed, status)
            ? status.report.claimed
            : undefined;
    }, []);

    /**
     * Plans one tap from the latest snapshot; `ignoreStatus` (Claim again)
     * hands over every eligible station.
     */
    const planClaim = React.useCallback(
        async (ignoreStatus: boolean): Promise<RyveModalState> => {
            const current = latest.current;
            const hosted = current.hostedClaims.getSnapshot();
            const hostedInClaim =
                current.bundles || current.platform !== "android";
            if (hostedInClaim && hosted.status !== "ready")
                return hosted.status === "loading" ||
                    refreshedAt.current === hosted.statusVersion
                    ? { kind: "loading" }
                    : {
                          kind: "failure",
                          reason: { kind: "hosted-unavailable" },
                      };
            const planned = planRyveClaim({
                platform: current.platform,
                localClaim: localRyveClaim(current.keyPair),
                hostedClaims: hosted.claims,
                stationName: current.name,
                bundles: current.bundles,
                claimed: ignoreStatus ? undefined : await knownClaimed(),
            });
            switch (planned.kind) {
                case "link":
                    return {
                        kind: "claim",
                        link: planned.link,
                        installed:
                            current.platform === "android"
                                ? await current.linking.canOpenURL(planned.link)
                                : null,
                        ...(planned.alreadyClaimed
                            ? { alreadyClaimed: planned.alreadyClaimed }
                            : {}),
                    };
                case "claimed":
                    return { kind: "claimed" };
                case "none":
                    return current.platform === "android"
                        ? {
                              kind: "failure",
                              reason: { kind: "identity-unavailable" },
                          }
                        : { kind: "get" };
                case "unavailable":
                    return {
                        kind: "failure",
                        reason: { kind: "identity-unavailable" },
                    };
                case "invalid":
                    return {
                        kind: "failure",
                        reason: { kind: "invalid-claim" },
                    };
                case "too-many":
                    return {
                        kind: "failure",
                        reason: { kind: "too-many", count: planned.count },
                    };
            }
        },
        [knownClaimed],
    );
    const plan = React.useCallback(() => planClaim(false), [planClaim]);
    const planAll = React.useCallback(() => planClaim(true), [planClaim]);

    /**
     * Try again: after a failed hosted load, fetch it again first (the
     * modal then follows the snapshot); otherwise re-plan.
     */
    const retryWith = React.useCallback(
        async (
            replan: () => Promise<RyveModalState>,
        ): Promise<RyveModalState> => {
            const source = latest.current.hostedClaims;
            const before = source.getSnapshot();
            if (before.status === "error") {
                try {
                    await before.refresh?.();
                } catch {
                    return {
                        kind: "failure",
                        reason: { kind: "hosted-unavailable" },
                    };
                }
                // Its snapshot may not be published yet: keep loading until
                // the status changes (the modal follows the source from there).
                const after = source.getSnapshot();
                if (after.status === "error")
                    refreshedAt.current = after.statusVersion;
            }
            return replan();
        },
        [],
    );
    const retry = React.useCallback(() => retryWith(plan), [plan, retryWith]);
    const retryAll = React.useCallback(
        () => retryWith(planAll),
        [planAll, retryWith],
    );

    const launch = React.useCallback(
        async (
            source: ModalSourceRect | null,
            mode: RyveHandoffMode,
        ): Promise<void> => {
            const again = mode === "claim-again";
            const statusAtPlan = latest.current.claimStatus.getSnapshot();
            const initial: RyveModalState = again
                ? { kind: "claim-again" }
                : await plan();
            const current = latest.current;
            const openSettings = current.openSettings;
            current.openModal(
                <RyveClaimModal
                    source={source}
                    initial={initial}
                    webDevice={
                        current.platform === "web"
                            ? (current.webDevice ?? detectRyveWebDevice())
                            : null
                    }
                    replan={again ? planAll : plan}
                    retry={again ? retryAll : retry}
                    subscribe={subscribe}
                    subscribeClaimStatus={
                        again ? undefined : subscribeClaimStatus
                    }
                    claimStatusChangedSinceInitial={() =>
                        latest.current.claimStatus.getSnapshot() !==
                        statusAtPlan
                    }
                    openLink={async (url) => {
                        await latest.current.linking.openURL(url);
                    }}
                    openStore={async () => {
                        await latest.current.linking.openURL(
                            getRyveInstallUrl(latest.current.platform),
                        );
                    }}
                    openSettings={openSettings}
                />,
            );
        },
        [plan, planAll, retry, retryAll, subscribe, subscribeClaimStatus],
    );

    const start = React.useCallback(
        (sourceNode: View | null | undefined, mode: RyveHandoffMode) => {
            if (busy.current) return;
            busy.current = true;
            // E2E builds included.
            if (latest.current.platform !== "web")
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            void (async () => {
                try {
                    await launch(
                        await measureModalSource(sourceNode ?? null),
                        mode,
                    );
                } finally {
                    busy.current = false;
                }
            })();
        },
        [launch],
    );
    const onOpenRyve = React.useCallback(
        (sourceNode?: View | null) => start(sourceNode, "claim"),
        [start],
    );
    const onClaimAgain = React.useCallback(
        (sourceNode?: View | null) => start(sourceNode, "claim-again"),
        [start],
    );

    const hostedSnapshot = React.useSyncExternalStore(
        hostedClaims.subscribe,
        hostedClaims.getSnapshot,
    );
    const statusSnapshot = React.useSyncExternalStore(
        claimStatus.subscribe,
        claimStatus.getSnapshot,
    );
    const identities = React.useMemo(
        () =>
            ryveClaimStationIdentities({
                platform,
                localClaim: localRyveClaim(keyPair.data),
                hostedClaims: hostedSnapshot.claims,
                bundles,
            }) ?? NO_STATIONS,
        [bundles, hostedSnapshot.claims, keyPair.data, platform],
    );
    const claimed = countClaimedRyveStations(
        identities,
        platform,
        statusSnapshot,
    );
    const claimSummary = React.useMemo(
        () => ({ identities, claimed }),
        [claimed, identities],
    );

    return React.useMemo(
        () => ({ onOpenRyve, onClaimAgain, claimSummary }),
        [claimSummary, onClaimAgain, onOpenRyve],
    );
}
