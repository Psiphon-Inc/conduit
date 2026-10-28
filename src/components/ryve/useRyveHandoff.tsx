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
import { isE2E } from "@/src/common/e2e";
import { useModal } from "@/src/components/ModalStore";
import { RyveClaimModalContent } from "@/src/components/RyveCallToAction";
import {
    type ModalSourceRect,
    measureModalSource,
} from "@/src/components/home/MorphModalPanel";
import {
    GetRyveModal,
    RyveExplainerModal,
    RyveFailureModal,
    type RyveFailureReason,
} from "@/src/components/ryve/RyveHandoffModals";
import {
    type RyveFirstUseStore,
    localRyveClaim,
    planRyveClaim,
    ryveClaimBundlesEnabled,
    ryveFirstUseStore,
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

interface BrowserWindowHandle {
    opener: unknown;
}

/**
 * expo-linking's web `openURL` assigns `window.location`, navigating this
 * tab away from Conduit (its route and state would be lost); web store/site
 * links therefore open in a new tab (a blocked tab rejects, so the panel
 * reports it). The Ryve deep link keeps expo-linking (assigning a custom
 * scheme hands it to the OS and leaves the page in place).
 */
async function openSystemURL(url: string): Promise<void> {
    const open = (
        globalThis as {
            open?: (url: string, target: string) => BrowserWindowHandle | null;
        }
    ).open;
    if (Platform.OS === "web" && /^https?:/i.test(url) && open) {
        const tab = open(url, "_blank");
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

/**
 * Runs `run` on the next frame: a follow-on modal opened after another one
 * closed is created once ModalStore has restored focus to the original
 * trigger, so web focus returns there again when the follow-on closes.
 */
function nextFrame(run: () => void): void {
    if (typeof requestAnimationFrame === "function")
        requestAnimationFrame(() => run());
    else setTimeout(run, 0);
}

export interface RyveHandoffOptions {
    /** Every hosted claim in the snapshot (`ConduitActions.hostedRyveClaims`). */
    readonly hostedClaims: readonly RyveClaimMaterial[];
    readonly platform?: string;
    readonly linking?: RyveLinking;
    readonly firstUse?: RyveFirstUseStore;
    /** Claim bundle release gate (default `RYVE_CLAIM_BUNDLES_ENABLED`). */
    readonly bundles?: boolean;
}

/**
 * The one OAT / Settings › Rewards handoff owner (option C,
 * ), guided by fewest taps:
 *
 * - The claim comes from one snapshot (`planRyveClaim`): every eligible
 *   station as a bundle (gate ON, the default) or one station (gate OFF,
 *   `EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=0`). A failed
 *   plan (no local identity, malformed claim, more than 16 stations) shows
 *   a truthful failure; nothing is handed over.
 * - Android: `canOpenURL` first. Not installed → Get Ryve on every tap,
 *   the first included (the explainer is not shown or consumed). Installed:
 *   the first tap (`ryveExplainerSeen`, consumed when shown whatever
 *   follows) shows the explainer, Open Ryve then opens Ryve; later taps
 *   open Ryve's Conduits screen directly. A refused open → failure.
 * - Web/iOS (no install detection, no local identity): a claim opens one
 *   panel (Open in Ryve + QR + Get Ryve), titled with the explainer copy on
 *   the first tap (consuming it); no claim → Get Ryve (not consumed).
 *
 * Leaving for Ryve or the store never changes the Conduit route, and no
 * modal is left open behind it.
 */
export function useRyveHandoff({
    hostedClaims,
    platform = Platform.OS,
    linking = systemLinking,
    firstUse = ryveFirstUseStore,
    bundles = ryveClaimBundlesEnabled(),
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
        firstUse,
        bundles,
        openModal,
    };
    const latest = React.useRef(snapshot);
    React.useLayoutEffect(() => {
        latest.current = snapshot;
    });
    const busy = React.useRef(false);

    const launch = React.useCallback(
        async (source: ModalSourceRect | null): Promise<void> => {
            const current = latest.current;
            const retry = () => nextFrame(() => void launch(null));
            const fail = (reason: RyveFailureReason) =>
                current.openModal(
                    <RyveFailureModal
                        source={source}
                        reason={reason}
                        onRetry={retry}
                    />,
                );
            const openStore = async () => {
                await current.linking.openURL(
                    getRyveInstallUrl(current.platform),
                );
            };
            const getRyve = () =>
                current.openModal(
                    <GetRyveModal source={source} openStore={openStore} />,
                );
            const plan = planRyveClaim({
                platform: current.platform,
                localClaim: localRyveClaim(current.keyPair),
                hostedClaims: current.hostedClaims,
                stationName: current.name,
                bundles: current.bundles,
            });
            switch (plan.kind) {
                case "link":
                    break;
                case "none":
                    if (current.platform === "android")
                        fail({ kind: "identity-unavailable" });
                    else getRyve();
                    return;
                case "unavailable":
                    fail({ kind: "identity-unavailable" });
                    return;
                case "invalid":
                    fail({ kind: "invalid-claim" });
                    return;
                case "too-many":
                    fail({ kind: "too-many", count: plan.count });
                    return;
            }
            const { link } = plan;
            if (current.platform !== "android") {
                const first = !(await current.firstUse.hasSeen());
                if (first) await current.firstUse.markSeen();
                current.openModal(
                    <RyveClaimModalContent
                        link={link}
                        source={source}
                        firstUse={first}
                        openLink={async (url) => {
                            await current.linking.openURL(url);
                        }}
                        openStore={openStore}
                    />,
                );
                return;
            }
            if (!(await current.linking.canOpenURL(link))) {
                getRyve();
                return;
            }
            const open = async () => {
                try {
                    await current.linking.openURL(link);
                } catch {
                    fail({ kind: "open-failed" });
                }
            };
            if (!(await current.firstUse.hasSeen())) {
                // Consumed when shown: Open Ryve, Not now, X, scrim, Escape
                // and Back all leave it seen.
                await current.firstUse.markSeen();
                current.openModal(
                    <RyveExplainerModal
                        source={source}
                        onOpenRyve={() => nextFrame(() => void open())}
                    />,
                );
                return;
            }
            await open();
        },
        [],
    );

    const onOpenRyve = React.useCallback(
        (sourceNode?: View | null) => {
            if (busy.current) return;
            busy.current = true;
            if (latest.current.platform !== "web" && !isE2E())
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
