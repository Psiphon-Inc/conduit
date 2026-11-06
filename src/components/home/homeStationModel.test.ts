import {
    CLOUD_PERSONAL_PEER_CAP,
    CLOUD_PUBLIC_PEER_CAP,
    capacityFraction,
    clampPeerLimit,
    clampReducedToNormal,
    isThisDeviceWaitingForPeers,
    resolveCloudCapacity,
    resolveCloudPersonalCapacity,
    resolveFullUseBandwidth,
    resolveGlobalPersonalPairing,
    resolveHomePersonalPairing,
    resolveQuietHoursSummary,
    resolveThisDeviceCapacity,
    sameRuntimeConfiguration,
} from "@/src/components/home/homeStationModel";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";

test("This Device uses configured caps (not the 30/5 references) and live reports", () => {
    expect(
        resolveThisDeviceCapacity({
            running: true,
            publicConnected: 3,
            personalConnected: 2,
            configured: { maxClients: 2, maxPersonalClients: 5 },
        }),
    ).toEqual({
        public: { connected: 3, cap: 2 },
        personal: { connected: 2, cap: 5 },
        total: { connected: 5, cap: 7 },
    });
    expect(
        resolveThisDeviceCapacity({
            running: true,
            publicConnected: 18,
            personalConnected: 4,
            configured: { maxClients: 25, maxPersonalClients: 5 },
        }).total,
    ).toEqual({ connected: 22, cap: 30 });
});

test("a stopped station reports zero connected and never fabricates counts", () => {
    expect(
        resolveThisDeviceCapacity({
            running: false,
            publicConnected: 9,
            personalConnected: undefined,
            configured: { maxClients: 2, maxPersonalClients: 5 },
        }).total,
    ).toEqual({ connected: 0, cap: 7 });
});

test("Cloud is fixed at 99 public / 99 personal (198 total)", () => {
    const capacity = resolveCloudCapacity({
        publicConnected: 52,
        personalConnected: 35,
    });
    expect(CLOUD_PUBLIC_PEER_CAP).toBe(99);
    expect(CLOUD_PERSONAL_PEER_CAP).toBe(99);
    expect(capacity.total).toEqual({ connected: 87, cap: 198 });
    expect(
        resolveCloudCapacity({
            publicConnected: undefined,
            personalConnected: Number.NaN,
        }).total.connected,
    ).toBe(0);
});

test("capacity bars clamp to [0, 1] and tolerate a zero cap", () => {
    expect(capacityFraction({ connected: 18, cap: 25 })).toBeCloseTo(0.72);
    expect(capacityFraction({ connected: 40, cap: 25 })).toBe(1);
    expect(capacityFraction({ connected: 1, cap: 0 })).toBe(0);
});

test("the bandwidth helper is (public + personal) × per-peer MB/s per direction", () => {
    expect(
        resolveFullUseBandwidth({
            maxClients: 25,
            maxPersonalClients: 5,
            limitUpstreamBytesPerSecond: 2_000_000,
            limitDownstreamBytesPerSecond: 2_000_000,
        }),
    ).toEqual({ upstream: "60", downstream: "60" });
    expect(
        resolveFullUseBandwidth({
            maxClients: 2,
            maxPersonalClients: 5,
            limitUpstreamBytesPerSecond: 1_500_000,
            limitDownstreamBytesPerSecond: 3_000_000,
        }),
    ).toEqual({ upstream: "10.5", downstream: "21" });
});

test("peer limits clamp to the combined 30 and the per-type range", () => {
    const range = { min: 1, max: 25 };
    expect(clampPeerLimit(25, 5, range)).toBe(25);
    expect(clampPeerLimit(25, 10, range)).toBe(20);
    expect(clampPeerLimit(0, 5, range)).toBe(1);
    expect(clampPeerLimit(3.6, 5, range)).toBe(4);
});

test("Quiet hours summary is Off or the actual local schedule", () => {
    expect(resolveQuietHoursSummary({})).toBeNull();
    expect(
        resolveQuietHoursSummary(
            { reducedStartTime: "21:00", reducedEndTime: "05:30" },
            (utc) => `local ${utc}`,
        ),
    ).toEqual({ start: "local 21:00", end: "local 05:30" });
    // Default conversion: the fixed UTC value's next local occurrence.
    const summary = resolveQuietHoursSummary({
        reducedStartTime: "21:00",
        reducedEndTime: "05:30",
    });
    expect(summary?.start).toMatch(/^\d{2}:\d{2}$/);
    expect(summary?.end).toMatch(/^\d{2}:\d{2}$/);
    expect(
        resolveQuietHoursSummary(
            { reducedStartTime: "bad", reducedEndTime: "05:30" },
            () => null,
        ),
    ).toBeNull();
});

