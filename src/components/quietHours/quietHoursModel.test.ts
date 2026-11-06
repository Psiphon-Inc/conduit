import {
    QUIET_HOURS_DEFAULT_LOCAL,
    QUIET_HOURS_FIELDS,
    QUIET_HOURS_OFF,
    QUIET_HOURS_PEERS_TRACK,
    QUIET_HOURS_SPEED_STEPS_MBPS,
    QUIET_HOURS_SPEED_TRACK,
    clampQuietHoursDraft,
    isQuietHoursDraftValid,
    quietHoursDraftOf,
    quietHoursNormalSpeedMbps,
    quietHoursOnPatch,
    quietHoursPeersPatch,
    quietHoursPeersRange,
    quietHoursSpeedAdjustable,
    quietHoursSpeedPatch,
    quietHoursSpeedRange,
    quietHoursSpeedSteps,
    quietHoursSwitchOnDraft,
    quietHoursTimePatch,
    quietHoursTimesEqual,
    sameQuietHoursDraft,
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
    const pick = (
        values: RuntimeSettingsValues,
        field: "start" | "end",
        local: string,
        now: Date,
    ) => ({
        ...values,
        ...quietHoursTimePatch(field, local, now, NEW_YORK_2026),
    });

    test("a pick becomes a UTC patch for that end only", () => {
        expect(
            quietHoursTimePatch("start", "23:17", summer, NEW_YORK_2026),
        ).toEqual({ reducedStartTime: "03:17" });
        expect(
            quietHoursTimePatch("end", "06:45", summer, NEW_YORK_2026),
        ).toEqual({ reducedEndTime: "10:45" });
        expect(quietHoursTimePatch("end", "bad", summer)).toBeNull();
        expect(
            quietHoursTimesEqual(
                pick(on, "start", "23:17", summer),
                summer,
                NEW_YORK_2026,
            ),
        ).toBe(false);
    });

    test("equal local times are staged but flagged, and the draft is invalid", () => {
        const equal = pick(on, "start", "17:00", summer);
        expect(equal.reducedStartTime).toBe(equal.reducedEndTime);
        expect(quietHoursTimesEqual(equal, summer, NEW_YORK_2026)).toBe(true);
        expect(
            isQuietHoursDraftValid(
                quietHoursDraftOf(equal),
                base,
                summer,
                NEW_YORK_2026,
            ),
        ).toBe(false);
        expect(quietHoursTimesEqual(base)).toBe(false); // off: never equal
    });

    test("DST: local-equal but UTC-different (fall-back overlap) is flagged", () => {
        // Sunday 1 Nov 2026 00:00 EDT. 01:30 happens twice: 05:30Z (EDT) and
        // 06:30Z (EST). The stored end 06:30Z reads 01:30; picking 01:30 as
        // the start stores its first occurrence, 05:30Z — different UTC values,
        // but the page would show “01:30–01:30”.
        const now = new Date("2026-11-01T04:00:00Z");
        const values = pick(
            { ...on, reducedEndTime: "06:30" },
            "start",
            "01:30",
            now,
        );
        expect(values.reducedStartTime).toBe("05:30");
        expect(quietHoursTimesEqual(values, now, NEW_YORK_2026)).toBe(true);
    });

    test("DST: UTC-equal but local-different is flagged (the station can't represent it)", () => {
        // Saturday 31 Oct 2026 22:30 EDT: the stored start 03:00Z next occurs
        // tonight and reads 23:00 (EDT); the next local 22:00 is Sunday
        // evening (EST), which is also 03:00Z.
        const now = new Date("2026-11-01T02:30:00Z");
        const values = { ...on, reducedStartTime: "03:00" };
        expect(utcTimeToLocal("03:00", now, NEW_YORK_2026)).toBe("23:00");
        expect(localTimeToUtc("22:00", now, NEW_YORK_2026)).toBe("03:00");
        expect(
            quietHoursTimesEqual(
                pick(values, "end", "22:00", now),
                now,
                NEW_YORK_2026,
            ),
        ).toBe(true);
    });
});

