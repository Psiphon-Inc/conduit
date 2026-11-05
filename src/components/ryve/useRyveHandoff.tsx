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
    localRyveClaim,
    planRyveClaim,
    ryveClaimBundlesEnabled,
} from "@/src/components/ryve/ryveHandoff";
import {
    type RyveClaimMaterial,
    canOpenRyveClaimDeepLink,
    getRyveInstallUrl,
} from "@/src/components/ryveClaim";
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
    /** Every hosted claim in the snapshot (`ConduitActions.hostedRyveClaims`). */
    readonly hostedClaims: readonly RyveClaimMaterial[];
    readonly platform?: string;
    readonly linking?: RyveLinking;
    /** Claim bundle release gate (default `RYVE_CLAIM_BUNDLES_ENABLED`). */
    readonly bundles?: boolean;
    /**
     * The browser on web (default `isMobileWebDevice()` at each tap);
     * ignored on native.
     */
    readonly webDevice?: RyveWebDevice;
}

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
 * - A failed plan (no local identity, malformed claim, more than 16
 *   stations) is shown truthfully in the modal; nothing is handed over, and
 *   Try again re-plans from a fresh snapshot.
 *
 * Leaving for Ryve or the store never changes the Conduit route.
 */
export function useRyveHandoff({
    hostedClaims,
    platform = Platform.OS,
    linking = systemLinking,
    bundles = ryveClaimBundlesEnabled(),
    webDevice,
}: RyveHandoffOptions): {
    readonly onOpenRyve: (sourceNode?: View | null) => void;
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
    };
    const latest = React.useRef(snapshot);
    React.useLayoutEffect(() => {
        latest.current = snapshot;
    });
    const busy = React.useRef(false);

    /** Plans one tap from the latest snapshot. */
    const plan = React.useCallback(async (): Promise<RyveModalState> => {
        const current = latest.current;
        const planned = planRyveClaim({
            platform: current.platform,
            localClaim: localRyveClaim(current.keyPair),
            hostedClaims: current.hostedClaims,
            stationName: current.name,
            bundles: current.bundles,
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
                };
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
                return { kind: "failure", reason: { kind: "invalid-claim" } };
            case "too-many":
                return {
                    kind: "failure",
                    reason: { kind: "too-many", count: planned.count },
                };
        }
    }, []);

    const launch = React.useCallback(
        async (source: ModalSourceRect | null): Promise<void> => {
            const initial = await plan();
            const current = latest.current;
            current.openModal(
                <RyveClaimModal
                    source={source}
                    initial={initial}
                    webDevice={
                        current.platform === "web"
                            ? (current.webDevice ?? detectRyveWebDevice())
                            : null
                    }
                    replan={plan}
                    openLink={async (url) => {
                        await latest.current.linking.openURL(url);
                    }}
                    openStore={async () => {
                        await latest.current.linking.openURL(
                            getRyveInstallUrl(latest.current.platform),
                        );
                    }}
                />,
            );
        },
        [plan],
    );

    const onOpenRyve = React.useCallback(
        (sourceNode?: View | null) => {
            if (busy.current) return;
            busy.current = true;
            // E2E builds included.
            if (latest.current.platform !== "web")
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            void (async () => {
                try {
                    await launch(await measureModalSource(sourceNode ?? null));
                } finally {
                    busy.current = false;
                }
            })();
        },
        [launch],
    );

    return React.useMemo(() => ({ onOpenRyve }), [onOpenRyve]);
}
