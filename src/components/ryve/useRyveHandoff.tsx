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
} from "@/src/components/ryve/RyveHandoffModals";
import {
    type RyveFirstUseStore,
    buildRyveHandoffLink,
    localRyveClaim,
    ryveFirstUseStore,
    selectRyveClaim,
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
 * On web, expo-linking replaces the current page, which would drop the
 * Conduit route/state; web store/site links open in a new tab instead (a
 * blocked tab rejects, so the panel reports it). The Ryve deep link keeps
 * expo-linking's behaviour (the browser hands a custom scheme to the OS).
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

export interface RyveHandoffOptions {
    /** The account's hosted claim (`ConduitActions.hostedRyveClaim`). */
    readonly hostedClaim: RyveClaimMaterial | undefined;
    readonly platform?: string;
    readonly linking?: RyveLinking;
    readonly firstUse?: RyveFirstUseStore;
}

/**
 * The one OAT / Settings › Rewards handoff owner (option C, ):
 *
 * 1. First tap on this device/browser (`ryveExplainerSeen`, consumed by that
 *    tap whatever follows): the explainer, morphing from `sourceNode`.
 *    Open Ryve continues with step 2 after it closes.
 * 2. Android: build the claim for this device's station
 *    (`selectRyveClaim`), detect Ryve with `canOpenURL` and open its
 *    Conduits screen directly; not installed → Get Ryve (every tap);
 *    open refused → failure with Try again; no local identity → failure.
 * 3. Web/iOS: no reliable install detection or local identity. A hosted
 *    claim opens the claim panel (Open in Ryve + QR of the same link);
 *    none → Get Ryve.
 *
 * Leaving for Ryve or the store never changes the Conduit route, and no
 * modal is left open behind it.
 */
export function useRyveHandoff({
    hostedClaim,
    platform = Platform.OS,
    linking = systemLinking,
    firstUse = ryveFirstUseStore,
}: RyveHandoffOptions): {
    readonly onOpenRyve: (sourceNode?: View | null) => void;
} {
    const { openModal } = useModal();
    const keyPair = useConduitKeyPair();
    const conduitName = useConduitName();
    const latest = React.useRef({
        hostedClaim,
        keyPair: keyPair.data,
        name: conduitName.data,
        platform,
        linking,
        firstUse,
        openModal,
    });
    React.useLayoutEffect(() => {
        latest.current = {
            hostedClaim,
            keyPair: keyPair.data,
            name: conduitName.data,
            platform,
            linking,
            firstUse,
            openModal,
        };
    });
    const busy = React.useRef(false);

    const launch = React.useCallback(
        async (source: ModalSourceRect | null): Promise<void> => {
            const current = latest.current;
            const retry = () => void launch(null);
            const openStore = async () => {
                await current.linking.openURL(
                    getRyveInstallUrl(current.platform),
                );
            };
            const selected = selectRyveClaim({
                platform: current.platform,
                localClaim: localRyveClaim(current.keyPair),
                hostedClaim: current.hostedClaim,
            });
            let link: string | null = null;
            try {
                link = selected
                    ? buildRyveHandoffLink(selected, current.name)
                    : null;
            } catch {
                link = null;
            }
            if (current.platform !== "android") {
                current.openModal(
                    link ? (
                        <RyveClaimModalContent
                            link={link}
                            source={source}
                            openLink={async (url) => {
                                await current.linking.openURL(url);
                            }}
                            openStore={openStore}
                        />
                    ) : (
                        <GetRyveModal source={source} openStore={openStore} />
                    ),
                );
                return;
            }
            if (!link) {
                current.openModal(
                    <RyveFailureModal
                        source={source}
                        reason="identity-unavailable"
                        onRetry={retry}
                    />,
                );
                return;
            }
            if (!(await current.linking.canOpenURL(link))) {
                current.openModal(
                    <GetRyveModal source={source} openStore={openStore} />,
                );
                return;
            }
            try {
                await current.linking.openURL(link);
            } catch {
                current.openModal(
                    <RyveFailureModal
                        source={source}
                        reason="open-failed"
                        onRetry={retry}
                    />,
                );
            }
        },
        [],
    );

    const onOpenRyve = React.useCallback(
        (sourceNode?: View | null) => {
            if (busy.current) return;
            busy.current = true;
            const current = latest.current;
            if (current.platform !== "web" && !isE2E())
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            void (async () => {
                try {
                    const [source, seen] = await Promise.all([
                        measureModalSource(sourceNode ?? null),
                        current.firstUse.hasSeen(),
                    ]);
                    if (!seen) {
                        // Consumed by this tap: Open Ryve, Not now, X,
                        // scrim, Escape and Back all leave it seen.
                        await current.firstUse.markSeen();
                        current.openModal(
                            <RyveExplainerModal
                                source={source}
                                onOpenRyve={() => void launch(source)}
                            />,
                        );
                        return;
                    }
                    await launch(source);
                } finally {
                    busy.current = false;
                }
            })();
        },
        [launch],
    );

    return React.useMemo(() => ({ onOpenRyve }), [onOpenRyve]);
}
