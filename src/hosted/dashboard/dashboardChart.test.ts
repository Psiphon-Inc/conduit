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
import {
    DASHBOARD_WINDOWS,
    DASHBOARD_WINDOW_SPECS,
    aggregateIntoBuckets,
    bucketXPositions,
    buildDashboardBuckets,
    buildDayLabelTimes,
    buildYAxis,
    createLocalCalendar,
    dayLabelTextCandidates,
    dayLabelYearFlags,
    formatDashboardBytes,
    formatDayLabel,
    formatLiveLabel,
    layoutDayLabels,
    parseDashboardWindow,
    planDayLabels,
    seriesHasCoverableGaps,
    seriesStats,
    toLineRuns,
} from "@/src/hosted/dashboard/dashboardChart";

const TORONTO = createLocalCalendar("America/Toronto");
const TOKYO = createLocalCalendar("Asia/Tokyo");
const LA = createLocalCalendar("America/Los_Angeles");
const KOLKATA = createLocalCalendar("Asia/Kolkata");
const SANTIAGO = createLocalCalendar("America/Santiago");

/** Wall-clock instant in a calendar's zone. */
function at(
    calendar: ReturnType<typeof createLocalCalendar>,
    iso: string,
): number {
    const [date, time = "00:00"] = iso.split("T");
    const [year, month, day] = date.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    return calendar.instant(year, month, day, hour) + minute * 60_000;
}

