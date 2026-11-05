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
import { EventSubscription } from "expo-modules-core";

import ExpoPsiphonTunnelCoreModule from "./src/ExpoPsiphonTunnelCoreModule";

export type InproxyParameters = {
    privateKey: string;
    maxClients: number;
    maxPersonalClients?: number;
    personalCompartmentId?: string;
    limitUpstreamBytesPerSecond: number;
    limitDownstreamBytesPerSecond: number;
    reducedStartTime?: string;
    reducedEndTime?: string;
    reducedMaxClients?: number;
    reducedLimitUpstreamBytesPerSecond?: number;
    reducedLimitDownstreamBytesPerSecond?: number;
};

export type InproxyProxyState = {
    status: "RUNNING" | "STOPPED" | "UNKNOWN";
    networkState: "HAS_INTERNET" | "NO_INTERNET" | null;
    /** Android native readback, not broker health; ignore older revisions. */
    pairingConfiguration?: {
        revision: number;
        status: "persisted" | "applying" | "applied";
        personalCompartmentId: string | null;
    };
};

export type InproxyActivityStats = {
    elapsedTime: number;
    totalBytesUp: number;
    totalBytesDown: number;
    currentAnnouncingWorkers: number;
    currentConnectingClients: number;
    currentConnectedClients: number;
    dataByPeriod: {
        "1000ms": {
            bytesUp: number[];
            bytesDown: number[];
            announcingWorkers: number[];
            connectingClients: number[];
            connectedClients: number[];
            numBuckets: number;
        };
    };
};

export type InproxyEvent =
    | { type: "proxyState"; data: InproxyProxyState }
    | {
          type: "proxyError";
          data: {
              action:
                  | "inProxyStartFailed"
                  | "inProxyRestartFailed"
                  | "inProxyMustUpgrade"
                  | "unimplemented";
              message?: string;
          };
      }
    | { type: "inProxyActivityStats"; data: InproxyActivityStats };

export type IpcEvent = {
    type:
        | "bind"
        | "registerClient"
        | "unregisterClient"
        | "fetchConduitPrivateKey"
        | "fetchStationPublicKeys"
        | "reportClaimStatus"
        | "stateClient";
    data: {
        status: "accepted" | "denied" | "failed" | "invalid" | "disconnected";
        timestampMs?: number;
        caller?: string;
        activeClientCount?: number;
        message?: string;
    };
};

export class InproxyUnsupportedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "InproxyUnsupportedError";
    }
}

export function addInproxyEventListener(
    listener: (event: InproxyEvent) => void,
): EventSubscription {
    const subscription = ExpoPsiphonTunnelCoreModule.addListener(
        "inproxyEvent",
        (event: InproxyEvent) => {
            listener(event);
        },
    );
    ExpoPsiphonTunnelCoreModule.emitCurrentInproxyState();
    return subscription;
}

export function addIpcEventListener(
    listener: (event: IpcEvent) => void,
): EventSubscription {
    return ExpoPsiphonTunnelCoreModule.addListener(
        "ipcEvent",
        (event: IpcEvent) => {
            listener(event);
        },
    );
}

export function emitCurrentInproxyState(): void {
    ExpoPsiphonTunnelCoreModule.emitCurrentInproxyState();
}

export async function toggleInProxy(params: InproxyParameters): Promise<void> {
    try {
        await ExpoPsiphonTunnelCoreModule.toggleInProxy(params);
    } catch (error: any) {
        if (error?.code === "ERR_UNIMPLEMENTED") {
            throw new InproxyUnsupportedError(
                error?.message ??
                    "In-proxy station mode is not implemented on iOS",
            );
        }
        throw error;
    }
}

/** Dispatch only; Android acknowledges application through proxyState.pairingConfiguration. */
export async function paramsChanged(params: InproxyParameters): Promise<void> {
    try {
        await ExpoPsiphonTunnelCoreModule.paramsChanged(params);
    } catch (error: any) {
        if (error?.code === "ERR_UNIMPLEMENTED") {
            throw new InproxyUnsupportedError(
                error?.message ??
                    "In-proxy station mode is not implemented on iOS",
            );
        }
        throw error;
    }
}

