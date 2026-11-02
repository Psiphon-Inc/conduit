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

/**
 * Pure Dashboard chart rules: window bucketing, local
 * day labels, label collision layout, y gridlines and gap segmentation. No
 * React or platform imports so every rule is unit-testable with an explicit
 * time zone and locale.
 */

/**
 * Selector order: Live (the last 5 minutes,
 * overriding the design's earlier removal of `5m`), then 48h, 7d and 30d. The Live ID
 * is `5m`: it is the stored preference value, the hosted recent window and
 * the `dash-window-5m` test ID used before 2.6.
 */
export const DASHBOARD_WINDOWS = ["5m", "48h", "7d", "30d"] as const;
export type DashboardWindow = (typeof DASHBOARD_WINDOWS)[number];

/** The Live window (last 5 minutes). */
export const DASHBOARD_LIVE_WINDOW = "5m" satisfies DashboardWindow;
export type DashboardLiveWindow = typeof DASHBOARD_LIVE_WINDOW;
/** Windows bucketed on the local calendar with day labels. */
export type DashboardDayWindow = Exclude<DashboardWindow, DashboardLiveWindow>;

export function isDashboardLiveWindow(
    window: DashboardWindow,
): window is DashboardLiveWindow {
    return window === DASHBOARD_LIVE_WINDOW;
}

/** Live covers the last five minutes. */
export const DASHBOARD_LIVE_SPAN_MS = 5 * 60_000;
/**
 * Live bucket size when the source does not dictate one: This Device's
 * native one-second samples are summed (Data) or peaked (Connected) into
 * 10-second buckets (30 points). Cloud uses the server's `bucket_seconds`.
 */
export const DASHBOARD_LIVE_DEFAULT_BUCKET_MS = 10_000;
/** Live x labels: clock times at local even minutes, newest first. */
export const DASHBOARD_LIVE_LABEL_EVERY_MINUTES = 2;
export const DASHBOARD_LIVE_MAX_LABELS = 4;

export const DASHBOARD_METRICS = ["connected", "data"] as const;
export type DashboardMetric = (typeof DASHBOARD_METRICS)[number];

type DashboardBucketUnit = "hour" | "six-hours" | "day";

interface DashboardWindowSpec {
    readonly bucketUnit: DashboardBucketUnit;
    readonly bucketCount: number;
    readonly labelEveryDays: number;
    readonly maxLabels: number;
}

/** Chart-date table: 48 hourly, 28 six-hourly and 30 daily points. */
export const DASHBOARD_WINDOW_SPECS: Readonly<
    Record<DashboardDayWindow, DashboardWindowSpec>
> = {
    "48h": {
        bucketUnit: "hour",
        bucketCount: 48,
        labelEveryDays: 1,
        maxLabels: 2,
    },
    "7d": {
        bucketUnit: "six-hours",
        bucketCount: 28,
        labelEveryDays: 2,
        maxLabels: 4,
    },
    "30d": {
        bucketUnit: "day",
        bucketCount: 30,
        labelEveryDays: 7,
        maxLabels: 4,
    },
};

/** Labels are never closer than this many points. */
export const DASHBOARD_LABEL_MIN_GAP = 8;

export function parseDashboardWindow(value: unknown): DashboardWindow | null {
    return DASHBOARD_WINDOWS.find((window) => window === value) ?? null;
}

/** With no (valid) stored choice the Dashboard opens on Live. */
export const DEFAULT_DASHBOARD_WINDOW: DashboardWindow = "5m";

/** The stored window when valid, else Live. */
export function resolveStoredDashboardWindow(stored: unknown): DashboardWindow {
    return parseDashboardWindow(stored) ?? DEFAULT_DASHBOARD_WINDOW;
}

const HOUR_MS = 60 * 60 * 1000;

interface LocalDateParts {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour: number;
    readonly minute: number;
}

