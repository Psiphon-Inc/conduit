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

/**
 * Quiet hours time policy (, ). See `src/inproxy/README.md`
 * “Quiet hours time policy” for the full rationale.
 *
 * - Storage and the native/tunnel-core contract are UTC `HH:MM` with minute
 *   precision (`InproxyReducedStartTime`/`EndTime`; tunnel-core compares the
 *   UTC minute of day). Nothing here rounds to 30 minutes.
 * - The UI shows and edits local wall-clock times. A stored UTC time is kept
 *   **fixed**; it is never re-stored when the device time zone or daylight
 *   saving changes. Every conversion therefore uses the offset in force at
 *   the *next occurrence* of that time, so the local times shown are exactly
 *   when the station will next switch, and they visibly move by an hour
 *   across a daylight-saving change.
 * - Overnight ranges (start after end) are valid; equal start/end is invalid.
 */

/** UTC or local `HH:MM`, 24-hour, minute precision. */
export const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const MINUTES_PER_DAY = 24 * 60;

/** Local schedule offered when Quiet hours is first turned on. */
export const DEFAULT_QUIET_HOURS_LOCAL = {
    start: "22:00",
    end: "07:00",
} as const;

/** `HH:MM` → minutes since midnight, or `null` when malformed. */
export function parseTimeOfDay(value: string): number | null {
    const match = TIME_OF_DAY_PATTERN.exec(value);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes since midnight (wrapped into one day) → zero-padded `HH:MM`. */
export function formatTimeOfDay(minutes: number): string {
    const wrapped =
        ((Math.round(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
        MINUTES_PER_DAY;
    const hours = Math.floor(wrapped / 60);
    const rest = wrapped % 60;
    return `${hours < 10 ? "0" : ""}${hours}:${rest < 10 ? "0" : ""}${rest}`;
}

/**
 * A time zone as the UI sees it: the offset (minutes to add to UTC) in force
 * at an instant. Injected so tests can model daylight-saving rules without
 * depending on the host's zone.
 */
export interface TimeZoneRule {
    offsetMinutes(at: Date): number;
}

/** The device's current zone (whatever `Date` reports right now). */
export const deviceTimeZone: TimeZoneRule = {
    offsetMinutes: (at) => -at.getTimezoneOffset(),
};

const MINUTE_MS = 60_000;
const DAY_MS = MINUTES_PER_DAY * MINUTE_MS;

/** Instant at which the zone's wall clock reads `wallMs` (wall time as a UTC epoch). */
function instantForWallClock(wallMs: number, zone: TimeZoneRule): Date {
    const instantFor = (offset: number) => wallMs - offset * MINUTE_MS;
    const offsetAt = (instant: number) => zone.offsetMinutes(new Date(instant));
    // Iterate I = W − off(W); I = W − off(I); … so the offset is read at the
    // candidate instant itself (robust for ±13/14 h zones, where W is far
    // from the instant it names), plus the offsets a day either side so both
    // sides of a nearby transition are candidates.
    const offsets = new Set<number>([
        offsetAt(wallMs - DAY_MS),
        offsetAt(wallMs + DAY_MS),
    ]);
    let offset = offsetAt(wallMs);
    for (let pass = 0; pass < 3; pass++) {
        offsets.add(offset);
        offset = offsetAt(instantFor(offset));
    }
    offsets.add(offset);
    // A candidate is valid when the zone's offset at that instant is the one
    // it was built from. Several valid (fall-back overlap): the first
    // occurrence. None (spring-forward gap): the pre-transition (smaller)
    // offset, i.e. the clock reading one hour later, as `Date` resolves it.
    const candidates = [...offsets];
    const valid = candidates
        .filter((candidate) => offsetAt(instantFor(candidate)) === candidate)
        .map(instantFor);
    return new Date(
        valid.length > 0
            ? Math.min(...valid)
            : instantFor(Math.min(...candidates)),
    );
}

/** The zone's wall-clock minutes since midnight at `at`. */
function wallMinutes(at: Date, zone: TimeZoneRule): number {
    const wall = new Date(at.getTime() + zone.offsetMinutes(at) * MINUTE_MS);
    return wall.getUTCHours() * 60 + wall.getUTCMinutes();
}

/**
 * The next instant strictly after `now` at which the zone's wall clock reads
 * `minutes`. Uses the local calendar, so a day across a daylight-saving
 * change is 23 or 25 hours long.
 */
export function nextLocalOccurrence(
    minutes: number,
    now: Date,
    zone: TimeZoneRule = deviceTimeZone,
): Date {
    const wallNow = new Date(
        now.getTime() + zone.offsetMinutes(now) * MINUTE_MS,
    );
    const midnight = Date.UTC(
        wallNow.getUTCFullYear(),
        wallNow.getUTCMonth(),
        wallNow.getUTCDate(),
    );
    for (let day = 0; day < 3; day++) {
        const candidate = instantForWallClock(
            midnight + day * DAY_MS + minutes * MINUTE_MS,
            zone,
        );
        if (candidate.getTime() > now.getTime()) return candidate;
    }
    return instantForWallClock(
        midnight + 3 * DAY_MS + minutes * MINUTE_MS,
        zone,
    );
}

/** The next instant strictly after `now` whose UTC time of day is `minutes`. */
export function nextUtcOccurrence(minutes: number, now: Date): Date {
    const today = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        Math.floor(minutes / 60),
        minutes % 60,
    );
    return new Date(today > now.getTime() ? today : today + DAY_MS);
}

/**
 * Local `HH:MM` picked by the user → UTC `HH:MM` to store, using the offset at
 * the next time the local clock shows it. `null` when malformed.
 */
export function localTimeToUtc(
    local: string,
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): string | null {
    const minutes = parseTimeOfDay(local);
    if (minutes === null) return null;
    const at = nextLocalOccurrence(minutes, now, zone);
    return formatTimeOfDay(at.getUTCHours() * 60 + at.getUTCMinutes());
}

/**
 * Stored UTC `HH:MM` → the local `HH:MM` at which the station will next reach
 * it. Truthful across daylight-saving and time-zone changes: the stored value
 * never moves, the local reading does. `null` when malformed.
 */
export function utcTimeToLocal(
    utc: string,
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): string | null {
    const minutes = parseTimeOfDay(utc);
    if (minutes === null) return null;
    return formatTimeOfDay(wallMinutes(nextUtcOccurrence(minutes, now), zone));
}

/**
 * Whether the station's UTC schedule is in its reduced window at `at`, using
 * tunnel-core's rule (`common.ProxyLimits.isReducedLocked`): start inclusive,
 * end exclusive, overnight when start > end. A JS clock calculation for
 * explanation and tests only — never evidence that native applied limits.
 */
export function isReducedWindowAt(
    startUtc: string,
    endUtc: string,
    at: Date,
): boolean {
    const start = parseTimeOfDay(startUtc);
    const end = parseTimeOfDay(endUtc);
    if (start === null || end === null || start === end) return false;
    const minute = at.getUTCHours() * 60 + at.getUTCMinutes();
    return start < end
        ? minute >= start && minute < end
        : minute >= start || minute < end;
}

/**
 * Whether the device's current time zone changes its UTC offset during the
 * year of `now` (daylight saving). Only then can a fixed UTC schedule shift
 * by an hour on the local clock, so the page explains it only then.
 */
export function timeZoneObservesDaylightSaving(
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): boolean {
    const year = now.getUTCFullYear();
    return (
        zone.offsetMinutes(new Date(Date.UTC(year, 0, 1))) !==
        zone.offsetMinutes(new Date(Date.UTC(year, 6, 1)))
    );
}