describe("staged draft", () => {
    const summer = new Date("2026-07-01T16:00:00Z");
    const normal = {
        ...base,
        maxClients: 8,
        limitUpstreamBytesPerSecond: 6_000_000,
        limitDownstreamBytesPerSecond: 4_000_000,
    };
    const on = quietHoursSwitchOnDraft(normal, summer, NEW_YORK_2026);

    test("the draft is exactly the five reduced fields", () => {
        expect(Object.keys(quietHoursDraftOf(normal)).sort()).toEqual(
            [...QUIET_HOURS_FIELDS].sort(),
        );
        expect(Object.keys(on).sort()).toEqual([...QUIET_HOURS_FIELDS].sort());
        expect(
            sameQuietHoursDraft(quietHoursDraftOf(normal), QUIET_HOURS_OFF),
        ).toBe(true);
        expect(sameQuietHoursDraft(on, QUIET_HOURS_OFF)).toBe(false);
    });

    test("switching on restores an applied schedule, else the defaults", () => {
        expect(on).toEqual({
            ...QUIET_HOURS_OFF,
            ...quietHoursOnPatch(normal, summer, NEW_YORK_2026),
        });
        const applied = {
            ...normal,
            reducedStartTime: "02:00",
            reducedEndTime: "11:00",
            reducedMaxClients: 3,
            reducedLimitUpstreamBytesPerSecond: 2_000_000,
            reducedLimitDownstreamBytesPerSecond: 2_000_000,
        };
        expect(quietHoursSwitchOnDraft(applied)).toEqual(
            quietHoursDraftOf(applied),
        );
    });

    test("validity mirrors the schema's reduced-usage rules", () => {
        const valid = (draft: Parameters<typeof isQuietHoursDraftValid>[0]) =>
            isQuietHoursDraftValid(draft, normal, summer, NEW_YORK_2026);
        expect(valid(QUIET_HOURS_OFF)).toBe(true);
        expect(valid(on)).toBe(true);
        expect(schemaValid(normal, on)).toBe(true);
        // Not all five.
        expect(valid({ ...on, reducedMaxClients: undefined })).toBe(false);
        // Above the normal limits (each direction separately).
        expect(valid({ ...on, reducedMaxClients: 9 })).toBe(false);
        expect(
            valid({ ...on, reducedLimitDownstreamBytesPerSecond: 5_000_000 }),
        ).toBe(false);
        expect(
            schemaValid(normal, {
                ...on,
                reducedLimitDownstreamBytesPerSecond: 5_000_000,
            }),
        ).toBe(false);
        // Equal times.
        expect(valid({ ...on, reducedEndTime: on.reducedStartTime })).toBe(
            false,
        );
    });
});

describe("tracks", () => {
    test("the sliders span the full normal ranges: Public peers 1–25, speed 1–40 MB/s", () => {
        expect(QUIET_HOURS_PEERS_TRACK).toEqual({ min: 1, max: 25 });
        expect(QUIET_HOURS_SPEED_TRACK).toEqual({ min: 1, max: 40 });
    });

    test("speed steps: half MB/s below 5, then whole MB/s to 40, all whole bytes/s", () => {
        expect(QUIET_HOURS_SPEED_STEPS_MBPS.slice(0, 10)).toEqual([
            1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6,
        ]);
        expect(QUIET_HOURS_SPEED_STEPS_MBPS.at(0)).toBe(
            QUIET_HOURS_SPEED_TRACK.min,
        );
        expect(QUIET_HOURS_SPEED_STEPS_MBPS.at(-1)).toBe(
            QUIET_HOURS_SPEED_TRACK.max,
        );
        expect(QUIET_HOURS_SPEED_STEPS_MBPS).toHaveLength(8 + 36);
        for (const mbps of QUIET_HOURS_SPEED_STEPS_MBPS)
            expect(Number.isInteger(mbps * 1_000_000)).toBe(true);
    });

    test("selectable Public peers stop at the normal cap (the marker)", () => {
        expect(quietHoursPeersRange({ ...base, maxClients: 2 })).toEqual({
            min: 1,
            max: 2,
        });
        expect(quietHoursPeersRange({ ...base, maxClients: 25 })).toEqual({
            min: 1,
            max: 25,
        });
        // Values past the marker clamp to it, so tunnel-core never sees a
        // reduced cap above the normal one.
        expect(quietHoursPeersPatch({ ...base, maxClients: 2 }, 25)).toEqual({
            reducedMaxClients: 2,
        });
    });
});