/** Wall-clock arithmetic in one IANA time zone (DST-safe). */
export interface LocalCalendar {
    readonly timeZone: string | undefined;
    parts(ms: number): LocalDateParts;
    /** Instant of a local wall-clock hour; DST gaps resolve to the next valid instant. */
    instant(year: number, month: number, day: number, hour: number): number;
    startOfDay(ms: number): number;
}

/**
 * Creates a calendar for `timeZone`, or for the device's zone when omitted.
 * Falls back to the JS engine's local `Date` methods if `Intl` time-zone
 * support is unavailable.
 */
export function createLocalCalendar(timeZone?: string): LocalCalendar {
    let formatter: Intl.DateTimeFormat | null = null;
    try {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone,
            hourCycle: "h23",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "numeric",
        });
        if (typeof formatter.formatToParts !== "function") {
            formatter = null;
        }
    } catch {
        formatter = null;
    }

    const parts = (ms: number): LocalDateParts => {
        if (!formatter) {
            const date = new Date(ms);
            return {
                year: date.getFullYear(),
                month: date.getMonth() + 1,
                day: date.getDate(),
                hour: date.getHours(),
                minute: date.getMinutes(),
            };
        }
        const values: Record<string, number> = {};
        for (const part of formatter.formatToParts(new Date(ms))) {
            if (part.type !== "literal") {
                values[part.type] = Number(part.value);
            }
        }
        return {
            year: values.year,
            month: values.month,
            day: values.day,
            hour: values.hour % 24,
            minute: values.minute,
        };
    };

    const offsetAt = (ms: number): number => {
        const p = parts(ms);
        const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
        return asUtc - Math.floor(ms / 60_000) * 60_000;
    };

    const sameWallClock = (
        ms: number,
        year: number,
        month: number,
        day: number,
        hour: number,
    ) => {
        const p = parts(ms);
        return (
            p.year === year &&
            p.month === month &&
            p.day === day &&
            p.hour === hour &&
            p.minute === 0
        );
    };

    const instant = (
        year: number,
        month: number,
        day: number,
        hour: number,
    ): number => {
        if (!formatter) {
            return new Date(year, month - 1, day, hour).getTime();
        }
        const guess = Date.UTC(year, month - 1, day, hour);
        // Offsets a day either side bracket any single transition.
        const before = guess - offsetAt(guess - 24 * HOUR_MS);
        const after = guess - offsetAt(guess + 24 * HOUR_MS);
        const valid = [before, after].filter((candidate) =>
            sameWallClock(candidate, year, month, day, hour),
        );
        if (valid.length > 0) {
            // Repeated (fall-back) hours resolve to their first occurrence.
            return Math.min(...valid);
        }
        // Skipped (spring-forward) wall-clock time: using the pre-transition
        // offset lands on the transition, the next valid instant.
        return before;
    };

    return {
        timeZone,
        parts,
        instant,
        startOfDay: (ms) => {
            const p = parts(ms);
            return instant(p.year, p.month, p.day, 0);
        },
    };
}

function bucketStartOf(
    unit: DashboardBucketUnit,
    ms: number,
    calendar: LocalCalendar,
): number {
    const p = calendar.parts(ms);
    switch (unit) {
        case "hour":
            return calendar.instant(p.year, p.month, p.day, p.hour);
        case "six-hours":
            return calendar.instant(
                p.year,
                p.month,
                p.day,
                Math.floor(p.hour / 6) * 6,
            );
        case "day":
            return calendar.instant(p.year, p.month, p.day, 0);
    }
}

export interface DashboardBucket {
    readonly startMs: number;
    /** Exclusive local end (the next bucket's start, also for the newest). */
    readonly endMs: number;
}

/** Start of the bucket after the one starting at `startMs` (DST-safe). */
function nextBucketStart(
    unit: DashboardBucketUnit,
    startMs: number,
    calendar: LocalCalendar,
): number {
    const nominal =
        unit === "hour"
            ? HOUR_MS
            : unit === "six-hours"
              ? 6 * HOUR_MS
              : 24 * HOUR_MS;
    let probe = startMs + nominal;
    while (bucketStartOf(unit, probe, calendar) <= startMs) {
        probe += HOUR_MS / 2;
    }
    return bucketStartOf(unit, probe, calendar);
}

