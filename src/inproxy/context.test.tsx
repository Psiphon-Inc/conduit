import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";
import { AppState, type AppStateStatus, Platform } from "react-native";
import { act, create } from "react-test-renderer";

import {
    ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY,
    ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_END_TIME_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_LIMIT_BYTES_PER_SECOND_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_MAX_CLIENTS_KEY,
    ASYNCSTORAGE_INPROXY_REDUCED_START_TIME_KEY,
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
    QUERYKEY_INPROXY_KEYPAIR,
    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
} from "@/src/constants";
import { InproxyProvider, useInproxyContext } from "@/src/inproxy/context";
import type { ConduitModuleAPI } from "@/src/inproxy/module";
import {
    type PairingConfiguration,
    useNativePairingConfiguration,
} from "@/src/inproxy/pairingConfiguration";
import { INPROXY_LAST_FAILURE_QUERY_KEY } from "@/src/inproxy/proxyFailures";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";
import type { InproxyEvent, InproxyParameters } from "@/src/inproxy/types";
import { getZeroedInproxyActivityStats } from "@/src/inproxy/utils";
import { PersonalCompartmentIdSchema } from "@/src/pairing/compartmentId";

it("discards a delayed identity load and superseded parameter writes before native dispatch", async () => {
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    const localId = "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g";
    const reconciledId = "N8nN1DTLcuNj3DG39uUyIqBP+xKujq6IAklKO1f1Ftk";
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    queryClient.setQueryData(
        [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
        localId,
    );
    const { nativeModule, dispatched } = recordingNativeDispatch();
    let inproxy: ReturnType<typeof useInproxyContext> | undefined;
    function Consumer() {
        inproxy = useInproxyContext();
        return null;
    }
    let releaseLoad: (value: string | null) => void = () => {};
    const delayedLoad = new Promise<string | null>((resolve) => {
        releaseLoad = resolve;
    });
    const originalGetItem = jest
        .mocked(AsyncStorage.getItem)
        .getMockImplementation();
    const getItem = jest
        .spyOn(AsyncStorage, "getItem")
        .mockReturnValueOnce(delayedLoad);
    let renderer: ReturnType<typeof create> | undefined;
    try {
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={queryClient}>
                    <InproxyProvider module={nativeModule}>
                        <Consumer />
                    </InproxyProvider>
                </QueryClientProvider>,
            );
        });
        await act(async () => {
            queryClient.setQueryData(
                [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                reconciledId,
            );
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        await act(async () => {
            releaseLoad(null);
        });
        expect(
            dispatched.map((params) => params.personalCompartmentId),
        ).toEqual([reconciledId]);

        const params = dispatched[0];
        if (!params || !inproxy)
            throw new Error("Pairing test provider not ready");
        let releaseWrite: () => void = () => {};
        const delayedWrite = new Promise<void>((resolve) => {
            releaseWrite = resolve;
        });
        const originalSetItem = jest
            .mocked(AsyncStorage.setItem)
            .getMockImplementation();
        const setItem = jest
            .spyOn(AsyncStorage, "setItem")
            .mockImplementationOnce(async (key) => {
                expect(key).toBe(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY);
                await delayedWrite;
            });
        try {
            const oldSelection = inproxy.selectInproxyParameters({
                ...params,
                personalCompartmentId: localId,
            });
            await Promise.resolve();
            const latestSelection = inproxy.selectInproxyParameters(params);
            await act(async () => {
                releaseWrite();
                await Promise.all([oldSelection, latestSelection]);
            });
            expect(
                dispatched.map((selected) => selected.personalCompartmentId),
            ).toEqual([reconciledId, reconciledId]);
        } finally {
            setItem.mockRestore();
            if (originalSetItem) setItem.mockImplementation(originalSetItem);
        }
    } finally {
        getItem.mockRestore();
        if (originalGetItem) getItem.mockImplementation(originalGetItem);
        await act(async () => {
            renderer?.unmount();
        });
        queryClient.clear();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
    }
});

it("waits for SecureStore before deciding to generate a new pairing identity", async () => {
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    const persistedId = "N8nN1DTLcuNj3DG39uUyIqBP+xKujq6IAklKO1f1Ftk";
    await SecureStore.setItemAsync(
        SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
        persistedId,
    );
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    let releaseRead: (id: string) => void = () => {};
    const readImplementation = jest
        .mocked(SecureStore.getItemAsync)
        .getMockImplementation();
    if (!readImplementation)
        throw new Error("Pairing test storage unavailable");
    const read = jest.mocked(SecureStore.getItemAsync).mockReturnValueOnce(
        new Promise((resolve) => {
            releaseRead = resolve;
        }),
    );
    const { nativeModule, dispatched } = recordingNativeDispatch();
    let renderer: ReturnType<typeof create> | undefined;
    try {
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={queryClient}>
                    <InproxyProvider module={nativeModule}>
                        {null}
                    </InproxyProvider>
                </QueryClientProvider>,
            );
        });
        expect(dispatched).toEqual([]);
        await expect(
            SecureStore.getItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
            ),
        ).resolves.toBe(persistedId);
        await act(async () => {
            releaseRead(persistedId);
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        // Query notification and the subsequent async parameter load take separate turns.
        for (
            let attempt = 0;
            dispatched.length === 0 && attempt < 10;
            attempt++
        ) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        }
        expect(
            dispatched.map((params) => params.personalCompartmentId),
        ).toEqual([persistedId]);
    } finally {
        read.mockImplementation(readImplementation);
        await act(async () => {
            renderer?.unmount();
        });
        queryClient.clear();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
    }
});

