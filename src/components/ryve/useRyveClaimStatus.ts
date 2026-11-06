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
import React from "react";
import { AppState, Platform } from "react-native";

import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import {
    type RyveClaimStatusStore,
    createRyveClaimStatusStore,
    hostedStationPublicKeys,
    parseRyveClaimReport,
} from "@/src/components/ryve/ryveClaimStatus";
import {
    type RyveClaimStatusNative,
    getRyveClaimStatusNative,
} from "@/src/components/ryve/ryveClaimStatusNative";
import { canOpenRyveClaimDeepLink } from "@/src/components/ryveClaim";
import { RYVE_CONDUITS_DEEP_LINK } from "@/src/constants";
import { type ConduitView } from "@/src/hosted/contracts";

export interface RyveClaimStatusOwnerOptions {
    /** The hosted account signed in on this device, as of this render. */
    readonly hosted: {
        /** False until the stored session has been restored. */
        readonly initialSessionResolved: boolean;
        readonly accountId: string | null;
        /** The account's conduits snapshot has loaded. */
        readonly snapshotLoaded: boolean;
        readonly conduits: readonly ConduitView[];
    };
    readonly platform?: string;
    readonly native?: RyveClaimStatusNative | null;
    /** Android install detection for Ryve (default `canOpenURL`). */
    readonly canOpenRyve?: () => Promise<boolean>;
}

const detectRyve = () => canOpenRyveClaimDeepLink(RYVE_CONDUITS_DEEP_LINK);

/**
 * Owns Ryve's claim status on Android (`ConduitActionsProvider`):
 *
 * - Reads the stored report on start and on every foreground, follows the
 *   native `ryveClaimStatus` event, and re-checks whether Ryve is installed
 *   at the same moments.
 * - Publishes the public keys of the signed-in account's Cloud stations to
 *   the native module (`fetchStationPublicKeys`) whenever they change:
 *   none once signed out, none while a different account's conduits load.
 *
 * Elsewhere the store stays empty and nothing native is called.
 */
export function useRyveClaimStatusOwner({
    hosted,
    platform = Platform.OS,
    native = getRyveClaimStatusNative(platform),
    canOpenRyve = detectRyve,
}: RyveClaimStatusOwnerOptions): RyveClaimStatusStore {
    const [store] = React.useState(createRyveClaimStatusStore);
    const latest = React.useRef(canOpenRyve);
    React.useLayoutEffect(() => {
        latest.current = canOpenRyve;
    });

    React.useEffect(() => {
        if (!native) return;
        let active = true;
        // Reads, events and install checks resolve out of order. Each takes
        // a ticket when it starts; a result is applied only if no newer one
        // has been applied, so a read that began before the latest event
        // (or an older check) never restores an older state.
        let issued = 0;
        let appliedReport = 0;
        let appliedInstalled = 0;
        const refreshInstalled = () => {
            const ticket = ++issued;
            const apply = (installed: boolean) => {
                if (!active || ticket < appliedInstalled) return;
                appliedInstalled = ticket;
                store.publish({ ryveInstalled: installed });
            };
            void latest.current().then(apply, () => apply(false));
        };
        const read = () => {
            const ticket = ++issued;
            void native.readStatus().then(
                (json) => {
                    if (!active || ticket < appliedReport) return;
                    appliedReport = ticket;
                    store.publish({ report: parseRyveClaimReport(json) });
                },
                (error: unknown) =>
                    timedLog(
                        `Ryve claim status not read: ${toErrorString(error)}`,
                    ),
            );
        };
        const subscription = native.addStatusListener((json) => {
            appliedReport = ++issued;
            store.publish({ report: parseRyveClaimReport(json) });
            refreshInstalled();
        });
        const appState = AppState.addEventListener("change", (next) => {
            if (next !== "active") return;
            read();
            refreshInstalled();
        });
        read();
        refreshInstalled();
        return () => {
            active = false;
            subscription.remove();
            appState.remove();
        };
    }, [native, store]);

    const { initialSessionResolved, accountId, snapshotLoaded, conduits } =
        hosted;
    const hostedKeys = React.useMemo(
        () => hostedStationPublicKeys(conduits),
        [conduits],
    );
    const pushed = React.useRef<{
        readonly accountId: string | null;
        readonly keys: string;
    } | null>(null);
    React.useEffect(() => {
        if (!native || !initialSessionResolved) return;
        let keys: readonly string[] | null;
        if (accountId == null) keys = [];
        else if (snapshotLoaded) keys = hostedKeys;
        // Another account's keys must not linger while this one's load.
        else if (pushed.current && pushed.current.accountId !== accountId)
            keys = [];
        else keys = null;
        if (keys == null) return;
        const serialized = keys.join(",");
        if (
            pushed.current?.accountId === accountId &&
            pushed.current.keys === serialized
        )
            return;
        pushed.current = { accountId, keys: serialized };
        void native.setHostedStationPublicKeys(keys).catch((error: unknown) => {
            pushed.current = null;
            timedLog(
                `Cloud station keys not published: ${toErrorString(error)}`,
            );
        });
    }, [accountId, hostedKeys, initialSessionResolved, native, snapshotLoaded]);

    return store;
}