/**
 * Local-aligned buckets for a window, oldest first, the newest containing
 * `nowMs` (so the newest point is today).
 */
/**
 * Window buckets plus the local buckets just outside it, used to decide that
 * an interval mostly belonging to a neighbouring bucket is not in the window.
 */
export type DashboardBucketGrid = DashboardBucket[] & {
    /** Start of the local bucket before the window (it ends at `[0].startMs`). */
    readonly beforeStartMs: number;
    /** End of the local bucket after the window (it starts at the last `endMs`). */
    readonly afterEndMs: number;
};

export function buildDashboardBuckets(
    window: DashboardWindow,
    nowMs: number,
    calendar: LocalCalendar,
    options?: {
        /** Live bucket size (default 10 s); ignored by the day windows. */
        readonly liveBucketMs?: number;
    },
): DashboardBucketGrid {
    if (isDashboardLiveWindow(window)) {
        return buildLiveBuckets(nowMs, options?.liveBucketMs);
    }
    const spec = DASHBOARD_WINDOW_SPECS[window];
    const starts: number[] = [bucketStartOf(spec.bucketUnit, nowMs, calendar)];
    while (starts.length < spec.bucketCount) {
        starts.unshift(bucketStartOf(spec.bucketUnit, starts[0] - 1, calendar));
    }
    const lastEnd = nextBucketStart(
        spec.bucketUnit,
        starts[starts.length - 1],
        calendar,
    );
    const buckets = starts.map((startMs, index) => ({
        startMs,
        endMs: starts[index + 1] ?? lastEnd,
    }));
    return Object.assign(buckets, {
        beforeStartMs: bucketStartOf(spec.bucketUnit, starts[0] - 1, calendar),
        afterEndMs: nextBucketStart(spec.bucketUnit, lastEnd, calendar),
    });
}

/**
 * Live grid: `round(5 min / bucketMs)` equal buckets aligned to the Unix
 * epoch (so to UTC, like the server's buckets; sub-hour boundaries are the
 * same in every whole-minute time zone), the newest containing `nowMs`.
 */
function buildLiveBuckets(
    nowMs: number,
    requestedBucketMs: number | undefined,
): DashboardBucketGrid {
    const bucketMs =
        requestedBucketMs !== undefined &&
        Number.isFinite(requestedBucketMs) &&
        requestedBucketMs >= 1000
            ? Math.round(requestedBucketMs)
            : DASHBOARD_LIVE_DEFAULT_BUCKET_MS;
    const count = Math.max(1, Math.round(DASHBOARD_LIVE_SPAN_MS / bucketMs));
    const newestStart = Math.floor(nowMs / bucketMs) * bucketMs;
    const buckets: DashboardBucket[] = [];
    for (let index = 0; index < count; index++) {
        const startMs = newestStart - (count - 1 - index) * bucketMs;
        buckets.push({ startMs, endMs: startMs + bucketMs });
    }
    return Object.assign(buckets, {
        beforeStartMs: buckets[0].startMs - bucketMs,
        afterEndMs: newestStart + 2 * bucketMs,
    });
}

/** One reported interval: `null` means not measured (a gap), never zero. */
export interface DashboardSourcePoint {
    readonly timeMs: number;
    /**
     * Length of the reported interval `[timeMs, timeMs + durationMs)`. When
     * set, the interval goes to the local bucket it overlaps most (ties to
     * the newer bucket) and is dropped if that bucket is outside the window
     * (`bucketIndexByOverlap`). Without it the point goes to the bucket
     * containing `timeMs`.
     */
    readonly durationMs?: number;
    readonly personal: number | null;
    readonly public: number | null;
}

