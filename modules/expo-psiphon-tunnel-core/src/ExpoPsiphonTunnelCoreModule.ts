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
import { requireNativeModule } from "expo-modules-core";

type ExpoPsiphonTunnelCoreNativeModule = {
    /** Resolves the FeedbackWorker WorkManager request ID (scheduling only). */
    sendFeedback: (inproxyId: string) => Promise<null | string>;
    /** Resolves `succeeded | failed | retrying | pending | unknown`; never rejects on Android. */
    awaitFeedbackResult?: (
        workId: string,
        timeoutMs: number,
    ) => Promise<string>;
    logInfo: (tag: string, message: string) => void;
    logWarn: (tag: string, message: string) => void;
    logError: (tag: string, message: string) => void;
    emitCurrentInproxyState: () => void;
    toggleInProxy: (params: Record<string, unknown>) => Promise<void>;
    paramsChanged: (params: Record<string, unknown>) => Promise<void>;
    stopInProxy: () => Promise<void>;
    /** Android: the last Ryve claim status report as JSON, or null. */
    getRyveClaimStatus?: () => Promise<string | null>;
    /** Android: the Cloud station public keys Ryve may check. */
    setHostedStationPublicKeys?: (keys: string[]) => Promise<void>;
    /** Android E2E and debug builds only; release builds reject. */
    injectRyveClaimStatusForTesting?: (statusJson: string) => Promise<void>;
    addListener: (
        eventName: string,
        listener: (event: any) => void,
    ) => { remove: () => void };
};

export default requireNativeModule<ExpoPsiphonTunnelCoreNativeModule>(
    "ExpoPsiphonTunnelCoreModule",
);
