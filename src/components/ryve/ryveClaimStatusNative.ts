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
import { Platform } from "react-native";

/**
 * The native module's Ryve claim status functions (Android only; iOS and
 * web have no channel to Ryve). Loaded directly rather than through
 * `ConduitModule`, which E2E mock builds replace with a simulator: the
 * claim status channel is the same native code in every Android build.
 */
export interface RyveClaimStatusNative {
    /** The stored report JSON, or null. */
    readonly readStatus: () => Promise<string | null>;
    /** Calls `listener` with the stored JSON of each new report. */
    readonly addStatusListener: (listener: (statusJson: string) => void) => {
        remove: () => void;
    };
    /** Replaces the Cloud station keys `fetchStationPublicKeys` returns. */
    readonly setHostedStationPublicKeys: (
        keys: readonly string[],
    ) => Promise<void>;
    /** E2E and debug builds: a report as if Ryve sent it. */
    readonly injectStatusForTesting: (statusJson: string) => Promise<void>;
}

interface TunnelCoreClaimStatusExports {
    readonly getRyveClaimStatus?: () => Promise<string | null>;
    readonly addRyveClaimStatusListener?: (
        listener: (statusJson: string) => void,
    ) => { remove: () => void };
    readonly setHostedStationPublicKeys?: (
        keys: readonly string[],
    ) => Promise<void>;
    readonly injectRyveClaimStatusForTesting?: (
        statusJson: string,
    ) => Promise<void>;
}

let cached: RyveClaimStatusNative | null | undefined;

function load(): RyveClaimStatusNative | null {
    let module: TunnelCoreClaimStatusExports;
    try {
        module =
            require("expo-psiphon-tunnel-core") as TunnelCoreClaimStatusExports;
    } catch {
        return null;
    }
    const {
        getRyveClaimStatus,
        addRyveClaimStatusListener,
        setHostedStationPublicKeys,
        injectRyveClaimStatusForTesting,
    } = module;
    if (
        typeof getRyveClaimStatus !== "function" ||
        typeof addRyveClaimStatusListener !== "function" ||
        typeof setHostedStationPublicKeys !== "function" ||
        typeof injectRyveClaimStatusForTesting !== "function"
    )
        return null;
    return {
        readStatus: getRyveClaimStatus,
        addStatusListener: addRyveClaimStatusListener,
        setHostedStationPublicKeys,
        injectStatusForTesting: injectRyveClaimStatusForTesting,
    };
}

/** The Android claim status channel, or null elsewhere (or when unavailable). */
export function getRyveClaimStatusNative(
    platform: string = Platform.OS,
): RyveClaimStatusNative | null {
    if (platform !== "android") return null;
    return (cached ??= load());
}