test("lowering a normal limit lowers a Quiet hours limit above it (releases stay valid)", () => {
    const { privateKey: _key, ...values } = getDefaultInproxyParameters();
    const quiet = {
        ...values,
        maxClients: 10,
        limitUpstreamBytesPerSecond: 10_000_000,
        limitDownstreamBytesPerSecond: 10_000_000,
        reducedStartTime: "22:00",
        reducedEndTime: "06:00",
        reducedMaxClients: 6,
        reducedLimitUpstreamBytesPerSecond: 5_000_000,
        reducedLimitDownstreamBytesPerSecond: 5_000_000,
    };
    expect(clampReducedToNormal(quiet, { maxClients: 4 })).toEqual({
        maxClients: 4,
        reducedMaxClients: 4,
    });
    expect(
        clampReducedToNormal(quiet, {
            limitUpstreamBytesPerSecond: 3_000_000,
            limitDownstreamBytesPerSecond: 3_000_000,
        }),
    ).toEqual({
        limitUpstreamBytesPerSecond: 3_000_000,
        limitDownstreamBytesPerSecond: 3_000_000,
        reducedLimitUpstreamBytesPerSecond: 3_000_000,
        reducedLimitDownstreamBytesPerSecond: 3_000_000,
    });
    // Raising, or Quiet hours off: the patch is unchanged.
    expect(clampReducedToNormal(quiet, { maxClients: 12 })).toEqual({
        maxClients: 12,
    });
    expect(clampReducedToNormal(values, { maxClients: 1 })).toEqual({
        maxClients: 1,
    });
});

test("runtime configuration equality ignores identity and compares every value", () => {
    const { privateKey: _key, ...values } = getDefaultInproxyParameters();
    expect(sameRuntimeConfiguration(values, { ...values })).toBe(true);
    expect(sameRuntimeConfiguration(values, { ...values, maxClients: 9 })).toBe(
        false,
    );
    expect(
        sameRuntimeConfiguration(values, {
            ...values,
            reducedStartTime: "01:00",
        }),
    ).toBe(false);
});