it("loads optional parameters without null while generating an absent identity fallback", async () => {
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    queryClient.setQueryData([QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID], null);
    const publicKeyBase64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const { nativeModule, dispatched, diagnostics } = recordingNativeDispatch();
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    let renderer: ReturnType<typeof create> | undefined;
    try {
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={queryClient}>
                    <InproxyProvider module={nativeModule}>
                        {null}
                    </InproxyProvider>
                </QueryClientProvider>,
            );
        });
        for (
            let attempt = 0;
            !dispatched.at(-1)?.personalCompartmentId && attempt < 10;
            attempt++
        ) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        }
        const fallbackId = dispatched.at(-1)?.personalCompartmentId;
        expect(PersonalCompartmentIdSchema.safeParse(fallbackId).success).toBe(
            true,
        );
        expect(fallbackId).not.toBe(publicKeyBase64);
        expect(
            dispatched.every((params) => params.personalCompartmentId !== null),
        ).toBe(true);
        expect(diagnostics).toEqual([]);
        expect(errorLog).not.toHaveBeenCalled();
        await expect(
            SecureStore.getItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
            ),
        ).resolves.toBe(fallbackId);
    } finally {
        await act(async () => {
            renderer?.unmount();
        });
        queryClient.clear();
        errorLog.mockRestore();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
    }
});

it("invalidates malformed/disconnected native state and refills the same revision after foreground refresh", async () => {
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    const personalCompartmentId = "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g";
    queryClient.setQueryData(
        [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
        personalCompartmentId,
    );
    const native = recordingNativeDispatch();
    let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    const observed: { pairing: PairingConfiguration | null } = {
        pairing: null,
    };
    function Consumer() {
        observed.pairing = useNativePairingConfiguration();
        runtime = useInproxyRuntimeSettings();
        return null;
    }
    let onAppStateChange: (state: AppStateStatus) => void = () => {};
    const appState = jest
        .spyOn(AppState, "addEventListener")
        .mockImplementation((type, listener) => {
            if (type === "change") onAppStateChange = listener;
            return { remove: () => {} };
        });
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    let renderer: ReturnType<typeof create> | undefined;
    const applied: PairingConfiguration = {
        revision: 10,
        status: "applied",
        personalCompartmentId,
    };
    async function receive(
        pairingConfiguration: PairingConfiguration,
        status: "RUNNING" | "STOPPED" | "UNKNOWN" = "RUNNING",
    ) {
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status, pairingConfiguration },
            });
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
    try {
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={queryClient}>
                    <InproxyProvider module={native.nativeModule}>
                        <Consumer />
                    </InproxyProvider>
                </QueryClientProvider>,
            );
        });
        await receive(applied);
        expect(observed.pairing?.personalCompartmentId).toBe(
            personalCompartmentId,
        );
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "RUNNING", networkState: "HAS_INTERNET" },
            });
        });
        expect(runtime?.owner.getSnapshot().observedPairing).toEqual(
            observed.pairing,
        );
        expect(observed.pairing).toEqual(applied);
        await receive({
            revision: 11,
            status: "applied",
            personalCompartmentId: "private-invalid-identity",
        });
        expect(observed.pairing).toBeNull();
        expect(runtime?.owner.getSnapshot().observedPairing).toBeNull();
        expect(native.diagnostics.join(" ")).toContain(
            "Invalid native proxy state",
        );
        expect(native.diagnostics.join(" ")).not.toContain(
            "private-invalid-identity",
        );
        await receive(applied);
        expect(observed.pairing?.personalCompartmentId).toBe(
            personalCompartmentId,
        );
        await act(async () => {
            onAppStateChange("active");
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(observed.pairing).toBeNull();
        expect(native.stateRequests).toEqual(["currentState"]);
        expect(runtime?.owner.getSnapshot().observedPairing).toBeNull();
        await receive(applied); // Same revision is valid readback, not a newer application.
        expect(observed.pairing?.personalCompartmentId).toBe(
            personalCompartmentId,
        );
        await receive(
            { revision: 11, status: "applying", personalCompartmentId: null },
            "UNKNOWN",
        );
        expect(observed.pairing?.personalCompartmentId).toBeNull();
        await receive(applied); // Pre-disconnect acknowledgement must stay rejected.
        expect(observed.pairing?.personalCompartmentId).toBeNull();
        await receive(
            { revision: 12, status: "persisted", personalCompartmentId },
            "STOPPED",
        );
        expect(observed.pairing?.personalCompartmentId).toBe(
            personalCompartmentId,
        );
    } finally {
        await act(async () => {
            renderer?.unmount();
        });
        queryClient.clear();
        appState.mockRestore();
        errorLog.mockRestore();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
    }
});