export interface DashboardSeries {
    readonly buckets: readonly DashboardBucket[];
    readonly personal: readonly (number | null)[];
    readonly public: readonly (number | null)[];
}

/** Data sums per bucket; Connected keeps the peak, matching the source. */
export function aggregationForMetric(metric: DashboardMetric): "sum" | "max" {
    return metric === "data" ? "sum" : "max";
}

/**
 * Assigns each measured source point (or interval) to one window bucket.
 * Buckets without a measured point stay `null` (a gap); points outside the
 * window, and intervals that mostly belong outside it, are dropped. Totals
 * are computed from the result, so they always equal the plotted data.
 */
export function aggregateIntoBuckets(
    points: readonly DashboardSourcePoint[],
    buckets: readonly DashboardBucket[],
    aggregation: "sum" | "max",
): DashboardSeries {
    const personal: (number | null)[] = buckets.map(() => null);
    const publicValues: (number | null)[] = buckets.map(() => null);
    const combine = (current: number | null, next: number) =>
        current === null
            ? next
            : aggregation === "sum"
              ? current + next
              : Math.max(current, next);
    for (const point of points) {
        const index =
            point.durationMs !== undefined && point.durationMs > 0
                ? bucketIndexByOverlap(buckets, point.timeMs, point.durationMs)
                : bucketIndexOf(buckets, point.timeMs);
        if (index < 0) continue;
        if (point.personal !== null && Number.isFinite(point.personal)) {
            personal[index] = combine(personal[index], point.personal);
        }
        if (point.public !== null && Number.isFinite(point.public)) {
            publicValues[index] = combine(publicValues[index], point.public);
        }
    }
    return { buckets, personal, public: publicValues };
}

function bucketIndexOf(
    buckets: readonly DashboardBucket[],
    timeMs: number,
): number {
    if (!Number.isFinite(timeMs) || buckets.length === 0) return -1;
    const newest = buckets.length - 1;
    // Clock skew can stamp the newest report slightly ahead of local now.
    if (timeMs >= buckets[newest].startMs) return newest;
    for (let index = newest - 1; index >= 0; index--) {
        const bucket = buckets[index];
        if (timeMs >= bucket.startMs && timeMs < bucket.endMs) return index;
    }
    return -1;
}

/**
 * Window bucket that `[startMs, startMs + durationMs)` overlaps most, judged
 * against the local grid extended by one bucket on each side: an interval
 * whose best bucket is outside the window returns -1 (dropped), so a server
 * bucket that mostly covers the day before (or after) the window never piles
 * onto the oldest (or newest) window bucket. Ties go to the newer bucket.
 * Without grid edges (hand-built buckets) the neighbours are assumed to be as
 * long as the edge buckets.
 */
export function bucketIndexByOverlap(
    buckets: readonly DashboardBucket[] &
        Partial<Pick<DashboardBucketGrid, "beforeStartMs" | "afterEndMs">>,
    startMs: number,
    durationMs: number,
): number {
    if (!Number.isFinite(startMs) || buckets.length === 0) return -1;
    const first = buckets[0];
    const last = buckets[buckets.length - 1];
    const before: DashboardBucket = {
        startMs:
            buckets.beforeStartMs ??
            first.startMs - (first.endMs - first.startMs),
        endMs: first.startMs,
    };
    const after: DashboardBucket = {
        startMs: last.endMs,
        endMs: buckets.afterEndMs ?? last.endMs + (last.endMs - last.startMs),
    };
    const grid = [before, ...buckets, after];
    const endMs = startMs + durationMs;
    let best = -1;
    let bestOverlap = 0;
    grid.forEach((bucket, index) => {
        const overlap =
            Math.min(endMs, bucket.endMs) - Math.max(startMs, bucket.startMs);
        // `>=` breaks ties towards the newer bucket (e.g. UTC+12 days).
        if (overlap > 0 && overlap >= bestOverlap) {
            best = index;
            bestOverlap = overlap;
        }
    });
    // Grid index 0 and the last are outside the window.
    return best >= 1 && best <= buckets.length ? best - 1 : -1;
}