export async function stopInProxy(): Promise<void> {
    try {
        await ExpoPsiphonTunnelCoreModule.stopInProxy();
    } catch (error: any) {
        if (error?.code === "ERR_UNIMPLEMENTED") {
            throw new InproxyUnsupportedError(
                error?.message ??
                    "In-proxy station mode is not implemented on iOS",
            );
        }
        throw error;
    }
}

/**
 * Android: schedules the FeedbackWorker upload and resolves its WorkManager
 * request ID. Resolution means scheduled, never uploaded; observe the result
 * with `awaitFeedbackResult`.
 */
export async function sendFeedback(inproxyId: string): Promise<null | string> {
    try {
        return await ExpoPsiphonTunnelCoreModule.sendFeedback(inproxyId);
    } catch (error: any) {
        if (error?.code === "ERR_UNIMPLEMENTED") {
            throw new InproxyUnsupportedError(
                error?.message ?? "Feedback upload is not implemented on iOS",
            );
        }
        throw error;
    }
}

/** Observed outcome of one scheduled diagnostics upload (Android). */
export type FeedbackWorkResult =
    | "succeeded"
    | "failed"
    | "retrying"
    | "pending"
    | "unknown";

/**
 * Android: observes the request returned by `sendFeedback` until the worker
 * succeeds or fails, an attempt fails and is re-enqueued (`retrying`), or
 * `timeoutMs` elapses (`pending`). Other platforms reject with
 * InproxyUnsupportedError.
 */
export async function awaitFeedbackResult(
    workId: string,
    timeoutMs: number,
): Promise<string> {
    if (typeof ExpoPsiphonTunnelCoreModule.awaitFeedbackResult !== "function") {
        throw new InproxyUnsupportedError(
            "Feedback upload observation is not implemented on this platform",
        );
    }
    return ExpoPsiphonTunnelCoreModule.awaitFeedbackResult(workId, timeoutMs);
}

export function logInfo(tag: string, message: string): void {
    ExpoPsiphonTunnelCoreModule.logInfo(tag, message);
}

export function logError(tag: string, message: string): void {
    ExpoPsiphonTunnelCoreModule.logError(tag, message);
}

export function logWarn(tag: string, message: string): void {
    ExpoPsiphonTunnelCoreModule.logWarn(tag, message);
}

/**
 * Android: the last claim status report Ryve sent through
 * `IConduitStateService.reportClaimStatus`, as stored JSON
 * (`{"schema":1,"checked":[...],"claimed":[...],"receivedAt":<ms>}`), or
 * null when there is none or the platform has no channel to Ryve.
 */
export async function getRyveClaimStatus(): Promise<string | null> {
    if (typeof ExpoPsiphonTunnelCoreModule.getRyveClaimStatus !== "function")
        return null;
    return ExpoPsiphonTunnelCoreModule.getRyveClaimStatus();
}

/** Android: called with the stored JSON whenever Ryve sends a new report. */
export function addRyveClaimStatusListener(
    listener: (statusJson: string) => void,
): EventSubscription {
    return ExpoPsiphonTunnelCoreModule.addListener(
        "ryveClaimStatus",
        (event: { status?: unknown }) => {
            if (typeof event?.status === "string") listener(event.status);
        },
    );
}

/**
 * Android: the public keys (unpadded standard base64) of the Cloud stations
 * of the account signed in on this device, which
 * `IConduitStateService.fetchStationPublicKeys` returns beside this phone's
 * station. An empty list clears them.
 */
export async function setHostedStationPublicKeys(
    keys: readonly string[],
): Promise<void> {
    if (
        typeof ExpoPsiphonTunnelCoreModule.setHostedStationPublicKeys !==
        "function"
    )
        return;
    await ExpoPsiphonTunnelCoreModule.setHostedStationPublicKeys([...keys]);
}

/**
 * Android E2E and debug builds: accepts `statusJson` as if Ryve had reported
 * it (same validation, storage and event). Release builds reject.
 */
export async function injectRyveClaimStatusForTesting(
    statusJson: string,
): Promise<void> {
    if (
        typeof ExpoPsiphonTunnelCoreModule.injectRyveClaimStatusForTesting !==
        "function"
    )
        throw new InproxyUnsupportedError(
            "Claim status injection is not available on this platform",
        );
    await ExpoPsiphonTunnelCoreModule.injectRyveClaimStatusForTesting(
        statusJson,
    );
}
