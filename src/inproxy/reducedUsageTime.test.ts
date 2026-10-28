import {
    type TimeZoneRule,
    deviceTimeZone,
    formatTimeOfDay,
    isReducedWindowAt,
    localTimeToUtc,
    nextLocalOccurrence,
    nextUtcOccurrence,
    parseTimeOfDay,
    timeZoneObservesDaylightSaving,
    utcTimeToLocal,
} from "@/src/inproxy/reducedUsageTime";

const fixedZone = (offsetMinutes: number): TimeZoneRule => ({
    offsetMinutes: () => offsetMinutes,
});
const KOLKATA = fixedZone(330);
const BERLIN_WINTER = fixedZone(60);
const TOKYO = fixedZone(540);
const UTC = fixedZone(0);

/** America/New_York 2026: EDT (UTC−4) from 8 Mar 07:00Z to 1 Nov 06:00Z, else EST (UTC−5). */
const NEW_YORK_2026: TimeZoneRule = {
    offsetMinutes: (at) =>
        at.getTime() >= Date.UTC(2026, 2, 8, 7) &&
        at.getTime() < Date.UTC(2026, 10, 1, 6)
            ? -240
            : -300,
};

/**
 * A Samoa-like zone (UTC+13 standard, UTC+14 daylight saving): spring forward
 * 2026-09-27 03:00 → 04:00 local (2026-09-26T14:00Z), fall back
 * 2026-04-05 04:00 → 03:00 local (2026-04-04T14:00Z).
 */
const SAMOA_LIKE: TimeZoneRule = {
    offsetMinutes: (at) =>
        at.getTime() >= Date.UTC(2026, 3, 4, 14) &&
        at.getTime() < Date.UTC(2026, 8, 26, 14)
            ? 13 * 60
            : 14 * 60,
};

describe("parse/format", () => {
    test("formatTimeOfDay zero pads and wraps", () => {
        expect(formatTimeOfDay(0)).toBe("00:00");
        expect(formatTimeOfDay(7 * 60 + 5)).toBe("07:05");
        expect(formatTimeOfDay(23 * 60 + 59)).toBe("23:59");
        expect(formatTimeOfDay(24 * 60 + 1)).toBe("00:01");
        expect(formatTimeOfDay(-1)).toBe("23:59");
    });

    test("parseTimeOfDay accepts every minute and rejects malformed values", () => {
        for (let minute = 0; minute < 24 * 60; minute++) {
            expect(parseTimeOfDay(formatTimeOfDay(minute))).toBe(minute);
        }
        for (const bad of ["24:00", "7:00", "07:60", "nope", "", "07:00 "]) {
            expect(parseTimeOfDay(bad)).toBeNull();
        }
    });
});