export function seriesHasMeasuredData(series: DashboardSeries): boolean {
    return (
        series.personal.some((value) => value !== null) ||
        series.public.some((value) => value !== null)
    );
}

export interface DashboardSeriesStats {
    readonly total: number;
    readonly peak: number;
    readonly measured: number;
}

export function seriesStats(
    values: readonly (number | null)[],
): DashboardSeriesStats {
    let total = 0;
    let peak = 0;
    let measured = 0;
    for (const value of values) {
        if (value === null) continue;
        total += value;
        peak = Math.max(peak, value);
        measured += 1;
    }
    return { total, peak, measured };
}

/**
 * True when a bucket the source could cover (from `coverageStartIndex`)
 * is unmeasured in either series: the chart summary's “no data for part of
 * this period” note. Buckets beyond the source's history horizon are gaps
 * on the chart but not missing data.
 */
export function seriesHasCoverableGaps(
    series: {
        readonly personal: readonly (number | null)[];
        readonly public: readonly (number | null)[];
    },
    coverageStartIndex = 0,
): boolean {
    const from = Math.max(0, coverageStartIndex);
    return (
        series.personal.slice(from).some((value) => value === null) ||
        series.public.slice(from).some((value) => value === null)
    );
}

export interface DashboardLineRun {
    readonly startIndex: number;
    readonly values: readonly number[];
}

/** Splits at gaps: lines never bridge missing buckets; a run of one is a dot. */
export function toLineRuns(
    values: readonly (number | null)[],
): DashboardLineRun[] {
    const runs: DashboardLineRun[] = [];
    let current: number[] = [];
    let startIndex = 0;
    values.forEach((value, index) => {
        if (value === null) {
            if (current.length > 0) runs.push({ startIndex, values: current });
            current = [];
            return;
        }
        if (current.length === 0) startIndex = index;
        current.push(value);
    });
    if (current.length > 0) runs.push({ startIndex, values: current });
    return runs;
}

// --- Y axis -----------------------------------------------------------------

const KB = 1_000;
const MB = 1_000_000;
const GB = 1_000_000_000;
const NICE_MANTISSAS = [1, 2, 2.5, 5] as const;

export interface DashboardYAxis {
    /** Plot top in source units (bytes for Data, peers for Connected). */
    readonly top: number;
    /** Zero, middle and top gridline values in source units. */
    readonly ticks: readonly [number, number, number];
    readonly labels: readonly [string, string, string];
}

