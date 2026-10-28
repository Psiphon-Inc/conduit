import {
    QUIET_HOURS_DEFAULT_LOCAL,
    QUIET_HOURS_OFF,
    quietHoursOnPatch,
    quietHoursPeersPatch,
    quietHoursPeersRange,
    quietHoursSpeedAdjustable,
    quietHoursSpeedPatch,
    quietHoursSpeedRange,
    quietHoursTimePatch,
} from "@/src/components/quietHours/quietHoursModel";
import {
    type TimeZoneRule,
    localTimeToUtc,
    utcTimeToLocal,
} from "@/src/inproxy/reducedUsageTime";
import type { RuntimeSettingsValues } from "@/src/inproxy/runtimeSettings";
import { InproxyParametersSchema } from "@/src/inproxy/types";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";

/** America/New_York 2026: EDT from 8 Mar 07:00Z to 1 Nov 06:00Z, else EST. */
const NEW_YORK_2026: TimeZoneRule = {
    offsetMinutes: (at) =>
        at.getTime() >= Date.UTC(2026, 2, 8, 7) &&
        at.getTime() < Date.UTC(2026, 10, 1, 6)
            ? -240
            : -300,
};

const { privateKey, ...defaults } = getDefaultInproxyParameters();
const base: RuntimeSettingsValues = { ...defaults, maxPersonalClients: 0 };

/** The patch applied to `values` passes the shared schema. */
function schemaValid(
    values: RuntimeSettingsValues,
    patch: Partial<RuntimeSettingsValues>,
) {
    return InproxyParametersSchema.safeParse({
        ...values,
        ...patch,
        privateKey,
    }).success;
}

describe("time picks", () => {
    const summer = new Date("2026-07-01T16:00:00Z");
    const on = {
        ...base,
        ...quietHoursOnPatch(base, summer, NEW_YORK_2026),
    } as RuntimeSettingsValues;

    test("a distinct pick becomes a UTC patch for that end only", () => {
        expect(
            quietHoursTimePatch(on, "start", "23:17", summer, NEW_YORK_2026),
        ).toEqual({ reducedStartTime: "03:17" });
        expect(
            quietHoursTimePatch(on, "end", "06:45", summer, NEW_YORK_2026),
        ).toEqual({ reducedEndTime: "10:45" });
        expect(quietHoursTimePatch(on, "end", "bad", summer)).toBeNull();
    });

    test("equal local times are refused", () => {
        expect(
            quietHoursTimePatch(on, "start", "17:00", summer, NEW_YORK_2026),
        ).toBe("equal");
    });

    test("DST: local-equal but UTC-different (fall-back overlap) is refused", () => {
        // Sunday 1 Nov 2026 00:00 EDT. 01:30 happens twice: 05:30Z (EDT) and
        // 06:30Z (EST). The stored end 06:30Z reads 01:30; picking 01:30 as
        // the start stores its first occurrence, 05:30Z — different UTC values,
        // but the page would show “01:30–01:30”.
        const now = new Date("2026-11-01T04:00:00Z");
        const values = { ...on, reducedEndTime: "06:30" };
        expect(
            quietHoursTimePatch(values, "start", "01:30", now, NEW_YORK_2026),
        ).toBe("equal");
    });

    test("DST: UTC-equal but local-different is refused (the station can't represent it)", () => {
        // Saturday 31 Oct 2026 22:30 EDT: the stored start 03:00Z next occurs
        // tonight and reads 23:00 (EDT); the next local 22:00 is Sunday
        // evening (EST), which is also 03:00Z.
        const now = new Date("2026-11-01T02:30:00Z");
        const values = { ...on, reducedStartTime: "03:00" };
        expect(utcTimeToLocal("03:00", now, NEW_YORK_2026)).toBe("23:00");
        expect(localTimeToUtc("22:00", now, NEW_YORK_2026)).toBe("03:00");
        expect(
            quietHoursTimePatch(values, "end", "22:00", now, NEW_YORK_2026),
        ).toBe("equal");
    });
});