describe("speed", () => {
    test("range is 1 to the highest step at or below the lower normal rate", () => {
        expect(
            quietHoursSpeedRange({
                ...base,
                limitUpstreamBytesPerSecond: 6_000_000,
                limitDownstreamBytesPerSecond: 4_500_000,
            }),
        ).toEqual({ min: 1, max: 4.5 });
        // A normal speed between steps is itself the ceiling.
        expect(
            quietHoursSpeedRange({
                ...base,
                limitUpstreamBytesPerSecond: 5_700_000,
                limitDownstreamBytesPerSecond: 5_700_000,
            }),
        ).toEqual({ min: 1, max: 5.7 });
        expect(
            quietHoursSpeedRange({
                ...base,
                limitUpstreamBytesPerSecond: 3_200_000,
                limitDownstreamBytesPerSecond: 3_200_000,
            }),
        ).toEqual({ min: 1, max: 3.2 });
        // A legacy normal rate above the track's 40 MB/s stops at 40.
        expect(
            quietHoursSpeedRange({
                ...base,
                limitUpstreamBytesPerSecond: 60_000_000,
                limitDownstreamBytesPerSecond: 60_000_000,
            }),
        ).toEqual({ min: 1, max: 40 });
    });

    test("an off-step normal speed is inserted as a step; choosing it saves exactly the normal rate", () => {
        const values = {
            ...base,
            limitUpstreamBytesPerSecond: 2_300_000,
            limitDownstreamBytesPerSecond: 2_300_000,
        };
        const steps = quietHoursSpeedSteps(values);
        expect(steps.slice(0, 5)).toEqual([1, 1.5, 2, 2.3, 2.5]);
        expect(steps).toHaveLength(QUIET_HOURS_SPEED_STEPS_MBPS.length + 1);
        expect(quietHoursSpeedRange(values)).toEqual({ min: 1, max: 2.3 });
        expect(quietHoursSpeedPatch(values, 2.3)).toEqual({
            reducedLimitUpstreamBytesPerSecond: 2_300_000,
            reducedLimitDownstreamBytesPerSecond: 2_300_000,
        });
        expect(
            quietHoursSpeedPatch(values, 40).reducedLimitUpstreamBytesPerSecond,
        ).toBe(2_300_000);
        expect(
            quietHoursSpeedPatch(values, 2.1)
                .reducedLimitUpstreamBytesPerSecond,
        ).toBe(2_000_000);
        // On-step and above-track normals add nothing.
        expect(
            quietHoursSpeedSteps({
                ...base,
                limitUpstreamBytesPerSecond: 3_000_000,
                limitDownstreamBytesPerSecond: 3_000_000,
            }),
        ).toBe(QUIET_HOURS_SPEED_STEPS_MBPS);
        expect(
            quietHoursSpeedSteps({
                ...base,
                limitUpstreamBytesPerSecond: 60_000_000,
                limitDownstreamBytesPerSecond: 60_000_000,
            }),
        ).toBe(QUIET_HOURS_SPEED_STEPS_MBPS);
    });

    test("Public peers are whole numbers, so the ceiling is always exactly the normal cap", () => {
        for (let maxClients = 1; maxClients <= 25; maxClients++)
            expect(quietHoursPeersRange({ ...base, maxClients }).max).toBe(
                maxClients,
            );
    });

    test("the marker is the lower normal rate in MB/s", () => {
        expect(
            quietHoursNormalSpeedMbps({
                ...base,
                limitUpstreamBytesPerSecond: 6_000_000,
                limitDownstreamBytesPerSecond: 4_500_000,
            }),
        ).toBe(4.5);
    });

    test("half steps below 5 MB/s: snapped to the nearest step, whole bytes/s, schema-valid", () => {
        const values = {
            ...base,
            limitUpstreamBytesPerSecond: 3_000_000,
            limitDownstreamBytesPerSecond: 3_000_000,
        };
        expect(quietHoursSpeedPatch(values, 1.5)).toEqual({
            reducedLimitUpstreamBytesPerSecond: 1_500_000,
            reducedLimitDownstreamBytesPerSecond: 1_500_000,
        });
        expect(
            quietHoursSpeedPatch(values, 2.4)
                .reducedLimitUpstreamBytesPerSecond,
        ).toBe(2_500_000);
        expect(
            quietHoursSpeedPatch(values, 1.25)
                .reducedLimitUpstreamBytesPerSecond,
        ).toBe(1_000_000);
        expect(
            schemaValid(values, {
                ...quietHoursOnPatch(values),
                ...quietHoursSpeedPatch(values, 2.5),
            }),
        ).toBe(true);
        // Above 5 MB/s only whole MB/s.
        const fast = {
            ...base,
            limitUpstreamBytesPerSecond: 20_000_000,
            limitDownstreamBytesPerSecond: 20_000_000,
        };
        expect(
            quietHoursSpeedPatch(fast, 7.4).reducedLimitUpstreamBytesPerSecond,
        ).toBe(7_000_000);
    });

    test("legacy normal rate below 1 MB/s: the patch is the normal rate, never invalid", () => {
        const slow = {
            ...base,
            limitUpstreamBytesPerSecond: 500_000,
            limitDownstreamBytesPerSecond: 750_000,
        };
        // The normal rate itself is the only step offered.
        expect(quietHoursSpeedRange(slow)).toEqual({ min: 0.5, max: 0.5 });
        expect(quietHoursSpeedSteps(slow)[0]).toBe(0.5);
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

    test("the default speed is the step at or below half the normal speed", () => {
        const speedAt = (mbps: number) =>
            quietHoursOnPatch({
                ...base,
                limitUpstreamBytesPerSecond: mbps * 1_000_000,
                limitDownstreamBytesPerSecond: mbps * 1_000_000,
            }).reducedLimitUpstreamBytesPerSecond;
        expect(speedAt(2)).toBe(1_000_000);
        expect(speedAt(3)).toBe(1_500_000);
        expect(speedAt(6)).toBe(3_000_000);
        expect(speedAt(11)).toBe(5_000_000);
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

describe("clampQuietHoursDraft", () => {
    const values = {
        ...base,
        maxClients: 3,
        limitUpstreamBytesPerSecond: 2_000_000,
        limitDownstreamBytesPerSecond: 4_000_000,
    };
    test("caps reduced values to the current normal limits (min 1)", () => {
        expect(
            clampQuietHoursDraft(
                {
                    reducedStartTime: "22:00",
                    reducedEndTime: "07:00",
                    reducedMaxClients: 7,
                    reducedLimitUpstreamBytesPerSecond: 6_000_000,
                    reducedLimitDownstreamBytesPerSecond: 0,
                },
                values,
            ),
        ).toEqual({
            reducedStartTime: "22:00",
            reducedEndTime: "07:00",
            reducedMaxClients: 3,
            reducedLimitUpstreamBytesPerSecond: 2_000_000,
            reducedLimitDownstreamBytesPerSecond: 1,
        });
    });
    test("leaves a valid or switched-off draft untouched (same object)", () => {
        const valid = {
            reducedStartTime: "22:00",
            reducedEndTime: "07:00",
            reducedMaxClients: 2,
            reducedLimitUpstreamBytesPerSecond: 1_000_000,
            reducedLimitDownstreamBytesPerSecond: 1_000_000,
        };
        expect(clampQuietHoursDraft(valid, values)).toBe(valid);
        expect(clampQuietHoursDraft(QUIET_HOURS_OFF, values)).toBe(
            QUIET_HOURS_OFF,
        );
    });
});
