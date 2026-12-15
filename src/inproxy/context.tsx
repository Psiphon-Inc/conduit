/*
 * Copyright (c) 2024, Psiphon Inc.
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
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";

import { useConduitKeyPair } from "@/src/auth/hooks";
import { keyPairToBase64nopad } from "@/src/common/cryptography";
import { isE2EMockProxy } from "@/src/common/e2e";
import { unpackErrorMessage, wrapError } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import {
    ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
    ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY,
    ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_END_TIME_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_LIMIT_BYTES_PER_SECOND_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_MAX_CLIENTS_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_START_TIME_KEY,
    DEFAULT_INPROXY_LIMIT_BYTES_PER_SECOND,
    DEFAULT_INPROXY_MAX_CLIENTS,
    INPROXY_MAX_CLIENTS_MAX,
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
    QUERYKEY_INPROXY_ACTIVITY_SEGMENTS,
    QUERYKEY_INPROXY_ACTIVITY_STATS_READY,
    QUERYKEY_INPROXY_CURRENT_ANNOUNCING_WORKERS,
    QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_CONNECTING_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_IPC_EVENTS,
    QUERYKEY_INPROXY_MUST_UPGRADE,
    QUERYKEY_INPROXY_REGIONAL_BREAKDOWN_BY_WINDOW,
    QUERYKEY_INPROXY_STATUS,
    QUERYKEY_INPROXY_TOTAL_BYTES_TRANSFERRED,
} from "@/src/constants";
import { useAndroidPersonalCompartmentId } from "@/src/hooks";
import { type ConduitModuleAPI, getConduitModule } from "@/src/inproxy/module";
import {
    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
    type PairingConfiguration,
} from "@/src/inproxy/pairingConfiguration";
import {
    INPROXY_LAST_FAILURE_QUERY_KEY,
    type InproxyFailureReport,
} from "@/src/inproxy/proxyFailures";
import {
    InproxyRuntimeSettings,
    type RuntimeDispatchResult,
    type RuntimeSelectionGuard,
} from "@/src/inproxy/runtimeSettings";
import { RuntimeSettingsContext } from "@/src/inproxy/runtimeSettingsReact";
import { parseStoredRuntimeParameters } from "@/src/inproxy/storedRuntimeParameters";
import {
    type DiagnosticsSendResult,
    FeedbackWorkResultSchema,
    InproxyActivityStats,
    InproxyActivityStatsSchema,
    InproxyContextValue,
    InproxyEvent,
    InproxyParameters,
    InproxyParametersSchema,
    InproxyStatusEnum,
    InproxyStatusEnumSchema,
    IpcEvent,
    IpcEventSchema,
    ProxyError,
    ProxyErrorSchema,
    ProxyState,
    ProxyStateSchema,
} from "@/src/inproxy/types";
import {
    getDefaultInproxyParameters,
    getProxyId,
    getZeroedInproxyActivityStats,
    resolveMaxPersonalClients,
} from "@/src/inproxy/utils";
import { generatePersonalCompartmentId } from "@/src/pairing/compartmentId";
import { reconcileAndroidPersonalCompartmentId } from "@/src/personalCompartmentId";
import { playSound } from "@/src/sound";

const InproxyContext = createContext<InproxyContextValue | null>(null);
const DASHBOARD_STATS_THROTTLE_MS = 5_000;
const MAX_IPC_EVENT_HISTORY = 20;
const RUNTIME_DISPATCH_TIMEOUT_MS = 15_000;
// Older app versions stored one rate for both directions. New writes keep each direction.
const DOWNSTREAM_STORAGE_KEY = "InproxyLimitDownstreamBytesPerSecond";
const REDUCED_DOWNSTREAM_STORAGE_KEY =
    "InproxyReducedLimitDownstreamBytesPerSecond";

/** How long Settings waits for the scheduled upload before reporting "queued". */
export const DIAGNOSTICS_RESULT_TIMEOUT_MS = 60_000;

/**
 * Schedules FeedbackWorker and maps its observed WorkManager outcome. Only a
 * worker success is "sent"; an unobservable request (no ID, no observer,
 * observation error or timeout) is "queued". Scheduling errors reject.
 */