function recordingNativeDispatch() {
    const dispatched: InproxyParameters[] = [];
    const listeners = new Set<(event: InproxyEvent) => void>();
    const diagnostics: string[] = [];
    const stateRequests: string[] = [];
    const nativeModule: ConduitModuleAPI = {
        paramsChanged: async (params) => {
            dispatched.push(params);
        },
        toggleInProxy: async () => {},
        sendFeedback: async () => null,
        emitCurrentInproxyState: () => {
            stateRequests.push("currentState");
        },
        addInproxyEventListener: (listener) => {
            listeners.add(listener);
            return {
                remove: () => {
                    listeners.delete(listener);
                },
            };
        },
        addIpcEventListener: () => ({ remove: () => {} }),
        logInfo: () => {},
        logWarn: () => {},
        logError: (_tag, message) => {
            diagnostics.push(message);
        },
    };
    return {
        nativeModule,
        dispatched,
        diagnostics,
        stateRequests,
        emit: (event: InproxyEvent) => {
            listeners.forEach((listener) => listener(event));
        },
    };
}

it("shares the runtime owner, gates confirmation, persists before dispatch and surfaces dispatch failure", async () => {
    const appState = jest
        .spyOn(AppState, "addEventListener")
        .mockReturnValue({ remove: () => {} });
    await AsyncStorage.clear();
    await AsyncStorage.multiSet([
        [ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY, "0"],
        [ASYNCSTORAGE_INPROXY_REDUCED_START_TIME_KEY, "07:17"],
        [ASYNCSTORAGE_INPROXY_REDUCED_END_TIME_KEY, "19:43"],
        [ASYNCSTORAGE_INPROXY_REDUCED_MAX_CLIENTS_KEY, "20"],
        [ASYNCSTORAGE_INPROXY_REDUCED_LIMIT_BYTES_PER_SECOND_KEY, "9000000"],
    ]);
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    const id = "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g";
    queryClient.setQueryData([QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID], id);
    const native = recordingNativeDispatch();
    let failDispatch = false;
    let blockDispatch = Promise.resolve();
    const storedAtDispatch: (string | null)[] = [];
    const originalDispatch = native.nativeModule.paramsChanged;
    native.nativeModule.paramsChanged = async (params) => {
        storedAtDispatch.push(
            await AsyncStorage.getItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY),
        );
        if (failDispatch) throw new Error("private native error");
        await originalDispatch(params);
        await blockDispatch;
    };
    let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    let otherRuntime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    let inproxy: ReturnType<typeof useInproxyContext> | undefined;
    function Consumer() {
        runtime = useInproxyRuntimeSettings();
        inproxy = useInproxyContext();
        return null;
    }
    function OtherConsumer() {
        otherRuntime = useInproxyRuntimeSettings();
        return null;
    }
    let renderer: ReturnType<typeof create> | undefined;
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={queryClient}>
                    <InproxyProvider module={native.nativeModule}>
                        <Consumer />
                        <OtherConsumer />
                    </InproxyProvider>
                </QueryClientProvider>,
            );
        });
        if (!runtime || !inproxy)
            throw new Error("Runtime test provider unavailable");
        const owner = runtime.owner;
        expect(owner).toBe(otherRuntime?.owner);
        expect(owner.getSnapshot().ready).toBe(true);
        const baseline = inproxy.inproxyParameters;
        expect(baseline).toMatchObject({
            maxPersonalClients: 1,
            reducedStartTime: "07:17",
            reducedEndTime: "19:43",
            reducedMaxClients: baseline.maxClients,
            reducedLimitUpstreamBytesPerSecond:
                baseline.limitUpstreamBytesPerSecond,
            reducedLimitDownstreamBytesPerSecond:
                baseline.limitDownstreamBytesPerSecond,
        });
        const dispatchCount = native.dispatched.length;
        await act(async () => {
            expect(owner.release({ maxPersonalClients: 0 })).toBe("invalid");
            owner.cancel();
            await inproxy?.selectInproxyParameters({
                ...baseline,
                maxPersonalClients: 0,
            });
            owner.cancel();
        });
        expect(
            await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
            ),
        ).toBe("1");
        expect(native.dispatched).toHaveLength(dispatchCount);
        expect(
            native.dispatched.every(
                (params) =>
                    !params.personalCompartmentId ||
                    params.maxPersonalClients >= 1,
            ),
        ).toBe(true);
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "RUNNING", networkState: "HAS_INTERNET" },
            });
        });
        await act(async () => {
            owner.stage({ maxClients: 4 });
            expect(owner.release()).toBe("confirmation-required");
            owner.cancel();
        });
        expect(native.dispatched).toHaveLength(dispatchCount);
        expect(
            await AsyncStorage.getItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY),
        ).toBe(String(baseline.maxClients));
        expect(owner.getSnapshot().desired.maxClients).toBe(
            baseline.maxClients,
        );
        let finishDispatch = () => {};
        blockDispatch = new Promise((resolve) => {
            finishDispatch = resolve;
        });
        await act(async () => {
            owner.release({
                maxClients: 4,
                limitUpstreamBytesPerSecond: 3_000_000,
                limitDownstreamBytesPerSecond: 2_000_000,
            });
            owner.confirm();
        });
        expect(storedAtDispatch.at(-1)).toBe("4");
        expect(owner.getSnapshot()).toMatchObject({
            phase: "applying",
            persisted: { maxClients: 4 },
            dispatched: null,
        });
        expect(inproxy.inproxyParameters.maxClients).toBe(4);
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: {
                    status: "STOPPED",
                    networkState: null,
                    pairingConfiguration: {
                        revision: 4,
                        status: "persisted",
                        personalCompartmentId: id,
                    },
                },
            });
            finishDispatch();
        });
        expect(owner.getSnapshot()).toMatchObject({
            phase: "dispatched",
            station: "STOPPED",
            observedPairing: { status: "persisted" },
        });
        expect(inproxy.inproxyParameters).toMatchObject({
            maxClients: 4,
            limitUpstreamBytesPerSecond: 3_000_000,
            limitDownstreamBytesPerSecond: 2_000_000,
            privateKey: baseline.privateKey,
            personalCompartmentId: id,
        });
        failDispatch = true;
        await act(async () => {
            owner.release({ maxClients: 6, maxPersonalClients: 1 });
        });
        expect(owner.getSnapshot()).toMatchObject({
            phase: "failed",
            error: "selection-failed",
            persisted: { maxClients: 6 },
            dispatched: { maxClients: 4 },
        });
        expect(native.diagnostics.join(" ")).not.toContain(
            "private native error",
        );
        expect(inproxy.inproxyParameters.maxClients).toBe(6);
        failDispatch = false;
        await act(async () => {
            owner.release();
        });
        expect(owner.getSnapshot().phase).toBe("dispatched");
        // Restart the JS provider to exercise real storage readback of distinct directions.
        await act(async () => {
            renderer?.unmount();
        });
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={queryClient}>
                    <InproxyProvider module={native.nativeModule}>
                        <Consumer />
                    </InproxyProvider>
                </QueryClientProvider>,
            );
        });
        expect(inproxy.inproxyParameters).toMatchObject({
            maxClients: 6,
            maxPersonalClients: 1,
            limitUpstreamBytesPerSecond: 3_000_000,
            limitDownstreamBytesPerSecond: 2_000_000,
            personalCompartmentId: id,
            privateKey: baseline.privateKey,
        });
    } finally {
        await act(async () => {
            renderer?.unmount();
        });
        errorLog.mockRestore();
        appState.mockRestore();
        queryClient.clear();
        await AsyncStorage.clear();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
    }
});

