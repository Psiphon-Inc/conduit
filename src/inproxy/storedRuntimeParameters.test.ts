import { parseStoredRuntimeParameters } from "@/src/inproxy/storedRuntimeParameters";
import { InproxyParametersSchema } from "@/src/inproxy/types";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";

const base = {
    ...getDefaultInproxyParameters(),
    maxClients: 10,
    limitUpstreamBytesPerSecond: 3_000_000,
    limitDownstreamBytesPerSecond: 2_000_000,
};
const schedule = {
    reducedStartTime: "07:17",
    reducedEndTime: "19:43",
    reducedMaxClients: 5,
    reducedLimitUpstreamBytesPerSecond: 2_000_000,
    reducedLimitDownstreamBytesPerSecond: 1_000_000,
};

it("clamps legacy reduced limits independently without discarding normal settings or identity", () => {
    expect(
        parseStoredRuntimeParameters({
            ...base,
            ...schedule,
            reducedMaxClients: 20,
            reducedLimitUpstreamBytesPerSecond: 4_000_000,
            reducedLimitDownstreamBytesPerSecond: 5_000_000,
        }),
    ).toEqual({
        ...base,
        ...schedule,
        reducedMaxClients: 10,
        reducedLimitUpstreamBytesPerSecond: 3_000_000,
        reducedLimitDownstreamBytesPerSecond: 2_000_000,
    });
});

it("disables only the reduced schedule when old stored times are equal or fields invalid", () => {
    expect(
        parseStoredRuntimeParameters({
            ...base,
            ...schedule,
            reducedEndTime: schedule.reducedStartTime,
        }),
    ).toEqual(base);
    expect(
        parseStoredRuntimeParameters({
            ...base,
            ...schedule,
            reducedMaxClients: undefined,
        }),
    ).toEqual(base);
});

it("preserves minute precision and both byte-rate directions on a read/write round-trip", () => {
    const stored = parseStoredRuntimeParameters({ ...base, ...schedule });
    expect(
        parseStoredRuntimeParameters(JSON.parse(JSON.stringify(stored))),
    ).toEqual({ ...base, ...schedule });
});

it.each([
    { maxClients: 0 },
    { maxClients: 1.5 },
    { maxPersonalClients: -1 },
    { maxPersonalClients: 1 },
    { maxClients: 30, maxPersonalClients: 1 },
    { limitUpstreamBytesPerSecond: 0 },
    { limitDownstreamBytesPerSecond: 1.5 },
    { reducedEndTime: schedule.reducedStartTime },
    { reducedMaxClients: 11 },
    { reducedLimitUpstreamBytesPerSecond: 3_000_001 },
    { reducedLimitDownstreamBytesPerSecond: 2_000_001 },
    { reducedStartTime: undefined },
    { reducedEndTime: undefined },
    { reducedMaxClients: undefined },
    { reducedLimitUpstreamBytesPerSecond: undefined },
    { reducedLimitDownstreamBytesPerSecond: undefined },
])("rejects invalid new edits rather than migrating them: %j", (patch) => {
    expect(
        InproxyParametersSchema.safeParse({ ...base, ...schedule, ...patch })
            .success,
    ).toBe(false);
});

it("accepts a disabled schedule and Public 25 / Personal 0 without an ID", () => {
    expect(
        InproxyParametersSchema.safeParse({
            ...base,
            maxClients: 25,
            maxPersonalClients: 0,
        }).success,
    ).toBe(true);
});

it.each([
    { maxClients: 26 },
    { maxPersonalClients: 26, maxClients: 1 },
    { maxPersonalClients: 0 },
])("rejects core-incompatible personal/per-type settings: %j", (patch) => {
    expect(
        InproxyParametersSchema.safeParse({
            ...base,
            personalCompartmentId:
                "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
            maxPersonalClients: 1,
            ...patch,
        }).success,
    ).toBe(false);
});