describe("global Personal Pairing card", () => {
    test("sums personal connections and caps across this device and Cloud", () => {
        expect(
            resolveGlobalPersonalPairing({
                sources: [
                    { connected: 3, cap: 5 },
                    { connected: 35, cap: CLOUD_PERSONAL_PEER_CAP },
                ],
            }),
        ).toEqual({ connected: 38, cap: 5 + CLOUD_PERSONAL_PEER_CAP });
        // Several Cloud stations add up too.
        expect(
            resolveGlobalPersonalPairing({
                sources: [
                    { connected: 0, cap: 5 },
                    { connected: 2, cap: 99 },
                    { connected: 1, cap: 99 },
                ],
            }),
        ).toEqual({ connected: 3, cap: 203 });
    });

    test("is hidden with nobody connected, and while a source is loading", () => {
        expect(
            resolveGlobalPersonalPairing({
                sources: [
                    { connected: 0, cap: 5 },
                    { connected: 0, cap: 99 },
                ],
            }),
        ).toBeNull();
        expect(resolveGlobalPersonalPairing({ sources: [] })).toBeNull();
        expect(
            resolveGlobalPersonalPairing({
                pending: true,
                sources: [{ connected: 4, cap: 5 }],
            }),
        ).toBeNull();
    });

    test("never fabricates an unknown count: that station is left out of both sums", () => {
        expect(
            resolveGlobalPersonalPairing({
                sources: [
                    { connected: 2, cap: 5 },
                    { connected: null, cap: 99 },
                    { connected: undefined, cap: 99 },
                    { connected: Number.NaN, cap: 99 },
                ],
            }),
        ).toEqual({ connected: 2, cap: 5 });
        expect(
            resolveGlobalPersonalPairing({
                sources: [{ connected: null, cap: 99 }],
            }),
        ).toBeNull();
        // Reports are whole, non-negative counts.
        expect(
            resolveGlobalPersonalPairing({
                sources: [
                    { connected: 2.6, cap: 5 },
                    { connected: -4, cap: 99 },
                ],
            }),
        ).toEqual({ connected: 3, cap: 104 });
    });

    describe("Home inputs (all account Cloud stations)", () => {
        const conduit = (
            proxy_id: string,
            traffic_scope: "personal" | "public" | undefined,
            status: "active" | "provisioning" | "suspended" = "active",
        ) => ({ proxy_id, traffic_scope, status });
        // One purchase deploys a personal and a public conduit.
        const ONE_STATION = [
            conduit("p1", "personal"),
            conduit("c1", "public"),
        ];

        test("Cloud capacity sums once per distinct active personal-scope conduit", () => {
            expect(resolveCloudPersonalCapacity(ONE_STATION)).toBe(99);
            expect(
                resolveCloudPersonalCapacity([
                    ...ONE_STATION,
                    conduit("p2", "personal"),
                    conduit("c2", "public"),
                ]),
            ).toBe(198);
            // Duplicate IDs count once; provisioning/suspended don't count
            // (HCB's stats sum only active conduits).
            expect(
                resolveCloudPersonalCapacity([
                    ...ONE_STATION,
                    conduit("p1", "personal"),
                    conduit("p3", "personal", "provisioning"),
                    conduit("p4", "personal", "suspended"),
                ]),
            ).toBe(99);
            // Older snapshots without scopes keep one station's capacity.
            expect(
                resolveCloudPersonalCapacity([conduit("x", undefined)]),
            ).toBe(99);
        });

        test("uses HCB's account-wide Cloud personal count once, never per ID", () => {
            // `personal_active_users` of the hosted target already sums every
            // active hosted conduit on the account (HCB stats spec).
            expect(
                resolveHomePersonalPairing({
                    pending: false,
                    thisDevice: {
                        running: true,
                        personalConnected: 2,
                        personalCap: 5,
                    },
                    cloud: {
                        personalActiveUsers: 7,
                        conduits: [
                            ...ONE_STATION,
                            conduit("p2", "personal"),
                            conduit("c2", "public"),
                        ],
                    },
                }),
            ).toEqual({ connected: 9, cap: 5 + 198 });
        });

        test("this device: stopped is 0, no configured cap is unknown", () => {
            const cloud = { personalActiveUsers: 3, conduits: ONE_STATION };
            expect(
                resolveHomePersonalPairing({
                    pending: false,
                    thisDevice: {
                        running: false,
                        personalConnected: 4,
                        personalCap: 5,
                    },
                    cloud,
                }),
            ).toEqual({ connected: 3, cap: 104 });
            expect(
                resolveHomePersonalPairing({
                    pending: false,
                    thisDevice: {
                        running: true,
                        personalConnected: 4,
                        personalCap: null,
                    },
                    cloud,
                }),
            ).toEqual({ connected: 3, cap: 99 });
        });

        test("unknown Cloud stats leave every Cloud station out of both sums; pending hides", () => {
            const thisDevice = {
                running: true,
                personalConnected: 1,
                personalCap: 5,
            };
            expect(
                resolveHomePersonalPairing({
                    pending: false,
                    thisDevice,
                    cloud: { personalActiveUsers: null, conduits: ONE_STATION },
                }),
            ).toEqual({ connected: 1, cap: 5 });
            expect(
                resolveHomePersonalPairing({
                    pending: true,
                    thisDevice,
                    cloud: { personalActiveUsers: null, conduits: ONE_STATION },
                }),
            ).toBeNull();
            expect(
                resolveHomePersonalPairing({
                    pending: false,
                    thisDevice: null,
                    cloud: null,
                }),
            ).toBeNull();
        });
    });
});

test("This Device waits for people only while running, measured, unconnected, announcing and without a settings problem", () => {
    const waiting = {
        running: true,
        statsReady: true,
        publicConnected: 0,
        personalConnected: 0,
        announcing: 2,
        notice: null,
    } as const;
    const is = (
        patch: Partial<Parameters<typeof isThisDeviceWaitingForPeers>[0]>,
    ) => isThisDeviceWaitingForPeers({ ...waiting, ...patch });
    expect(is({})).toBe(true);
    expect(is({ running: false })).toBe(false);
    expect(is({ statsReady: false })).toBe(false);
    expect(is({ publicConnected: 1 })).toBe(false);
    expect(is({ personalConnected: 1 })).toBe(false);
    expect(is({ announcing: 0 })).toBe(false);
    expect(is({ announcing: undefined })).toBe(false);
    expect(is({ announcing: Number.NaN })).toBe(false);
    // Unknown live counts read as nobody connected.
    expect(
        is({ publicConnected: undefined, personalConnected: undefined }),
    ).toBe(true);
    // A settings problem on the card wins over the waiting line.
    expect(is({ notice: "apply-failed" })).toBe(false);
    expect(is({ notice: "load-failed" })).toBe(false);
    expect(is({ notice: "invalid" })).toBe(false);
    // The next-start hint is no problem.
    expect(is({ notice: "next-start" })).toBe(true);
});