// Uses the same real provider/storage queue as the app; only the native capability is injected.
async function mountRuntimeProvider(
    module: ConduitModuleAPI,
    platform: "ios" | "android" = "android",
    seedQueryClient: (queryClient: QueryClient) => void = () => {},
) {
    const previousPlatform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: platform,
    });
    const appState = jest
        .spyOn(AppState, "addEventListener")
        .mockReturnValue({ remove: () => {} });
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    queryClient.setQueryData(
        [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
        "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
    );
    seedQueryClient(queryClient);
    let context: ReturnType<typeof useInproxyContext> | undefined;
    let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    let renderer: ReturnType<typeof create> | undefined;
    function Consumer() {
        context = useInproxyContext();
        runtime = useInproxyRuntimeSettings();
        return null;
    }
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={queryClient}>
                <InproxyProvider module={module}>
                    <Consumer />
                </InproxyProvider>
            </QueryClientProvider>,
        );
    });
    if (!runtime) throw new Error("Runtime provider test failed to mount");
    return {
        owner: runtime.owner,
        queryClient,
        get context() {
            if (!context)
                throw new Error("Runtime provider test context unavailable");
            return context;
        },
        async dispose() {
            await act(async () => {
                renderer?.unmount();
            });
            queryClient.clear();
            appState.mockRestore();
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: previousPlatform,
            });
        },
    };
}