describe("local ↔ UTC under fixed UTC storage", () => {
    test("minute precision: every local minute round-trips (no 30-minute rounding)", () => {
        const now = new Date("2026-03-10T12:00:00Z");
        for (const zone of [KOLKATA, NEW_YORK_2026, deviceTimeZone]) {
            for (let minute = 0; minute < 24 * 60; minute++) {
                const local = formatTimeOfDay(minute);
                const utc = localTimeToUtc(local, now, zone);
                expect(utc).not.toBeNull();
                expect(utcTimeToLocal(utc ?? "", now, zone)).toBe(local);
            }
        }
        // +05:30: 22:17 local is 16:47 UTC.
        expect(localTimeToUtc("22:17", now, KOLKATA)).toBe("16:47");
    });

    test("overnight local schedules map to UTC (and may stop being overnight)", () => {
        const summer = new Date("2026-07-01T16:00:00Z"); // 12:00 EDT
        expect(localTimeToUtc("22:00", summer, NEW_YORK_2026)).toBe("02:00");
        expect(localTimeToUtc("07:00", summer, NEW_YORK_2026)).toBe("11:00");
        const winter = new Date("2026-01-15T11:00:00Z"); // 12:00 CET
        expect(localTimeToUtc("22:00", winter, BERLIN_WINTER)).toBe("21:00");
        expect(localTimeToUtc("07:00", winter, BERLIN_WINTER)).toBe("06:00");
    });

    test("DST: a stored UTC schedule stays fixed and its local reading moves by an hour", () => {
        // A user-picked overnight schedule (test fixture, not a default).
        const OVERNIGHT_LOCAL = { start: "22:00", end: "07:00" } as const;
        const summer = new Date("2026-07-01T16:00:00Z");
        const start = localTimeToUtc(
            OVERNIGHT_LOCAL.start,
            summer,
            NEW_YORK_2026,
        );
        const end = localTimeToUtc(OVERNIGHT_LOCAL.end, summer, NEW_YORK_2026);
        expect([start, end]).toEqual(["02:00", "11:00"]);
        // Same stored values, read in winter (EST, UTC−5): an hour earlier.
        const winter = new Date("2026-12-01T17:00:00Z");
        expect(utcTimeToLocal(start ?? "", winter, NEW_YORK_2026)).toBe(
            "21:00",
        );
        expect(utcTimeToLocal(end ?? "", winter, NEW_YORK_2026)).toBe("06:00");
        expect(utcTimeToLocal(start ?? "", summer, NEW_YORK_2026)).toBe(
            "22:00",
        );
    });

    test("DST: conversions use the offset at the next occurrence, not today's", () => {
        // Saturday 2026-10-31 23:00 EDT; clocks fall back Sunday 02:00 local.
        const now = new Date("2026-11-01T03:00:00Z");
        // Next local 22:00 is Sunday evening, after the change (EST).
        expect(localTimeToUtc("22:00", now, NEW_YORK_2026)).toBe("03:00");
        expect(utcTimeToLocal("03:00", now, NEW_YORK_2026)).toBe("22:00");
        // Next local 07:00 is Sunday morning, also EST.
        expect(localTimeToUtc("07:00", now, NEW_YORK_2026)).toBe("12:00");
        // A stored 02:00 UTC next occurs Sunday 02:00Z = 21:00 EST.
        expect(utcTimeToLocal("02:00", now, NEW_YORK_2026)).toBe("21:00");
        // Spring forward: local 02:30 on 8 March does not exist; it resolves
        // to 03:30 EDT (07:30Z), as the station will observe it.
        const beforeSpring = new Date("2026-03-08T05:00:00Z"); // 00:00 EST
        expect(
            nextLocalOccurrence(150, beforeSpring, NEW_YORK_2026).toISOString(),
        ).toBe("2026-03-08T07:30:00.000Z");
    });

    test("time-zone change: the stored schedule is unchanged; the local reading follows the zone", () => {
        const now = new Date("2026-01-15T12:00:00Z");
        const stored = [
            localTimeToUtc("22:00", now, BERLIN_WINTER),
            localTimeToUtc("07:00", now, BERLIN_WINTER),
        ];
        expect(stored).toEqual(["21:00", "06:00"]);
        expect(
            stored.map((utc) => utcTimeToLocal(utc ?? "", now, TOKYO)),
        ).toEqual(["06:00", "15:00"]);
    });

    test("next-occurrence helpers return instants strictly after now", () => {
        const now = new Date("2026-05-05T10:30:00Z");
        expect(nextUtcOccurrence(10 * 60 + 30, now).toISOString()).toBe(
            "2026-05-06T10:30:00.000Z",
        );
        expect(nextUtcOccurrence(10 * 60 + 31, now).toISOString()).toBe(
            "2026-05-05T10:31:00.000Z",
        );
        expect(nextLocalOccurrence(9 * 60, now, UTC).toISOString()).toBe(
            "2026-05-06T09:00:00.000Z",
        );
        // 10:30Z is exactly 16:00 IST, so the next 16:00 IST is tomorrow.
        expect(nextLocalOccurrence(16 * 60, now, KOLKATA).toISOString()).toBe(
            "2026-05-06T10:30:00.000Z",
        );
    });

    test("malformed values convert to null", () => {
        expect(localTimeToUtc("bad")).toBeNull();
        expect(utcTimeToLocal("25:00")).toBeNull();
    });
});