export async function sendFeedbackThroughModule(
    module: Pick<ConduitModuleAPI, "sendFeedback" | "awaitFeedbackResult">,
    inproxyId: string,
    timeoutMs: number = DIAGNOSTICS_RESULT_TIMEOUT_MS,
): Promise<DiagnosticsSendResult> {
    const workId = await module.sendFeedback(inproxyId);
    const observe = module.awaitFeedbackResult;
    if (typeof workId !== "string" || workId.length === 0 || !observe) {
        return "queued";
    }
    let observed: unknown;
    try {
        observed = await observe(workId, timeoutMs);
    } catch {
        // Scheduled, but the result cannot be read: do not claim either way.
        return "queued";
    }
    const parsed = FeedbackWorkResultSchema.safeParse(observed);
    if (!parsed.success) return "queued";
    switch (parsed.data) {
        case "succeeded":
            return "sent";
        case "pending":
            return "queued";
        case "failed":
        case "retrying":
        case "unknown":
            return "failed";
    }
}

export function useInproxyContext(): InproxyContextValue {
    const value = useContext(InproxyContext);
    if (!value) {
        throw new Error(
            "useInproxyContext must be used within a InproxyProvider",
        );
    }

    return value;
}

/**
 * The InproxyProvider exposes the ConduitModule API.
 */