it("makes failed hydration writes retryable using the validated loaded baseline", async () => {
    await AsyncStorage.clear();
    await AsyncStorage.multiSet([
        [ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY, "6"],
        [ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY, "0"],
    ]);
    const originalSet = jest
        .mocked(AsyncStorage.setItem)
        .getMockImplementation();
    if (!originalSet) throw new Error("Runtime test storage unavailable");
    const setItem = jest
        .mocked(AsyncStorage.setItem)
        .mockRejectedValueOnce(new Error("storage unavailable"));
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    const native = recordingNativeDispatch();
    const h = await mountRuntimeProvider(native.nativeModule);
    try {
        expect(h.owner.getSnapshot()).toMatchObject({
            ready: true,
            phase: "failed",
            error: "selection-failed",
            baseline: { maxClients: 6, maxPersonalClients: 1 },
            persisted: null,
        });
        expect(native.dispatched).toEqual([]);
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "STOPPED", networkState: null },
            });
            expect(h.owner.release()).toBe("queued");
        });
        expect(h.owner.getSnapshot()).toMatchObject({
            phase: "dispatched",
            error: null,
            persisted: { maxClients: 6, maxPersonalClients: 1 },
        });
        expect(native.dispatched[0]).toMatchObject({
            maxClients: 6,
            maxPersonalClients: 1,
        });
        expect(
            await AsyncStorage.getItem(
                ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
            ),
        ).toBe("1");
    } finally {
        await h.dispose();
        setItem.mockReset().mockImplementation(originalSet);
        errorLog.mockRestore();
        await AsyncStorage.clear();
    }
});

it("keeps cancelled running controls old while a race-written configuration remains the next app-start candidate", async () => {
    await AsyncStorage.clear();
    const native = recordingNativeDispatch();
    const h = await mountRuntimeProvider(native.nativeModule);
    const baseline = h.context.inproxyParameters;
    const dispatchCount = native.dispatched.length;
    const originalSet = jest
        .mocked(AsyncStorage.setItem)
        .getMockImplementation();
    if (!originalSet) throw new Error("Runtime test storage unavailable");
    let finishWrite = () => {};
    const blocked = new Promise<void>((resolve) => {
        finishWrite = resolve;
    });
    const setItem = jest
        .mocked(AsyncStorage.setItem)
        .mockImplementationOnce(async (key, value) => {
            await blocked;
            return originalSet(key, value);
        });
    const starts: InproxyParameters[] = [];
    native.nativeModule.toggleInProxy = async (params) => {
        starts.push(params);
    };
    try {
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "STOPPED", networkState: null },
            });
            expect(h.owner.release({ maxClients: 6 })).toBe("queued");
        });
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "RUNNING", networkState: "HAS_INTERNET" },
            });
            finishWrite();
        });
        expect(h.owner.getSnapshot()).toMatchObject({
            phase: "confirming",
            baseline: { maxClients: baseline.maxClients },
            desired: { maxClients: 6 },
            persisted: { maxClients: 6 },
        });
        expect(h.context.inproxyParameters).toEqual(baseline);
        await act(async () => {
            h.owner.cancel();
        });
        expect(h.owner.getSnapshot()).toMatchObject({
            phase: "idle",
            baseline: { maxClients: baseline.maxClients },
            desired: { maxClients: baseline.maxClients },
            dirty: false,
            error: null,
        });
        expect(h.context.inproxyParameters).toEqual(baseline);
        expect(native.dispatched).toHaveLength(dispatchCount);
        expect(
            await AsyncStorage.getItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY),
        ).toBe("6");
        await act(async () => {
            expect(h.owner.release({ maxClients: 6 })).toBe(
                "confirmation-required",
            );
            h.owner.cancel();
        });
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "STOPPED", networkState: null },
            });
            await h.context.toggleInproxy();
        });
        expect(starts).toEqual([{ ...baseline, maxClients: 6 }]);
        expect(h.context.inproxyParameters).toEqual(starts[0]);
        expect(h.owner.getSnapshot().baseline.maxClients).toBe(6);
        expect(
            await AsyncStorage.getItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY),
        ).toBe("6");
    } finally {
        finishWrite();
        await h.dispose();
        setItem.mockReset().mockImplementation(originalSet);
        await AsyncStorage.clear();
    }
});