describe("speed", () => {
    test("range is whole MB/s from 1 to the lower normal rate", () => {
        expect(
            quietHoursSpeedRange({
                ...base,
                limitUpstreamBytesPerSecond: 6_000_000,
                limitDownstreamBytesPerSecond: 4_500_000,
            }),
        ).toEqual({ min: 1, max: 4 });
    });

    test("legacy normal rate below 1 MB/s: the patch is the normal rate, never invalid", () => {
        const slow = {
            ...base,
            limitUpstreamBytesPerSecond: 500_000,
            limitDownstreamBytesPerSecond: 750_000,
        };
        expect(quietHoursSpeedRange(slow)).toEqual({ min: 1, max: 1 });
        expect(quietHoursSpeedAdjustable(slow)).toBe(false);
        for (const mbps of [0, 1, 5]) {
            const patch = quietHoursSpeedPatch(slow, mbps);
            expect(patch).toEqual({
                reducedLimitUpstreamBytesPerSecond: 500_000,
                reducedLimitDownstreamBytesPerSecond: 500_000,
            });
        }
        const turnOn = quietHoursOnPatch(slow);
        expect(turnOn.reducedLimitUpstreamBytesPerSecond).toBe(500_000);
        expect(schemaValid(slow, turnOn)).toBe(true);
    });

    test("slider values are clamped into the range", () => {
        const values = {
            ...base,
            limitUpstreamBytesPerSecond: 3_000_000,
            limitDownstreamBytesPerSecond: 3_000_000,
        };
        expect(quietHoursSpeedAdjustable(values)).toBe(true);
        expect(quietHoursSpeedPatch(values, 99)).toEqual({
            reducedLimitUpstreamBytesPerSecond: 3_000_000,
            reducedLimitDownstreamBytesPerSecond: 3_000_000,
        });
        expect(
            quietHoursSpeedPatch(values, 0).reducedLimitUpstreamBytesPerSecond,
        ).toBe(1_000_000);
    });
});

describe("turning on", () => {
    test("defaults to daytime 09:00–17:00 local, stored as UTC", () => {
        // Overnight is when bandwidth and power are most available (user
        // decision 2026-10-27), so the default window is the working day.
        expect(QUIET_HOURS_DEFAULT_LOCAL).toEqual({
            start: "09:00",
            end: "17:00",
        });
        const summer = new Date("2026-07-01T16:00:00Z"); // 12:00 EDT
        const patch = quietHoursOnPatch(base, summer, NEW_YORK_2026);
        expect(patch.reducedStartTime).toBe("13:00");
        expect(patch.reducedEndTime).toBe("21:00");
        expect(utcTimeToLocal("13:00", summer, NEW_YORK_2026)).toBe("09:00");
        expect(utcTimeToLocal("21:00", summer, NEW_YORK_2026)).toBe("17:00");
        const berlinWinter: TimeZoneRule = { offsetMinutes: () => 60 };
        const winter = new Date("2026-01-15T11:00:00Z");
        expect(quietHoursOnPatch(base, winter, berlinWinter)).toMatchObject({
            reducedStartTime: "08:00",
            reducedEndTime: "16:00",
        });
    });

    test("maxClients 1: one reduced Public peer, schema-valid", () => {
        const single = { ...base, maxClients: 1 };
        expect(quietHoursPeersRange(single)).toEqual({ min: 1, max: 1 });
        const patch = quietHoursOnPatch(single);
        expect(patch.reducedMaxClients).toBe(1);
        expect(quietHoursPeersPatch(single, 7)).toEqual({
            reducedMaxClients: 1,
        });
        expect(schemaValid(single, patch)).toBe(true);
    });

    test("sets all five fields; off clears all five", () => {
        const patch = quietHoursOnPatch(base);
        expect(Object.keys(patch).sort()).toEqual(
            Object.keys(QUIET_HOURS_OFF).sort(),
        );
        expect(Object.values(patch).every((v) => v !== undefined)).toBe(true);
        expect(
            Object.values(QUIET_HOURS_OFF).every((v) => v === undefined),
        ).toBe(true);
        expect(schemaValid(base, patch)).toBe(true);
    });
});