function hasAtMostOneDecimal(value: number): boolean {
    const scaled = value * 10;
    return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

function formatAxisNumber(value: number, locale: string): string {
    try {
        return new Intl.NumberFormat(locale, {
            maximumFractionDigits: 1,
        }).format(value);
    } catch {
        return String(Math.round(value * 10) / 10);
    }
}

/**
 * Three gridlines: zero, middle and a round top at or above `maxValue`
 * (1, 2, 2.5 or 5 × 10ⁿ). Connected counts stay whole numbers on every line;
 * Data uses MB or GB with at most one decimal on every line. Live passes
 * `allowKilobytes` (10-second buckets carry kilobytes): its Data axis may
 * also use KB, from a 1 KB top.
 */
export function buildYAxis(
    maxValue: number,
    metric: DashboardMetric,
    locale: string,
    options?: { readonly allowKilobytes?: boolean },
): DashboardYAxis {
    const max = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 0;
    if (metric === "connected") {
        let top = 2;
        search: for (let exponent = 0; exponent < 16; exponent++) {
            for (const mantissa of NICE_MANTISSAS) {
                const candidate = mantissa * 10 ** exponent;
                if (
                    candidate >= max &&
                    Number.isInteger(candidate) &&
                    Number.isInteger(candidate / 2) &&
                    candidate >= 2
                ) {
                    top = candidate;
                    break search;
                }
            }
        }
        const middle = top / 2;
        return {
            top,
            ticks: [0, middle, top],
            labels: [
                formatAxisNumber(0, locale),
                formatAxisNumber(middle, locale),
                formatAxisNumber(top, locale),
            ],
        };
    }

    const allowKilobytes = options?.allowKilobytes === true;
    const unitFor = (bytes: number) =>
        bytes >= GB ? "GB" : bytes >= MB || !allowKilobytes ? "MB" : "KB";
    const divisorFor = (unit: "KB" | "MB" | "GB") =>
        unit === "GB" ? GB : unit === "MB" ? MB : KB;
    // Smallest top: 0.2 MB (0.1 MB would put 0.05 MB on the middle line), or
    // 1 KB for Live.
    let top = allowKilobytes ? KB : 2 * 10 ** 5;
    search: for (
        let exponent = allowKilobytes ? 3 : 5;
        exponent < 16;
        exponent++
    ) {
        for (const mantissa of NICE_MANTISSAS) {
            const candidate = Math.round(mantissa * 10 ** exponent);
            const display = candidate / divisorFor(unitFor(candidate));
            if (
                candidate >= max &&
                hasAtMostOneDecimal(display) &&
                hasAtMostOneDecimal(display / 2)
            ) {
                top = candidate;
                break search;
            }
        }
    }
    const unit = unitFor(top);
    const divisor = divisorFor(unit);
    const label = (bytes: number) =>
        bytes === 0
            ? formatAxisNumber(0, locale)
            : `${formatAxisNumber(bytes / divisor, locale)} ${unit}`;
    return {
        top,
        ticks: [0, top / 2, top],
        labels: [label(0), label(top / 2), label(top)],
    };
}

/**
 * Byte total split into a locale-formatted number (≤1 decimal, decimal
 * units like the gridlines) and its unit: B, KB, MB or GB.
 */
export function formatDashboardBytes(
    bytes: number,
    locale: string,
): { readonly value: string; readonly unit: "B" | "KB" | "MB" | "GB" } {
    const units = ["B", "KB", "MB", "GB"] as const;
    let value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    let unit = 0;
    // Bytes show whole numbers, larger units one decimal; test the tier with
    // the same rounding the display uses so nothing reads "1,000".
    const displayed = (amount: number, tier: number) =>
        tier === 0 ? Math.round(amount) : Math.round(amount * 10) / 10;
    while (unit < units.length - 1 && displayed(value, unit) >= 1000) {
        value /= 1000;
        unit += 1;
    }
    return {
        value: formatAxisNumber(displayed(value, unit), locale),
        unit: units[unit],
    };
}

// --- Day labels ---------------------------------------------------------------

/**
 * Local midnights to label, oldest first: today's midnight, then every
 * `labelEveryDays` days back while inside the plotted domain, keeping the
 * newest `maxLabels`.
 */
export function buildDayLabelTimes(
    window: DashboardWindow,
    buckets: readonly DashboardBucket[],
    nowMs: number,
    calendar: LocalCalendar,
): number[] {
    if (buckets.length === 0) return [];
    if (isDashboardLiveWindow(window)) {
        return buildLiveLabelTimes(buckets, calendar);
    }
    const spec = DASHBOARD_WINDOW_SPECS[window];
    const domainStart = buckets[0].startMs;
    const labels: number[] = [];
    let day = calendar.startOfDay(nowMs);
    while (day >= domainStart && labels.length < spec.maxLabels) {
        labels.unshift(day);
        for (let step = 0; step < spec.labelEveryDays; step++) {
            day = calendar.startOfDay(day - 1);
        }
    }
    return labels;
}

/**
 * Live label instants, oldest first: whole local minutes divisible by
 * `DASHBOARD_LIVE_LABEL_EVERY_MINUTES`, counting back from the newest one
 * inside the plotted domain (first to last bucket start), at most
 * `DASHBOARD_LIVE_MAX_LABELS`.
 */
export function buildLiveLabelTimes(
    buckets: readonly DashboardBucket[],
    calendar: LocalCalendar,
): number[] {
    if (buckets.length === 0) return [];
    const domainStart = buckets[0].startMs;
    const domainEnd = buckets[buckets.length - 1].startMs;
    const minuteMs = 60_000;
    let time = Math.floor(domainEnd / minuteMs) * minuteMs;
    while (
        time >= domainStart &&
        calendar.parts(time).minute % DASHBOARD_LIVE_LABEL_EVERY_MINUTES !== 0
    ) {
        time -= minuteMs;
    }
    const labels: number[] = [];
    while (time >= domainStart && labels.length < DASHBOARD_LIVE_MAX_LABELS) {
        labels.unshift(time);
        time -= DASHBOARD_LIVE_LABEL_EVERY_MINUTES * minuteMs;
    }
    return labels;
}

/** Live label: a clock time (hour and minute) in the device locale. */
export function formatLiveLabel(
    timeMs: number,
    options: { readonly locale: string; readonly timeZone?: string },
): string {
    try {
        return new Intl.DateTimeFormat(options.locale, {
            hour: "numeric",
            minute: "2-digit",
            timeZone: options.timeZone,
        }).format(new Date(timeMs));
    } catch {
        const parts = createLocalCalendar(options.timeZone).parts(timeMs);
        return `${parts.hour}:${String(parts.minute).padStart(2, "0")}`;
    }
}

/** A label carries the year only when it is the first after crossing Jan 1. */
export function dayLabelYearFlags(
    labelTimes: readonly number[],
    domainStartMs: number,
    calendar: LocalCalendar,
): boolean[] {
    let previousYear = calendar.parts(domainStartMs).year;
    return labelTimes.map((time) => {
        const year = calendar.parts(time).year;
        const crossed = year !== previousYear;
        previousYear = year;
        return crossed;
    });
}

const ENGLISH_MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
];