it("surfaces a storage read failure, blocks default writes and reloads storage on retry", async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY, "6");
    const originalGet = jest
        .mocked(AsyncStorage.getItem)
        .getMockImplementation();
    if (!originalGet) throw new Error("Runtime test storage unavailable");
    const getItem = jest
        .mocked(AsyncStorage.getItem)
        .mockRejectedValueOnce(new Error("storage read unavailable"));
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    const native = recordingNativeDispatch();
    const h = await mountRuntimeProvider(native.nativeModule);
    try {
        expect(h.owner.getSnapshot()).toMatchObject({
            ready: true,
            phase: "failed",
            error: "load-failed",
            persisted: null,
            baseline: { maxClients: 2, maxPersonalClients: 5 },
        });
        expect(h.context.inproxyParameters).toMatchObject({
            maxClients: 2,
            maxPersonalClients: 5,
            personalCompartmentId:
                "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
        });
        expect(native.dispatched).toEqual([]);
        expect(native.diagnostics.join(" ")).toContain(
            "Runtime settings load failed",
        );
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "STOPPED", networkState: null },
            });
            // Neither "save again" nor an edit may write the defaults over storage.
            expect(h.owner.release()).toBe("not-ready");
            h.owner.stage({ maxClients: 3 });
            expect(h.owner.release()).toBe("not-ready");
            h.owner.cancel();
        });
        expect(native.dispatched).toEqual([]);
        expect(
            await AsyncStorage.getItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY),
        ).toBe("6");
        expect(h.owner.getSnapshot().error).toBe("load-failed");
        await act(async () => {
            h.owner.reload();
        });
        expect(h.owner.getSnapshot()).toMatchObject({
            ready: true,
            error: null,
            baseline: { maxClients: 6 },
        });
        expect(h.context.inproxyParameters.maxClients).toBe(6);
        expect(
            await AsyncStorage.getItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY),
        ).toBe("6");
    } finally {
        await h.dispose();
        getItem.mockReset().mockImplementation(originalGet);
        errorLog.mockRestore();
        await AsyncStorage.clear();
    }
});

it("keeps an unsaved stopped preview when the station starts with unchanged parameters", async () => {
    await AsyncStorage.clear();
    const native = recordingNativeDispatch();
    const starts: InproxyParameters[] = [];
    native.nativeModule.toggleInProxy = async (params) => {
        starts.push(params);
    };
    const h = await mountRuntimeProvider(native.nativeModule);
    const baseline = h.context.inproxyParameters;
    try {
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "STOPPED", networkState: null },
            });
            h.owner.stage({ maxClients: 7 });
        });
        // The Home switch starts the station while the preview is unsaved.
        await act(async () => {
            await h.context.toggleInproxy();
            native.emit({
                type: "proxyState",
                data: { status: "RUNNING", networkState: "HAS_INTERNET" },
            });
        });
        expect(starts).toEqual([baseline]);
        expect(h.owner.getSnapshot()).toMatchObject({
            baseline: { maxClients: baseline.maxClients },
            desired: { maxClients: 7 },
            dirty: true,
            phase: "editing",
        });
        // Releasing it while running now requires restart consent.
        await act(async () => {
            expect(h.owner.release()).toBe("confirmation-required");
            h.owner.cancel();
        });
        expect(h.owner.getSnapshot().desired.maxClients).toBe(
            baseline.maxClients,
        );
    } finally {
        await h.dispose();
        await AsyncStorage.clear();
    }
});