export function InproxyProvider({
    children,
    module: providedModule,
}: {
    children: React.ReactNode;
    module?: ConduitModuleAPI;
}) {
    const ConduitModule = providedModule ?? getConduitModule();
    const conduitKeyPair = useConduitKeyPair();
    const androidPersonalCompartmentIdQuery = useAndroidPersonalCompartmentId();
    const androidPersonalCompartmentId = androidPersonalCompartmentIdQuery.data;
    const isPersonalPairingReady =
        Platform.OS !== "android" ||
        isE2EMockProxy() ||
        androidPersonalCompartmentId != null;

    // This provider handles tracking the user-selected Inproxy parameters, and
    // persisting them in AsyncStorage.
    const [inproxyParameters, setInproxyParameters] =
        useState<InproxyParameters>(getDefaultInproxyParameters());
    // Storage can advance while a running station still needs restart consent.
    // Keep app-start parameters separate from the running control baseline.
    const nextStartParametersRef = useRef(inproxyParameters);

    // This provider makes use of react-query to track the data emitted by the
    // native module. When an event is received, the provider updates the query
    // data for the corresponding useQuery cache. The hooks the app uses to read
    // these values are implemented in `hooks.ts`.
    const queryClient = useQueryClient();
    const lastDashboardStatsUpdateAtMsRef = useRef(0);
    const lastInproxyStatusRef = useRef<InproxyStatusEnum | null>(null);
    // Set on user-initiated starts so background auto-reconnects do not
    // replay the activation sound.
    const armedForActivationSoundRef = useRef(false);
    const parameterSelectionRevisionRef = useRef(0);
    const parameterWritesRef = useRef(Promise.resolve());
    const latestPairingRevisionRef = useRef(-1);
    const failureSequenceRef = useRef(0);
    const runtimeSelectionRef = useRef(selectRuntimeParameters);
    runtimeSelectionRef.current = selectRuntimeParameters;
    const reloadParametersRef = useRef(reloadInproxyParameters);
    reloadParametersRef.current = reloadInproxyParameters;
    const [runtimeSettings] = useState(
        () =>
            new InproxyRuntimeSettings(inproxyParameters, {
                select: (params, guard) =>
                    runtimeSelectionRef.current(params, guard),
                reload: () => reloadParametersRef.current(),
            }),
    );

    useEffect(() => {
        runtimeSettings.activate();
        return () => runtimeSettings.dispose();
    }, [runtimeSettings]);

    useEffect(() => {
        // this manages InproxyEvent subscription and connects it to the handler
        let active = true;
        queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, null);
        runtimeSettings.observe(
            lastInproxyStatusRef.current ?? "UNKNOWN",
            null,
        );
        const subscription = ConduitModule.addInproxyEventListener((event) => {
            if (active) handleInproxyEvent(event);
        });
        timedLog("InproxyEvent subscription added");

        return () => {
            active = false;
            subscription.remove();
            queryClient.setQueryData(
                NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                null,
            );
            runtimeSettings.observe(
                lastInproxyStatusRef.current ?? "UNKNOWN",
                null,
            );
            timedLog("InproxyEvent subscription removed");
        };
    }, [ConduitModule, queryClient]);

    useEffect(() => {
        const subscription = ConduitModule.addIpcEventListener(handleIpcEvent);
        timedLog("IpcEvent subscription added");

        return () => {
            subscription.remove();
            timedLog("IpcEvent subscription removed");
        };
    }, []);

    useEffect(() => {
        const subscription = AppState.addEventListener(
            "change",
            (nextState) => {
                if (nextState === "active") {
                    queryClient.setQueryData(
                        NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                        null,
                    );
                    runtimeSettings.observe(
                        lastInproxyStatusRef.current ?? "UNKNOWN",
                        null,
                    );
                    ConduitModule.emitCurrentInproxyState();
                }
            },
        );
        return () => {
            subscription.remove();
        };
    }, []);

    function handleInproxyEvent(inproxyEvent: InproxyEvent): void {
        switch (inproxyEvent.type) {
            case "proxyState":
                try {
                    const parsedProxyState = ProxyStateSchema.safeParse(
                        inproxyEvent.data,
                    );
                    if (parsedProxyState.success) {
                        handleProxyState(parsedProxyState.data);
                        break;
                    }

                    queryClient.setQueryData(
                        NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                        null,
                    );
                    // Zod errors can contain payload values, including private identity.
                    runtimeSettings.observe(
                        lastInproxyStatusRef.current ?? "UNKNOWN",
                        null,
                    );
                    logErrorToDiagnostic(
                        new Error(
                            "Invalid native proxy state; pairing unavailable",
                        ),
                    );
                    const fallbackStatus = ProxyStateSchema.pick({
                        status: true,
                    }).safeParse(inproxyEvent.data);
                    if (fallbackStatus.success) {
                        handleProxyState({
                            status: fallbackStatus.data.status,
                            networkState: null,
                        });
                        break;
                    }

                    break;
                } catch (error) {
                    logErrorToDiagnostic(
                        wrapError(error, "Failed to handle proxyState"),
                    );
                }
                break;
            case "proxyError":
                try {
                    handleProxyError(ProxyErrorSchema.parse(inproxyEvent.data));
                } catch (error) {
                    logErrorToDiagnostic(
                        wrapError(error, "Failed to handle proxyError"),
                    );
                }
                break;
            case "inProxyActivityStats":
                try {
                    handleInproxyActivityStats(
                        InproxyActivityStatsSchema.parse(inproxyEvent.data),
                    );
                } catch (error) {
                    logErrorToDiagnostic(
                        wrapError(
                            error,
                            "Failed to handle inproxyActivityStats",
                        ),
                    );
                }
                break;
            default:
                logErrorToDiagnostic(
                    new Error(`Unhandled event type: ${inproxyEvent.type}`),
                );
        }
    }

    function handleProxyState(proxyState: ProxyState): void {
        const pairingConfiguration = proxyState.pairingConfiguration;
        if (
            pairingConfiguration &&
            pairingConfiguration.revision >= latestPairingRevisionRef.current
        ) {
            latestPairingRevisionRef.current = pairingConfiguration.revision;
            queryClient.setQueryData<PairingConfiguration | null>(
                NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                (current) =>
                    !current || pairingConfiguration.revision > current.revision
                        ? pairingConfiguration
                        : current,
            );
        }
        const inproxyStatus = InproxyStatusEnumSchema.parse(proxyState.status);
        runtimeSettings.observe(inproxyStatus, pairingConfiguration);
        const previousStatus = lastInproxyStatusRef.current;
        lastInproxyStatusRef.current = inproxyStatus;

        queryClient.setQueryData([QUERYKEY_INPROXY_STATUS], inproxyStatus);
        if (inproxyStatus === "RUNNING" && previousStatus !== "RUNNING") {
            queryClient.setQueryData(
                [QUERYKEY_INPROXY_ACTIVITY_STATS_READY],
                false,
            );
            if (armedForActivationSoundRef.current) {
                armedForActivationSoundRef.current = false;
                playSound("stationGoingLive");
            }
        }
        if (previousStatus === "RUNNING" && inproxyStatus === "STOPPED") {
            playSound("stationGoingOffline");
        }
        // The module does not send an update for ActivityData when the Inproxy
        // is stopped, so reset it when we receive a non-running status.
        if (inproxyStatus !== "RUNNING") {
            queryClient.setQueryData(
                [QUERYKEY_INPROXY_ACTIVITY_STATS_READY],
                false,
            );
            handleInproxyActivityStats(getZeroedInproxyActivityStats(), {
                forceDashboardStatsUpdate: true,
                markActivityStatsReady: false,
            });
        }
        // NOTE: proxyState.networkState is currently ignored
    }

    function handleProxyError(inproxyError: ProxyError): void {
        if (inproxyError.action === "inProxyRestartFailed")
            runtimeSettings.restartFailed();
        if (
            inproxyError.action === "inProxyStartFailed" ||
            inproxyError.action === "inProxyRestartFailed"
        ) {
            // Typed, sequenced signal so Home can roll back an optimistic start
            // immediately instead of waiting for its deadline backstop. The
            // sequence continues from the cached report, so a remounted
            // provider (same QueryClient) never publishes a sequence at or
            // below one a consumer already recorded as its request baseline.
            const cached = queryClient.getQueryData<InproxyFailureReport>(
                INPROXY_LAST_FAILURE_QUERY_KEY,
            );
            failureSequenceRef.current =
                Math.max(failureSequenceRef.current, cached?.sequence ?? 0) + 1;
            queryClient.setQueryData<InproxyFailureReport>(
                INPROXY_LAST_FAILURE_QUERY_KEY,
                {
                    action: inproxyError.action,
                    sequence: failureSequenceRef.current,
                },
            );
        }
        if (inproxyError.action !== "unimplemented") {
            playSound("warningAlert");
        }
        if (inproxyError.action === "inProxyMustUpgrade") {
            queryClient.setQueryData([QUERYKEY_INPROXY_MUST_UPGRADE], true);
        } else {
            // TODO: display other errors in UI?
        }
    }

    function handleIpcEvent(ipcEvent: IpcEvent): void {
        try {
            const parsedIpcEvent = IpcEventSchema.parse(ipcEvent);
            const details = [
                parsedIpcEvent.data.caller,
                parsedIpcEvent.data.activeClientCount != null
                    ? `activeClients=${parsedIpcEvent.data.activeClientCount}`
                    : null,
                parsedIpcEvent.data.message ?? null,
            ]
                .filter((value) => value != null && value !== "")
                .join(" | ");
            timedLog(
                `IPC: ${parsedIpcEvent.type} ${parsedIpcEvent.data.status}${details ? ` | ${details}` : ""}`,
            );
            queryClient.setQueryData(
                [QUERYKEY_INPROXY_IPC_EVENTS],
                (current: IpcEvent[] | undefined) =>
                    [parsedIpcEvent, ...(current ?? [])].slice(
                        0,
                        MAX_IPC_EVENT_HISTORY,
                    ),
            );
        } catch (error) {
            logErrorToDiagnostic(wrapError(error, "Failed to handle ipcEvent"));
        }
    }

    function handleInproxyActivityStats(
        inproxyActivityStats: InproxyActivityStats,
        options?: {
            forceDashboardStatsUpdate?: boolean;
            markActivityStatsReady?: boolean;
        },
    ): void {
        if (options?.markActivityStatsReady !== false) {
            queryClient.setQueryData(
                [QUERYKEY_INPROXY_ACTIVITY_STATS_READY],
                true,
            );
        }
        // Restart consent reads the same Public + Personal gauges Home shows
        // (never below the total gauge, in case segments are absent). Zeroed
        // placeholder stats (not running) leave the count unknown.
        runtimeSettings.observeConnectedPeers(
            options?.markActivityStatsReady === false
                ? null
                : Math.max(
                      inproxyActivityStats.currentConnectedClients,
                      inproxyActivityStats.segments.common
                          .currentConnectedClients +
                          inproxyActivityStats.segments.personal
                              .currentConnectedClients,
                  ),
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_ANNOUNCING_WORKERS],
            inproxyActivityStats.currentAnnouncingWorkers,
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS],
            inproxyActivityStats.currentConnectedClients,
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS],
            inproxyActivityStats.segments.personal.currentConnectedClients,
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS],
            inproxyActivityStats.segments.common.currentConnectedClients,
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_CONNECTING_CLIENTS],
            inproxyActivityStats.currentConnectingClients,
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_TOTAL_BYTES_TRANSFERRED],
            inproxyActivityStats.totalBytesUp +
                inproxyActivityStats.totalBytesDown,
        );

        const nowMs = Date.now();
        const shouldUpdateDashboardStats =
            options?.forceDashboardStatsUpdate === true ||
            nowMs - lastDashboardStatsUpdateAtMsRef.current >=
                DASHBOARD_STATS_THROTTLE_MS;
        if (!shouldUpdateDashboardStats) {
            return;
        }

        lastDashboardStatsUpdateAtMsRef.current = nowMs;
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_ACTIVITY_SEGMENTS],
            inproxyActivityStats.segments,
        );
        queryClient.setQueryData(
            [QUERYKEY_INPROXY_REGIONAL_BREAKDOWN_BY_WINDOW],
            inproxyActivityStats.regionalBreakdownByWindow,
        );
    }

    // We store the user-controllable Inproxy settings in AsyncStorage, so that
    // they can be persisted at the application layer instead of the module
    // layer. This also allows us to have defaults that are different than what
    // the module/tunnel-core uses. The values stored in AsyncStorage will be
    // taken as the source of truth.
    async function loadInproxyParameters(revision: number) {
        if (
            !conduitKeyPair.data ||
            (Platform.OS === "android" &&
                androidPersonalCompartmentId === undefined)
        ) {
            // this shouldn't be possible as the key gets set before we render
            return;
        }
        try {
            // Retrieve stored inproxy parameters from the application layer
            const storedInproxyMaxClients = await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY,
            );
            const storedInproxyMaxPersonalClients = await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
            );

            const storedInproxyLimitBytesPerSecond = await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
            );
            const storedDownstream = await AsyncStorage.getItem(
                DOWNSTREAM_STORAGE_KEY,
            );
            const storedReducedDownstream = await AsyncStorage.getItem(
                REDUCED_DOWNSTREAM_STORAGE_KEY,
            );

            const storedInproxyReducedStartTime = await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_REDUCED_START_TIME_KEY,
            );
            const storedInproxyReducedEndTime = await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_REDUCED_END_TIME_KEY,
            );
            const storedInproxyReducedMaxClients = await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_REDUCED_MAX_CLIENTS_KEY,
            );
            const storedInproxyReducedLimitBytesPerSecond =
                await AsyncStorage.getItem(
                    ASYNCSTORAGE_INPROXY_REDUCED_LIMIT_BYTES_PER_SECOND_KEY,
                );

            const hasReducedSettings =
                storedInproxyReducedStartTime &&
                storedInproxyReducedEndTime &&
                storedInproxyReducedMaxClients &&
                storedInproxyReducedLimitBytesPerSecond;
            const maxClients = Math.min(
                storedInproxyMaxClients
                    ? parseInt(storedInproxyMaxClients)
                    : DEFAULT_INPROXY_MAX_CLIENTS,
                INPROXY_MAX_CLIENTS_MAX,
            );
            const personalCompartmentId =
                androidPersonalCompartmentId ?? undefined;
            const maxPersonalClients = personalCompartmentId
                ? resolveMaxPersonalClients(
                      storedInproxyMaxPersonalClients,
                      maxClients,
                  )
                : 0;
            const upstream = storedInproxyLimitBytesPerSecond
                ? parseInt(storedInproxyLimitBytesPerSecond)
                : DEFAULT_INPROXY_LIMIT_BYTES_PER_SECOND;
            const downstream = storedDownstream
                ? parseInt(storedDownstream)
                : upstream;

            // Prepare the stored/default parameters from the application layer
            const storedInproxyParameters = parseStoredRuntimeParameters({
                privateKey: keyPairToBase64nopad(conduitKeyPair.data),
                maxClients,
                maxPersonalClients,
                personalCompartmentId,
                limitUpstreamBytesPerSecond: upstream,
                limitDownstreamBytesPerSecond: downstream,
                reducedStartTime: hasReducedSettings
                    ? storedInproxyReducedStartTime
                    : undefined,
                reducedEndTime: hasReducedSettings
                    ? storedInproxyReducedEndTime
                    : undefined,
                reducedMaxClients: hasReducedSettings
                    ? parseInt(storedInproxyReducedMaxClients)
                    : undefined,
                reducedLimitUpstreamBytesPerSecond: hasReducedSettings
                    ? parseInt(storedInproxyReducedLimitBytesPerSecond)
                    : undefined,
                reducedLimitDownstreamBytesPerSecond: hasReducedSettings
                    ? parseInt(
                          storedReducedDownstream ??
                              storedInproxyReducedLimitBytesPerSecond,
                      )
                    : undefined,
            });

            // This call updates the context's state value for the parameters.
            if (revision === parameterSelectionRevisionRef.current) {
                await selectInproxyParameters(storedInproxyParameters);
            }
        } catch {
            if (revision !== parameterSelectionRevisionRef.current) return;
            const personalCompartmentId =
                androidPersonalCompartmentId ?? undefined;
            const fallback = InproxyParametersSchema.safeParse({
                ...getDefaultInproxyParameters(),
                privateKey: keyPairToBase64nopad(conduitKeyPair.data),
                personalCompartmentId,
                maxPersonalClients: personalCompartmentId
                    ? resolveMaxPersonalClients(
                          null,
                          DEFAULT_INPROXY_MAX_CLIENTS,
                      )
                    : 0,
            });
            if (fallback.success) {
                nextStartParametersRef.current = fallback.data;
                setInproxyParameters(fallback.data);
                runtimeSettings.replaceBaseline(fallback.data, {
                    persisted: false,
                });
            }
            // Release stays blocked until storage is read again, so validated
            // defaults can never overwrite the user's stored values.
            runtimeSettings.storageLoadFailed();
            logErrorToDiagnostic(
                new Error(
                    "Runtime settings load failed; reload storage to retry",
                ),
            );
        }
    }

    /** User retry after a storage read failure: read storage again, never write defaults. */
    function reloadInproxyParameters(): void {
        runtimeSettings.beginHydration();
        const revision = ++parameterSelectionRevisionRef.current;
        void loadInproxyParameters(revision);
    }

    async function selectInproxyParameters(
        params: InproxyParameters,
    ): Promise<void> {
        const parsed = InproxyParametersSchema.safeParse(params);
        if (!parsed.success) {
            runtimeSettings.selectionFailed();
            logErrorToDiagnostic(
                new Error("Runtime settings parameters are invalid"),
            );
            return;
        }
        runtimeSettings.beginHydration();
        const revision = parameterSelectionRevisionRef.current + 1;
        try {
            await selectRuntimeParameters(parsed.data);
        } catch {
            // Preserve the legacy hydration/reconciliation Promise<void> contract.
            // User controls use the owner, whose private selection adapter propagates failures.
            if (revision === parameterSelectionRevisionRef.current) {
                // A valid loaded configuration is a safe retry candidate even when
                // its migration/write failed. Do not claim that write completed.
                setInproxyParameters(parsed.data);
                nextStartParametersRef.current = parsed.data;
                runtimeSettings.replaceBaseline(parsed.data, {
                    persisted: false,
                });
                runtimeSettings.selectionFailed();
                logErrorToDiagnostic(
                    new Error(
                        "Runtime settings selection failed; retry the change",
                    ),
                );
            }
        }
    }

    async function selectRuntimeParameters(
        params: InproxyParameters,
        guard?: RuntimeSelectionGuard,
    ): Promise<RuntimeDispatchResult> {
        // Parse without logging Zod payloads, which can include private keys.
        const parsed = InproxyParametersSchema.safeParse(params);
        if (!parsed.success)
            throw new Error("Runtime settings parameters are invalid");
        const revision = ++parameterSelectionRevisionRef.current;
        // Serialize storage writes, and discard selections superseded while awaiting I/O.
        const write = parameterWritesRef.current.then(async () => {
            if (revision !== parameterSelectionRevisionRef.current)
                return "superseded" as const;
            return persistAndDispatchParameters(parsed.data, revision, guard);
        });
        parameterWritesRef.current = write.then(
            () => {},
            () => {},
        );
        return write;
    }

    async function persistAndDispatchParameters(
        params: InproxyParameters,
        revision: number,
        guard?: RuntimeSelectionGuard,
    ): Promise<RuntimeDispatchResult> {
        const permission = guard?.check() ?? "current";
        if (permission !== "current") return permission;
        await AsyncStorage.setItem(
            ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY,
            params.maxClients.toString(),
        );
        await AsyncStorage.setItem(
            ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
            params.maxPersonalClients.toString(),
        );
        await AsyncStorage.setItem(
            ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
            params.limitUpstreamBytesPerSecond.toString(),
        );
        await AsyncStorage.setItem(
            DOWNSTREAM_STORAGE_KEY,
            params.limitDownstreamBytesPerSecond.toString(),
        );
        await storeOptionalAsync(
            ASYNCSTORAGE_INPROXY_REDUCED_START_TIME_KEY,
            params.reducedStartTime,
        );
        await storeOptionalAsync(
            ASYNCSTORAGE_INPROXY_REDUCED_END_TIME_KEY,
            params.reducedEndTime,
        );
        await storeOptionalAsync(
            ASYNCSTORAGE_INPROXY_REDUCED_MAX_CLIENTS_KEY,
            params.reducedMaxClients?.toString(),
        );
        await storeOptionalAsync(
            ASYNCSTORAGE_INPROXY_REDUCED_LIMIT_BYTES_PER_SECOND_KEY,
            params.reducedLimitUpstreamBytesPerSecond?.toString(),
        );
        await storeOptionalAsync(
            REDUCED_DOWNSTREAM_STORAGE_KEY,
            params.reducedLimitDownstreamBytesPerSecond?.toString(),
        );
        if (revision !== parameterSelectionRevisionRef.current)
            return "superseded";
        if (guard?.check() === "superseded") return "superseded";
        nextStartParametersRef.current = params;
        guard?.persisted();
        const dispatchPermission = guard?.check() ?? "current";
        if (dispatchPermission !== "current") return dispatchPermission;
        // Only a permitted dispatch may move the running control baseline. A
        // write awaiting consent is still stored for the next app-initiated start.
        guard?.dispatching();
        setInproxyParameters(params);
        if (!guard) {
            // Loaded/identity-selected values are JS configuration, not a native acknowledgement.
            runtimeSettings.replaceBaseline(params);
        }
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                ConduitModule.paramsChanged(params),
                new Promise<never>((_resolve, reject) => {
                    timeout = setTimeout(
                        () =>
                            reject(
                                new Error(
                                    "Runtime settings dispatch timed out; check the station and retry",
                                ),
                            ),
                        RUNTIME_DISPATCH_TIMEOUT_MS,
                    );
                }),
            ]);
        } catch (error) {
            if (
                Platform.OS === "ios" ||
                (error instanceof Error &&
                    error.name === "InproxyUnsupportedError") ||
                (typeof error === "object" &&
                    error !== null &&
                    "code" in error &&
                    error.code === "ERR_UNIMPLEMENTED")
            ) {
                timedLog(
                    "Runtime settings dispatch is unsupported on this platform",
                );
                return "unsupported";
            }
            logErrorToDiagnostic(
                new Error("Runtime settings dispatch failed; retry the change"),
            );
            throw new Error(
                "Runtime settings dispatch failed; retry the change",
            );
        } finally {
            clearTimeout(timeout);
        }
        if (
            revision !== parameterSelectionRevisionRef.current ||
            guard?.check() === "superseded"
        )
            return "superseded";
        timedLog(
            "Runtime settings persisted in JS and dispatched; native numeric readback unavailable",
        );
        return "dispatched";
    }

    async function storeOptionalAsync(
        key: string,
        value?: string,
    ): Promise<void> {
        if (value === undefined) {
            await AsyncStorage.removeItem(key);
            return;
        }
        await AsyncStorage.setItem(key, value);
    }

    // ConduitModule.toggleInProxy
    async function toggleInproxy(): Promise<void> {
        // Arm the activation sound only when this toggle is starting the
        // proxy; clear it when toggling off.
        armedForActivationSoundRef.current =
            lastInproxyStatusRef.current !== "RUNNING";
        const startParameters = nextStartParametersRef.current;
        // Only a different stored candidate replaces the control baseline; an
        // equal one keeps any unsaved preview or in-flight stopped edit.
        if (
            lastInproxyStatusRef.current === "STOPPED" &&
            runtimeSettings.adoptStartParameters(startParameters)
        ) {
            setInproxyParameters(startParameters);
        }
        try {
            await ConduitModule.toggleInProxy(startParameters);
            timedLog(`ConduitModule.toggleInProxy(...) invoked`);
        } catch (error) {
            if (
                error instanceof Error &&
                error.name === "InproxyUnsupportedError"
            ) {
                timedLog(
                    "ConduitModule.toggleInProxy(...) unsupported on this platform; ignoring",
                );
                return;
            }
            if (Platform.OS === "ios") {
                timedLog(
                    `ConduitModule.toggleInProxy(...) ignored on iOS: ${error instanceof Error ? error.message : String(error)}`,
                );
                return;
            }
            logErrorToDiagnostic(
                wrapError(error, "ConduitModule.toggleInProxy(...) failed"),
            );
        }
    }

    // ConduitModule.sendFeedback → FeedbackWorker, then its observed result.
    async function sendFeedback(): Promise<DiagnosticsSendResult> {
        // Log the public key before sending feedback to try to guarantee it'll
        // be in the feedback logs.
        let inproxyId: string;
        if (conduitKeyPair.data) {
            inproxyId = getProxyId(conduitKeyPair.data);
        } else {
            // Shouldn't really be possible to get here
            inproxyId = "unknown";
        }

        try {
            const result = await sendFeedbackThroughModule(
                ConduitModule,
                inproxyId,
            );
            timedLog(`ConduitModule.sendFeedback() result: ${result}`);
            return result;
        } catch (error) {
            if (
                error instanceof Error &&
                error.name === "InproxyUnsupportedError"
            ) {
                timedLog(
                    `ConduitModule.sendFeedback(...) unsupported: ${error.message}`,
                );
                return "unavailable";
            }
            logErrorToDiagnostic(wrapError(error, "Failed to send feedback"));
            return "failed";
        }
    }

    // Wraps ConduitModule.logError
    function logErrorToDiagnostic(error: Error): void {
        const errorMessage = unpackErrorMessage(error, false);
        console.error("logErrorToDiagnostic: ", errorMessage);
        ConduitModule.logError("ConduitAppErrors", errorMessage);
    }

    useEffect(() => {
        runtimeSettings.beginHydration();
        const revision = ++parameterSelectionRevisionRef.current;
        void loadInproxyParameters(revision);
        return () => {
            ++parameterSelectionRevisionRef.current;
        };
    }, [androidPersonalCompartmentId, conduitKeyPair.data]);

    // Defensive fallback when the query cache explicitly resolves `null` on
    // Android (for example after an explicit cache seed or non-throwing load
    // failure): persist a fresh random ID before publishing it to the cache.
    useEffect(() => {
        if (
            Platform.OS !== "android" ||
            // Undefined means SecureStore is still loading, not that an ID is absent.
            androidPersonalCompartmentId !== null
        ) {
            return;
        }

        let personalCompartmentId: string;
        try {
            personalCompartmentId = generatePersonalCompartmentId();
        } catch {
            logErrorToDiagnostic(
                new Error("Personal pairing identity generation failed"),
            );
            return;
        }

        let active = true;
        void reconcileAndroidPersonalCompartmentId(
            personalCompartmentId,
            () =>
                active &&
                queryClient.getQueryData([
                    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
                ]) === null,
        ).then((result) => {
            if (active && result === "committed") {
                queryClient.setQueryData(
                    [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                    personalCompartmentId,
                );
            }
        });
        return () => {
            active = false;
        };
    }, [androidPersonalCompartmentId, queryClient]);

    const value = {
        inproxyParameters,
        isPersonalPairingReady,
        toggleInproxy,
        sendFeedback,
        selectInproxyParameters,
        logErrorToDiagnostic,
    };

    return (
        <InproxyContext.Provider value={value}>
            <RuntimeSettingsContext.Provider value={runtimeSettings}>
                {children}
            </RuntimeSettingsContext.Provider>
        </InproxyContext.Provider>
    );
}