/** Day-only label in the device locale; never a time. */
export function formatDayLabel(
    timeMs: number,
    options: {
        readonly locale: string;
        readonly timeZone?: string;
        readonly withYear: boolean;
    },
): string {
    try {
        return new Intl.DateTimeFormat(options.locale, {
            month: "short",
            day: "numeric",
            year: options.withYear ? "numeric" : undefined,
            timeZone: options.timeZone,
        }).format(new Date(timeMs));
    } catch {
        const parts = createLocalCalendar(options.timeZone).parts(timeMs);
        const base = `${ENGLISH_MONTHS[parts.month - 1]} ${parts.day}`;
        return options.withYear ? `${base}, ${parts.year}` : base;
    }
}

export interface DashboardDayLabel {
    readonly timeMs: number;
    readonly text: string;
    readonly width: number;
}

export interface PlacedDashboardDayLabel extends DashboardDayLabel {
    readonly left: number;
}

/**
 * Places labels centred on their midnight, pulls edge labels inward so they
 * are never cut off, and drops the oldest label while two would be closer
 * than `minGap`.
 */
export function layoutDayLabels(input: {
    readonly labels: readonly DashboardDayLabel[];
    readonly domainStartMs: number;
    readonly domainEndMs: number;
    readonly plotWidth: number;
    readonly minGap?: number;
}): PlacedDashboardDayLabel[] {
    const minGap = input.minGap ?? DASHBOARD_LABEL_MIN_GAP;
    const span = input.domainEndMs - input.domainStartMs;
    const kept: PlacedDashboardDayLabel[] = [];
    const newestFirst = [...input.labels].sort((a, b) => b.timeMs - a.timeMs);
    for (const label of newestFirst) {
        if (label.width > input.plotWidth) continue;
        const ratio =
            span > 0 ? (label.timeMs - input.domainStartMs) / span : 1;
        const center = ratio * input.plotWidth;
        const left = Math.min(
            Math.max(center - label.width / 2, 0),
            input.plotWidth - label.width,
        );
        const right = kept[0];
        if (right && left + label.width + minGap > right.left) continue;
        kept.unshift({ ...label, left });
    }
    return kept;
}