it.each([
    { platform: "ios", error: new Error("unimplemented") },
    {
        platform: "android",
        error: Object.assign(new Error("unimplemented"), {
            code: "ERR_UNIMPLEMENTED",
        }),
    },
    {
        platform: "android",
        error: Object.assign(new Error("unimplemented"), {
            name: "InproxyUnsupportedError",
        }),
    },
] as const)(
    "keeps unsupported $platform hydration informational rather than diagnostic",
    async ({ platform, error }) => {
        await AsyncStorage.clear();
        const previousPlatform = Platform.OS;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
        const native = recordingNativeDispatch();
        native.nativeModule.paramsChanged = async () => {
            throw error;
        };
        const h = await mountRuntimeProvider(native.nativeModule, platform);
        try {
            expect(native.diagnostics).toEqual([]);
            expect(h.owner.getSnapshot()).toMatchObject({
                ready: true,
                error: null,
                phase: "idle",
                dispatched: null,
            });
        } finally {
            await h.dispose();
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: previousPlatform,
            });
            await AsyncStorage.clear();
        }
    },
);

it("keeps owner/provider/next-start parameters on the persisted baseline after restart failure", async () => {
    await AsyncStorage.clear();
    const native = recordingNativeDispatch();
    const h = await mountRuntimeProvider(native.nativeModule);
    let finishDispatch = () => {};
    const blocked = new Promise<void>((resolve) => {
        finishDispatch = resolve;
    });
    const originalDispatch = native.nativeModule.paramsChanged;
    native.nativeModule.paramsChanged = async (params) => {
        await originalDispatch(params);
        await blocked;
    };
    const starts: InproxyParameters[] = [];
    native.nativeModule.toggleInProxy = async (params) => {
        starts.push(params);
    };
    try {
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "RUNNING", networkState: "HAS_INTERNET" },
            });
            h.owner.release({ maxClients: 6 });
            h.owner.confirm();
        });
        await act(async () => {
            native.emit({
                type: "proxyError",
                data: { action: "inProxyRestartFailed" },
            });
            native.emit({
                type: "proxyState",
                data: { status: "STOPPED", networkState: null },
            });
            finishDispatch();
        });
        expect(h.owner.getSnapshot()).toMatchObject({
            phase: "failed",
            error: "restart-failed",
            baseline: { maxClients: 6 },
            persisted: { maxClients: 6 },
            dispatched: null,
        });
        expect(h.context.inproxyParameters.maxClients).toBe(6);
        expect(
            await AsyncStorage.getItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY),
        ).toBe("6");
        await act(async () => {
            await h.context.toggleInproxy();
        });
        expect(starts[0]).toEqual(h.context.inproxyParameters);
        expect(starts[0].maxClients).toBe(6);
    } finally {
        finishDispatch();
        await h.dispose();
        await AsyncStorage.clear();
    }
});

it("times out an unresolved dispatch, unlocks retry and ignores its late completion", async () => {
    await AsyncStorage.clear();
    const native = recordingNativeDispatch();
    const h = await mountRuntimeProvider(native.nativeModule);
    let finishDispatch = () => {};
    const blocked = new Promise<void>((resolve) => {
        finishDispatch = resolve;
    });
    const originalDispatch = native.nativeModule.paramsChanged;
    native.nativeModule.paramsChanged = async (params) => {
        await originalDispatch(params);
        await blocked;
    };
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.useFakeTimers();
    try {
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "RUNNING", networkState: "HAS_INTERNET" },
            });
            h.owner.release({ maxClients: 6 });
            h.owner.confirm();
        });
        expect(h.owner.getSnapshot().phase).toBe("applying");
        await act(async () => {
            await jest.advanceTimersByTimeAsync(15_000);
        });
        expect(h.owner.getSnapshot()).toMatchObject({
            ready: true,
            phase: "failed",
            error: "selection-failed",
            baseline: { maxClients: 6 },
            dispatched: null,
        });
        native.nativeModule.paramsChanged = originalDispatch;
        await act(async () => {
            expect(h.owner.release({ maxClients: 7 })).toBe(
                "confirmation-required",
            );
            h.owner.confirm();
        });
        expect(h.owner.getSnapshot()).toMatchObject({
            phase: "dispatched",
            error: null,
            baseline: { maxClients: 7 },
        });
        await act(async () => {
            finishDispatch();
        });
        expect(h.context.inproxyParameters.maxClients).toBe(7);
        expect(h.owner.getSnapshot().baseline.maxClients).toBe(7);
    } finally {
        finishDispatch();
        await h.dispose();
        errorLog.mockRestore();
        jest.useRealTimers();
        await AsyncStorage.clear();
    }
});