describe("large offsets near a transition (UTC+13/+14)", () => {
    test("spring-forward gap resolves an hour later; neighbours are exact", () => {
        // 2026-09-27 00:00 local (+13) = 2026-09-26T11:00Z.
        const now = new Date("2026-09-26T11:00:00Z");
        const at = (local: string) =>
            nextLocalOccurrence(
                parseTimeOfDay(local) ?? 0,
                now,
                SAMOA_LIKE,
            ).toISOString();
        expect(at("02:59")).toBe("2026-09-26T13:59:00.000Z"); // +13
        expect(at("03:30")).toBe("2026-09-26T14:30:00.000Z"); // gap → 04:30 +14
        expect(at("04:00")).toBe("2026-09-26T14:00:00.000Z"); // +14
        expect(at("23:00")).toBe("2026-09-27T09:00:00.000Z"); // +14
    });

    test("fall-back overlap resolves to the first occurrence", () => {
        // 2026-04-05 00:00 local (+14) = 2026-04-04T10:00Z.
        const now = new Date("2026-04-04T10:00:00Z");
        const at = (local: string) =>
            nextLocalOccurrence(
                parseTimeOfDay(local) ?? 0,
                now,
                SAMOA_LIKE,
            ).toISOString();
        expect(at("03:30")).toBe("2026-04-04T13:30:00.000Z"); // first, +14
        expect(at("04:30")).toBe("2026-04-04T15:30:00.000Z"); // +13
        expect(at("02:00")).toBe("2026-04-04T12:00:00.000Z"); // +14
    });

    test("on both transition days the display is the next real switch time", () => {
        for (const iso of ["2026-09-26T11:00:00Z", "2026-04-04T10:00:00Z"]) {
            const now = new Date(iso);
            for (let minute = 0; minute < 24 * 60; minute++) {
                const local = formatTimeOfDay(minute);
                const utc = localTimeToUtc(local, now, SAMOA_LIKE) ?? "";
                const back = utcTimeToLocal(utc, now, SAMOA_LIKE);
                if (back === local) continue;
                const picked = nextLocalOccurrence(minute, now, SAMOA_LIKE);
                const next = nextUtcOccurrence(parseTimeOfDay(utc) ?? 0, now);
                const gap =
                    iso.startsWith("2026-09") && minute >= 180 && minute < 240;
                // A gap pick reads an hour later; otherwise the stored UTC
                // time recurs before the picked local one (a 23/25-hour local
                // day) and the page shows that earlier, real switch time.
                if (gap) expect(back).toBe(formatTimeOfDay(minute + 60));
                else {
                    expect(next.getTime()).toBeLessThan(picked.getTime());
                    const wall = new Date(
                        next.getTime() +
                            SAMOA_LIKE.offsetMinutes(next) * 60_000,
                    );
                    expect(back).toBe(
                        formatTimeOfDay(
                            wall.getUTCHours() * 60 + wall.getUTCMinutes(),
                        ),
                    );
                }
            }
        }
        const winter = new Date("2026-06-01T00:00:00Z");
        const summer = new Date("2026-12-01T00:00:00Z");
        expect(localTimeToUtc("22:00", winter, SAMOA_LIKE)).toBe("09:00");
        expect(localTimeToUtc("22:00", summer, SAMOA_LIKE)).toBe("08:00");
        expect(utcTimeToLocal("09:00", summer, SAMOA_LIKE)).toBe("23:00");
    });
});

describe("tunnel-core window rule (explanation only)", () => {
    test("start inclusive, end exclusive, overnight when start > end", () => {
        const at = (iso: string) => new Date(iso);
        expect(
            isReducedWindowAt("22:00", "06:00", at("2026-01-01T22:00:00Z")),
        ).toBe(true);
        expect(
            isReducedWindowAt("22:00", "06:00", at("2026-01-01T05:59:00Z")),
        ).toBe(true);
        expect(
            isReducedWindowAt("22:00", "06:00", at("2026-01-01T06:00:00Z")),
        ).toBe(false);
        expect(
            isReducedWindowAt("09:00", "17:00", at("2026-01-01T12:00:00Z")),
        ).toBe(true);
        expect(
            isReducedWindowAt("09:00", "17:00", at("2026-01-01T17:00:00Z")),
        ).toBe(false);
        expect(
            isReducedWindowAt("09:00", "09:00", at("2026-01-01T09:00:00Z")),
        ).toBe(false);
    });
});

test("timeZoneObservesDaylightSaving distinguishes DST zones", () => {
    const now = new Date("2026-03-01T00:00:00Z");
    expect(timeZoneObservesDaylightSaving(now, NEW_YORK_2026)).toBe(true);
    expect(timeZoneObservesDaylightSaving(now, KOLKATA)).toBe(false);
});