/**
 * Full label plan. Re-plans after drops so a year moves to the first
 * remaining label after Jan 1 and is never lost with a dropped label.
 */
export function planDayLabels(input: {
    readonly window: DashboardWindow;
    readonly buckets: readonly DashboardBucket[];
    readonly nowMs: number;
    readonly calendar: LocalCalendar;
    readonly locale: string;
    readonly plotWidth: number;
    readonly measure: (text: string) => number;
    readonly minGap?: number;
}): PlacedDashboardDayLabel[] {
    if (input.buckets.length === 0 || input.plotWidth <= 0) return [];
    const domainStartMs = input.buckets[0].startMs;
    const domainEndMs = input.buckets[input.buckets.length - 1].startMs;
    if (isDashboardLiveWindow(input.window)) {
        // Clock times: no year, so one layout pass (same collision rules).
        return layoutDayLabels({
            labels: buildLiveLabelTimes(input.buckets, input.calendar).map(
                (timeMs) => {
                    const text = formatLiveLabel(timeMs, {
                        locale: input.locale,
                        timeZone: input.calendar.timeZone,
                    });
                    return { timeMs, text, width: input.measure(text) };
                },
            ),
            domainStartMs,
            domainEndMs,
            plotWidth: input.plotWidth,
            minGap: input.minGap,
        });
    }
    let times = buildDayLabelTimes(
        input.window,
        input.buckets,
        input.nowMs,
        input.calendar,
    );
    let placed: PlacedDashboardDayLabel[] = [];
    for (let pass = 0; pass < 5; pass++) {
        const flags = dayLabelYearFlags(times, domainStartMs, input.calendar);
        const labels = times.map((timeMs, index) => {
            const text = formatDayLabel(timeMs, {
                locale: input.locale,
                timeZone: input.calendar.timeZone,
                withYear: flags[index],
            });
            return { timeMs, text, width: input.measure(text) };
        });
        placed = layoutDayLabels({
            labels,
            domainStartMs,
            domainEndMs,
            plotWidth: input.plotWidth,
            minGap: input.minGap,
        });
        if (placed.length === labels.length) break;
        times = placed.map((label) => label.timeMs);
    }
    return placed;
}

/** Every label text the plan might use, for measuring before layout. */
export function dayLabelTextCandidates(input: {
    readonly window: DashboardWindow;
    readonly buckets: readonly DashboardBucket[];
    readonly nowMs: number;
    readonly calendar: LocalCalendar;
    readonly locale: string;
}): string[] {
    if (isDashboardLiveWindow(input.window)) {
        return buildLiveLabelTimes(input.buckets, input.calendar).map(
            (timeMs) =>
                formatLiveLabel(timeMs, {
                    locale: input.locale,
                    timeZone: input.calendar.timeZone,
                }),
        );
    }
    const times = buildDayLabelTimes(
        input.window,
        input.buckets,
        input.nowMs,
        input.calendar,
    );
    const texts = new Set<string>();
    for (const timeMs of times) {
        for (const withYear of [false, true]) {
            texts.add(
                formatDayLabel(timeMs, {
                    locale: input.locale,
                    timeZone: input.calendar.timeZone,
                    withYear,
                }),
            );
        }
    }
    return [...texts];
}

/** X position (0…plotWidth) of each bucket start in the plotted domain. */
export function bucketXPositions(
    buckets: readonly DashboardBucket[],
    plotWidth: number,
): number[] {
    if (buckets.length === 0) return [];
    const start = buckets[0].startMs;
    const span = buckets[buckets.length - 1].startMs - start;
    return buckets.map((bucket) =>
        span > 0 ? ((bucket.startMs - start) / span) * plotWidth : plotWidth,
    );
}

export const DASHBOARD_HOUR_MS = HOUR_MS;