it("publishes native start/restart failures as sequenced reports for optimistic controls", async () => {
    await AsyncStorage.clear();
    const native = recordingNativeDispatch();
    const h = await mountRuntimeProvider(native.nativeModule);
    try {
        expect(
            h.queryClient.getQueryData(INPROXY_LAST_FAILURE_QUERY_KEY),
        ).toBeUndefined();
        await act(async () => {
            native.emit({
                type: "proxyError",
                data: { action: "inProxyStartFailed" },
            });
        });
        expect(
            h.queryClient.getQueryData(INPROXY_LAST_FAILURE_QUERY_KEY),
        ).toEqual({ action: "inProxyStartFailed", sequence: 1 });
        await act(async () => {
            native.emit({
                type: "proxyError",
                data: { action: "inProxyMustUpgrade" },
            });
            native.emit({
                type: "proxyError",
                data: { action: "inProxyRestartFailed" },
            });
        });
        expect(
            h.queryClient.getQueryData(INPROXY_LAST_FAILURE_QUERY_KEY),
        ).toEqual({ action: "inProxyRestartFailed", sequence: 2 });
        expect(h.owner.getSnapshot().error).toBe("restart-failed");
    } finally {
        await h.dispose();
        await AsyncStorage.clear();
    }
});

it("continues the failure sequence from the query cache after a provider remount", async () => {
    await AsyncStorage.clear();
    const native = recordingNativeDispatch();
    // A previous provider instance on the same QueryClient already published
    // sequence 7; a consumer may hold 7 as its request baseline.
    const h = await mountRuntimeProvider(
        native.nativeModule,
        "android",
        (queryClient) =>
            queryClient.setQueryData(INPROXY_LAST_FAILURE_QUERY_KEY, {
                action: "inProxyRestartFailed",
                sequence: 7,
            }),
    );
    try {
        await act(async () => {
            native.emit({
                type: "proxyError",
                data: { action: "inProxyStartFailed" },
            });
        });
        expect(
            h.queryClient.getQueryData(INPROXY_LAST_FAILURE_QUERY_KEY),
        ).toEqual({ action: "inProxyStartFailed", sequence: 8 });
    } finally {
        await h.dispose();
        await AsyncStorage.clear();
    }
});

function activityStats(common: number, personal: number) {
    const zeroed = getZeroedInproxyActivityStats();
    return {
        ...zeroed,
        currentConnectedClients: common + personal,
        segments: {
            ...zeroed.segments,
            personal: {
                ...zeroed.segments.personal,
                currentConnectedClients: personal,
            },
            common: {
                ...zeroed.segments.common,
                currentConnectedClients: common,
            },
        },
    };
}

it("feeds the owner's restart-prompt rule from live Public + Personal peer gauges", async () => {
    await AsyncStorage.clear();
    const native = recordingNativeDispatch();
    const h = await mountRuntimeProvider(native.nativeModule);
    try {
        const dispatches = native.dispatched.length;
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "RUNNING", networkState: "HAS_INTERNET" },
            });
        });
        // No statistics yet for this run: unknown count, so the rule asks.
        expect(h.owner.getSnapshot().connectedPeers).toBeNull();
        await act(async () => {
            native.emit({
                type: "inProxyActivityStats",
                data: activityStats(2, 1),
            });
        });
        expect(h.owner.getSnapshot().connectedPeers).toBe(3);
        await act(async () => {
            expect(h.owner.release({ maxClients: 4 })).toBe(
                "confirmation-required",
            );
            h.owner.cancel();
        });
        await act(async () => {
            native.emit({
                type: "inProxyActivityStats",
                data: activityStats(0, 0),
            });
        });
        await act(async () => {
            expect(h.owner.release({ maxClients: 4 })).toBe("queued");
        });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(native.dispatched).toHaveLength(dispatches + 1);
        expect(native.dispatched.at(-1)?.maxClients).toBe(4);
        await act(async () => {
            native.emit({
                type: "proxyState",
                data: { status: "STOPPED", networkState: null },
            });
        });
        expect(h.owner.getSnapshot().connectedPeers).toBeNull();
    } finally {
        await h.dispose();
        await AsyncStorage.clear();
    }
});