function iso(calendar: ReturnType<typeof createLocalCalendar>, ms: number) {
    const p = calendar.parts(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Jura Medium 12pt is about 6.6pt per glyph; tests use a deliberately wide 7. */
const measure = (text: string) => text.length * 7;

describe("windows and bucketing", () => {
    test("Live (5m), 48h, 7d and 30d in selector order; a stored 5m restores Live", () => {
        expect(DASHBOARD_WINDOWS).toEqual(["5m", "48h", "7d", "30d"]);
        expect(parseDashboardWindow("5m")).toBe("5m");
        expect(parseDashboardWindow("7d")).toBe("7d");
        expect(parseDashboardWindow("live")).toBeNull();
        expect(parseDashboardWindow(null)).toBeNull();
    });

    test("Live has 30 epoch-aligned 10 s buckets ending with the one containing now", () => {
        const now = Date.parse("2026-10-26T17:28:37.250Z");
        const buckets = buildDashboardBuckets("5m", now, TORONTO);
        expect(buckets).toHaveLength(30);
        expect(new Date(buckets[29].startMs).toISOString()).toBe(
            "2026-10-26T17:28:30.000Z",
        );
        expect(new Date(buckets[0].startMs).toISOString()).toBe(
            "2026-10-26T17:23:40.000Z",
        );
        buckets.forEach((bucket) =>
            expect(bucket.endMs - bucket.startMs).toBe(10_000),
        );
        expect(buckets.beforeStartMs).toBe(buckets[0].startMs - 10_000);
        expect(buckets.afterEndMs).toBe(buckets[29].endMs + 10_000);
    });

    test.each([
        [60_000, 5],
        [30_000, 10],
        [10_000, 30],
        [undefined, 30],
        [0, 30],
    ])("Live with %p ms server buckets has %i buckets", (bucketMs, count) => {
        const now = Date.parse("2026-10-26T17:28:37Z");
        const buckets = buildDashboardBuckets("5m", now, KOLKATA, {
            liveBucketMs: bucketMs,
        });
        expect(buckets).toHaveLength(count);
        expect(buckets[count - 1].startMs).toBeLessThanOrEqual(now);
        expect(buckets[count - 1].endMs).toBeGreaterThan(now);
    });

    test.each([
        ["48h", 48, "2026-10-24T14:00", "2026-10-26T13:00"],
        ["7d", 28, "2026-10-19T18:00", "2026-10-26T12:00"],
        ["30d", 30, "2026-09-27T00:00", "2026-10-26T00:00"],
    ] as const)(
        "%s has %i local buckets ending with the one containing now",
        (window, count, first, last) => {
            const now = at(TORONTO, "2026-10-26T13:28");
            const buckets = buildDashboardBuckets(window, now, TORONTO);
            expect(buckets).toHaveLength(count);
            expect(DASHBOARD_WINDOW_SPECS[window].bucketCount).toBe(count);
            expect(iso(TORONTO, buckets[0].startMs)).toBe(first);
            expect(iso(TORONTO, buckets[count - 1].startMs)).toBe(last);
            const hours = { "48h": 1, "7d": 6, "30d": 24 }[window];
            expect(buckets[count - 1].endMs).toBe(
                buckets[count - 1].startMs + hours * 3_600_000,
            );
            buckets.slice(0, -1).forEach((bucket, index) => {
                expect(bucket.endMs).toBe(buckets[index + 1].startMs);
            });
        },
    );

    test("daily buckets follow local midnight across a DST change", () => {
        const now = at(TORONTO, "2026-11-10T09:00");
        const buckets = buildDashboardBuckets("30d", now, TORONTO);
        for (const bucket of buckets) {
            expect(iso(TORONTO, bucket.startMs)).toMatch(/T00:00$/);
        }
        const lengths = buckets
            .slice(0, -1)
            .map((bucket) => (bucket.endMs - bucket.startMs) / 3_600_000);
        expect(lengths).toContain(25);
        expect(lengths.filter((hours) => hours !== 24)).toEqual([25]);
    });

    test("a skipped spring-forward hour resolves to the next valid instant", () => {
        // Toronto skips 02:00–03:00 on 2027-03-14.
        const skipped = TORONTO.instant(2027, 3, 14, 2);
        expect(iso(TORONTO, skipped)).toBe("2027-03-14T03:00");
        expect(TORONTO.instant(2027, 3, 14, 3)).toBe(skipped);
        const now = at(TORONTO, "2027-03-14T05:10");
        const hourly = buildDashboardBuckets("48h", now, TORONTO);
        const starts = hourly.map((bucket) => iso(TORONTO, bucket.startMs));
        expect(new Set(starts).size).toBe(48);
        expect(starts).not.toContain("2027-03-14T02:00");
        hourly.slice(0, -1).forEach((bucket, index) => {
            expect(bucket.endMs).toBe(hourly[index + 1].startMs);
            expect(bucket.endMs - bucket.startMs).toBe(3_600_000);
        });
    });

    test("a repeated fall-back hour is one 2-hour bucket with 48 unique starts", () => {
        // Toronto repeats 01:00–02:00 on 2026-11-01.
        const now = at(TORONTO, "2026-11-01T05:10");
        const hourly = buildDashboardBuckets("48h", now, TORONTO);
        const starts = hourly.map((bucket) => bucket.startMs);
        expect(new Set(starts).size).toBe(48);
        const lengths = hourly.map(
            (bucket) => (bucket.endMs - bucket.startMs) / 3_600_000,
        );
        expect(lengths.filter((hours) => hours !== 1)).toEqual([2]);
        const long = hourly[lengths.indexOf(2)];
        expect(iso(TORONTO, long.startMs)).toBe("2026-11-01T01:00");
        expect(iso(TORONTO, long.endMs)).toBe("2026-11-01T02:00");
    });

    test("midnight transitions (America/Santiago) keep day and 6h boundaries valid", () => {
        // Santiago skips 00:00–01:00 on 2026-09-06 and repeats 23:00 on
        // 2026-04-04, so the day starting 2026-09-06 begins at 01:00.
        expect(iso(SANTIAGO, SANTIAGO.instant(2026, 9, 6, 0))).toBe(
            "2026-09-06T01:00",
        );
        const spring = at(SANTIAGO, "2026-09-07T03:00");
        const days = buildDashboardBuckets("30d", spring, SANTIAGO);
        const sixHours = buildDashboardBuckets("7d", spring, SANTIAGO);
        expect(days.map((bucket) => iso(SANTIAGO, bucket.startMs))).toContain(
            "2026-09-06T01:00",
        );
        expect(
            sixHours.map((bucket) => iso(SANTIAGO, bucket.startMs)),
        ).toContain("2026-09-06T01:00");
        for (const buckets of [days, sixHours]) {
            buckets.slice(0, -1).forEach((bucket, index) => {
                expect(bucket.endMs).toBe(buckets[index + 1].startMs);
                expect(bucket.endMs).toBeGreaterThan(bucket.startMs);
            });
        }
        const lengths = days
            .slice(0, -1)
            .map((bucket) => (bucket.endMs - bucket.startMs) / 3_600_000);
        expect(lengths.filter((hours) => hours !== 24)).toEqual([23]);

        const fall = at(SANTIAGO, "2026-04-10T12:00");
        const autumn = buildDashboardBuckets("30d", fall, SANTIAGO);
        for (const bucket of autumn) {
            expect(iso(SANTIAGO, bucket.startMs)).toMatch(/T00:00$/);
        }
        expect(
            autumn
                .slice(0, -1)
                .map((bucket) => (bucket.endMs - bucket.startMs) / 3_600_000)
                .filter((hours) => hours !== 24),
        ).toEqual([25]);
        const labels = buildDayLabelTimes("30d", days, spring, SANTIAGO);
        expect(iso(SANTIAGO, labels[labels.length - 1])).toBe(
            "2026-09-07T00:00",
        );
    });

    test("half-hour time zones align buckets to local hours", () => {
        const now = at(KOLKATA, "2026-10-26T10:40");
        const buckets = buildDashboardBuckets("48h", now, KOLKATA);
        expect(iso(KOLKATA, buckets[47].startMs)).toBe("2026-10-26T10:00");
    });

    test("sums Data, keeps Connected peaks, and leaves unmeasured buckets as gaps", () => {
        const now = at(TORONTO, "2026-10-26T13:28");
        const buckets = buildDashboardBuckets("7d", now, TORONTO);
        const hour = 3_600_000;
        const start = buckets[26].startMs;
        const points = [
            { timeMs: buckets[0].startMs - hour, personal: 99, public: 99 },
            { timeMs: start, personal: 2, public: 10 },
            { timeMs: start + hour, personal: 5, public: null },
            { timeMs: start + 2 * hour, personal: null, public: 4 },
        ];
        const sum = aggregateIntoBuckets(points, buckets, "sum");
        const max = aggregateIntoBuckets(points, buckets, "max");
        expect(sum.personal[26]).toBe(7);
        expect(sum.public[26]).toBe(14);
        expect(max.personal[26]).toBe(5);
        expect(max.public[26]).toBe(10);
        expect(sum.personal[0]).toBeNull();
        expect(sum.personal[27]).toBeNull();
        expect(seriesStats(sum.personal)).toEqual({
            total: 7,
            peak: 7,
            measured: 1,
        });
    });

    test("gaps break lines, never zero-fill; a lone point is its own run", () => {
        expect(toLineRuns([null, 1, 2, null, 3, null, 0, 0])).toEqual([
            { startIndex: 1, values: [1, 2] },
            { startIndex: 4, values: [3] },
            { startIndex: 6, values: [0, 0] },
        ]);
        expect(toLineRuns([null, null])).toEqual([]);
    });

    test("partial history starts mid-axis at its bucket position", () => {
        const now = at(TORONTO, "2026-10-26T13:28");
        const buckets = buildDashboardBuckets("48h", now, TORONTO);
        const x = bucketXPositions(buckets, 470);
        expect(x[0]).toBe(0);
        expect(x[47]).toBe(470);
        expect(x[24]).toBeCloseTo(240, 0);
    });
});

describe("day labels", () => {
    test("48h labels the two local midnights, even late in the day", () => {
        for (const time of ["2026-10-26T00:30", "2026-10-26T23:30"]) {
            const now = at(TORONTO, time);
            const buckets = buildDashboardBuckets("48h", now, TORONTO);
            const labels = buildDayLabelTimes("48h", buckets, now, TORONTO);
            expect(labels.map((ms) => iso(TORONTO, ms))).toEqual([
                "2026-10-25T00:00",
                "2026-10-26T00:00",
            ]);
        }
    });

    test("7d labels every 2 days back from today (4 labels)", () => {
        const now = at(TORONTO, "2026-10-26T13:28");
        const buckets = buildDashboardBuckets("7d", now, TORONTO);
        const labels = buildDayLabelTimes("7d", buckets, now, TORONTO);
        expect(labels.map((ms) => iso(TORONTO, ms).slice(0, 10))).toEqual([
            "2026-10-20",
            "2026-10-22",
            "2026-10-24",
            "2026-10-26",
        ]);
    });

    test("30d labels every 7 days back from today, at most 4", () => {
        const now = at(TORONTO, "2026-10-26T13:28");
        const buckets = buildDashboardBuckets("30d", now, TORONTO);
        const labels = buildDayLabelTimes("30d", buckets, now, TORONTO);
        expect(labels.map((ms) => iso(TORONTO, ms).slice(0, 10))).toEqual([
            "2026-10-05",
            "2026-10-12",
            "2026-10-19",
            "2026-10-26",
        ]);
    });

    test("uses the device locale and never shows a time", () => {
        const ms = at(TORONTO, "2026-10-26T00:00");
        const base = { timeZone: "America/Toronto", withYear: false };
        expect(formatDayLabel(ms, { ...base, locale: "en-US" })).toBe("Oct 26");
        expect(formatDayLabel(ms, { ...base, locale: "de-DE" })).toBe(
            "26. Okt.",
        );
        expect(formatDayLabel(ms, { ...base, locale: "fr-FR" })).toMatch(
            /^26 oct\.?$/,
        );
        for (const locale of ["en-US", "de-DE", "mr", "ar"]) {
            expect(formatDayLabel(ms, { ...base, locale })).not.toMatch(
                /:\d\d/,
            );
        }
    });

    test("today follows the device time zone", () => {
        const instant = Date.parse("2026-10-26T03:00:00Z");
        const tokyo = buildDayLabelTimes(
            "48h",
            buildDashboardBuckets("48h", instant, TOKYO),
            instant,
            TOKYO,
        );
        const la = buildDayLabelTimes(
            "48h",
            buildDashboardBuckets("48h", instant, LA),
            instant,
            LA,
        );
        const label = (ms: number, timeZone: string) =>
            formatDayLabel(ms, { locale: "en-US", timeZone, withYear: false });
        expect(label(tokyo[1], "Asia/Tokyo")).toBe("Oct 26");
        expect(label(la[1], "America/Los_Angeles")).toBe("Oct 25");
    });

    test("year appears only on the first label after crossing Jan 1", () => {
        const now = at(TORONTO, "2027-01-10T08:00");
        const buckets = buildDashboardBuckets("30d", now, TORONTO);
        const times = buildDayLabelTimes("30d", buckets, now, TORONTO);
        expect(dayLabelYearFlags(times, buckets[0].startMs, TORONTO)).toEqual([
            false,
            false,
            true,
            false,
        ]);
        const placed = planDayLabels({
            window: "30d",
            buckets,
            nowMs: now,
            calendar: TORONTO,
            locale: "en-US",
            plotWidth: 400,
            measure,
        });
        expect(placed.map((label) => label.text)).toEqual([
            "Dec 20",
            "Dec 27",
            "Jan 3, 2027",
            "Jan 10",
        ]);
        const noCrossing = at(TORONTO, "2026-10-26T08:00");
        expect(
            planDayLabels({
                window: "30d",
                buckets: buildDashboardBuckets("30d", noCrossing, TORONTO),
                nowMs: noCrossing,
                calendar: TORONTO,
                locale: "en-US",
                plotWidth: 400,
                measure,
            }).every((label) => !/\d{4}/.test(label.text)),
        ).toBe(true);
    });

    test("edge labels are pulled inward and never cut off", () => {
        const placed = layoutDayLabels({
            labels: [
                { timeMs: 0, text: "Oct 24", width: 40 },
                { timeMs: 100, text: "Oct 26", width: 40 },
            ],
            domainStartMs: 0,
            domainEndMs: 100,
            plotWidth: 200,
        });
        expect(placed.map((label) => label.left)).toEqual([0, 160]);
    });

    test("drops the oldest label while two are closer than 8pt", () => {
        const labels = [0, 33, 66, 100].map((timeMs) => ({
            timeMs,
            text: String(timeMs),
            width: 40,
        }));
        const placed = layoutDayLabels({
            labels,
            domainStartMs: 0,
            domainEndMs: 100,
            plotWidth: 150,
        });
        // 66 collides with today and is dropped; then 0 collides with 33.
        expect(placed.map((label) => label.timeMs)).toEqual([33, 100]);
        for (let i = 1; i < placed.length; i++) {
            const gap =
                placed[i].left - (placed[i - 1].left + placed[i - 1].width);
            expect(gap).toBeGreaterThanOrEqual(8);
        }
    });

    test.each(DASHBOARD_WINDOWS.filter((window) => window !== "5m"))(
        "%s at 320px fits without overlap, rotation or clipping in long locales",
        (window) => {
            // 320 − 2×16 page − 2×16 card − 52 y-axis gutter.
            const plotWidth = 204;
            for (const locale of ["en-US", "de-DE", "pt-BR", "mr", "ar"]) {
                for (const nowIso of ["2026-10-26T13:28", "2027-01-04T09:00"]) {
                    const now = at(TORONTO, nowIso);
                    const buckets = buildDashboardBuckets(window, now, TORONTO);
                    const placed = planDayLabels({
                        window,
                        buckets,
                        nowMs: now,
                        calendar: TORONTO,
                        locale,
                        plotWidth,
                        measure,
                    });
                    expect(placed.length).toBeGreaterThan(0);
                    expect(placed.length).toBeLessThanOrEqual(4);
                    // The newest label (today) always survives.
                    expect(placed[placed.length - 1].timeMs).toBe(
                        TORONTO.startOfDay(now),
                    );
                    placed.forEach((label, index) => {
                        expect(label.left).toBeGreaterThanOrEqual(0);
                        expect(label.left + label.width).toBeLessThanOrEqual(
                            plotWidth,
                        );
                        if (index > 0) {
                            const previous = placed[index - 1];
                            expect(
                                label.left - (previous.left + previous.width),
                            ).toBeGreaterThanOrEqual(8);
                        }
                    });
                }
            }
        },
    );

    test("measurement candidates include with- and without-year texts", () => {
        const now = at(TORONTO, "2026-10-26T13:28");
        const texts = dayLabelTextCandidates({
            window: "48h",
            buckets: buildDashboardBuckets("48h", now, TORONTO),
            nowMs: now,
            calendar: TORONTO,
            locale: "en-US",
        });
        expect(texts).toEqual([
            "Oct 25",
            "Oct 25, 2026",
            "Oct 26",
            "Oct 26, 2026",
        ]);
    });
});

describe("Live labels (clock times)", () => {
    test("labels whole local even minutes inside the domain, newest last", () => {
        const now = at(TORONTO, "2026-10-26T13:28") + 37_000;
        const buckets = buildDashboardBuckets("5m", now, TORONTO);
        const times = buildDayLabelTimes("5m", buckets, now, TORONTO);
        expect(times.map((ms) => iso(TORONTO, ms))).toEqual([
            "2026-10-26T13:24",
            "2026-10-26T13:26",
            "2026-10-26T13:28",
        ]);
        expect(times.length).toBeLessThanOrEqual(4);
    });

    test("even minutes follow the local clock in a 45-minute-offset zone", () => {
        const kathmandu = createLocalCalendar("Asia/Kathmandu");
        const now = Date.parse("2026-10-26T07:43:10Z");
        const times = buildDayLabelTimes(
            "5m",
            buildDashboardBuckets("5m", now, kathmandu),
            now,
            kathmandu,
        );
        expect(times.length).toBeGreaterThan(0);
        for (const ms of times) {
            expect(kathmandu.parts(ms).minute % 2).toBe(0);
        }
    });

    test("clock times use the device locale and time zone", () => {
        const ms = Date.parse("2026-10-26T17:28:00Z");
        expect(
            formatLiveLabel(ms, {
                locale: "en-US",
                timeZone: "America/Toronto",
            }),
        ).toMatch(/^1:28\sPM$/);
        expect(
            formatLiveLabel(ms, { locale: "de-DE", timeZone: "Europe/Berlin" }),
        ).toBe("18:28");
    });

    test.each(["en-US", "de-DE", "pt-BR", "mr", "ar"])(
        "Live at 320px in %s: ≤4 labels, inside the plot, ≥8pt apart, newest kept",
        (locale) => {
            const plotWidth = 204;
            const now = at(TORONTO, "2026-10-26T13:28") + 37_000;
            const buckets = buildDashboardBuckets("5m", now, TORONTO);
            const placed = planDayLabels({
                window: "5m",
                buckets,
                nowMs: now,
                calendar: TORONTO,
                locale,
                plotWidth,
                measure,
            });
            expect(placed.length).toBeGreaterThan(0);
            expect(placed.length).toBeLessThanOrEqual(4);
            expect(iso(TORONTO, placed[placed.length - 1].timeMs)).toBe(
                "2026-10-26T13:28",
            );
            placed.forEach((label, index) => {
                expect(label.left).toBeGreaterThanOrEqual(0);
                expect(label.left + label.width).toBeLessThanOrEqual(plotWidth);
                if (index > 0) {
                    const previous = placed[index - 1];
                    expect(
                        label.left - (previous.left + previous.width),
                    ).toBeGreaterThanOrEqual(8);
                }
            });
            const candidates = dayLabelTextCandidates({
                window: "5m",
                buckets,
                nowMs: now,
                calendar: TORONTO,
                locale,
            });
            for (const label of placed) {
                expect(candidates).toContain(label.text);
            }
        },
    );
});

describe("summary gap note", () => {
    test("counts only gaps the source could have covered", () => {
        const series = {
            personal: [null, null, 1, 2],
            public: [null, null, 3, 4],
        };
        expect(seriesHasCoverableGaps(series)).toBe(true);
        expect(seriesHasCoverableGaps(series, 2)).toBe(false);
        expect(
            seriesHasCoverableGaps(
                { ...series, public: [null, null, 3, null] },
                2,
            ),
        ).toBe(true);
    });
});

describe("y gridlines", () => {
    test.each([
        [0, [0, 1, 2]],
        [1, [0, 1, 2]],
        [3, [0, 5, 10]],
        [10, [0, 5, 10]],
        [37, [0, 25, 50]],
        [120, [0, 100, 200]],
        [230, [0, 125, 250]],
    ])("Connected max %p → whole-number gridlines %p", (max, ticks) => {
        const axis = buildYAxis(max, "connected", "en-US");
        expect(axis.ticks).toEqual(ticks);
        expect(axis.ticks.every(Number.isInteger)).toBe(true);
        expect(axis.labels).toEqual(ticks.map(String));
    });

    test.each([
        [0, ["0", "0.1 MB", "0.2 MB"]],
        [150_000, ["0", "0.1 MB", "0.2 MB"]],
        [89_600_000, ["0", "50 MB", "100 MB"]],
        [350_000_000, ["0", "250 MB", "500 MB"]],
        [400_000_000, ["0", "250 MB", "500 MB"]],
        [1_700_000_000, ["0", "1 GB", "2 GB"]],
        [2_200_000_000, ["0", "2.5 GB", "5 GB"]],
    ])("Data max %p bytes → MB/GB labels %p", (max, labels) => {
        const axis = buildYAxis(max, "data", "en-US");
        expect(axis.labels).toEqual(labels);
        expect(axis.top).toBeGreaterThanOrEqual(max);
        for (const label of axis.labels) {
            expect(label).not.toMatch(/\.\d\d/);
        }
    });

    test.each([
        [0, ["0", "0.5 KB", "1 KB"]],
        [700, ["0", "0.5 KB", "1 KB"]],
        [37_000, ["0", "25 KB", "50 KB"]],
        [150_000, ["0", "100 KB", "200 KB"]],
        [999_000, ["0", "0.5 MB", "1 MB"]],
        [3_400_000, ["0", "2.5 MB", "5 MB"]],
    ])("Live Data max %p bytes → KB/MB labels %p", (max, labels) => {
        const axis = buildYAxis(max, "data", "en-US", {
            allowKilobytes: true,
        });
        expect(axis.labels).toEqual(labels);
        expect(axis.top).toBeGreaterThanOrEqual(max);
    });

    test("gridline numbers use the device locale", () => {
        expect(buildYAxis(2_200_000_000, "data", "de-DE").labels[1]).toBe(
            "2,5 GB",
        );
    });
});

describe("byte totals", () => {
    test.each([
        [0, "en-US", "0", "B"],
        [999, "en-US", "999", "B"],
        [1_240_000_000, "en-US", "1.2", "GB"],
        [436_149_000, "en-US", "436.1", "MB"],
        [999_960, "en-US", "1", "MB"],
        [999.6, "en-US", "1", "KB"],
        [999.4, "en-US", "999", "B"],
        [12_345, "de-DE", "12,3", "KB"],
        [1_250_000_000, "mr", "१.३", "GB"],
    ])("%p bytes in %s → %s %s", (bytes, locale, value, unit) => {
        expect(formatDashboardBytes(bytes, locale)).toEqual({ value, unit });
    });
});
