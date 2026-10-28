import { MBToBytes, bytesToMB } from "@/src/common/utils";
import {
    DEFAULT_QUIET_HOURS_LOCAL,
    localTimeToUtc,
    utcTimeToLocal,
} from "@/src/inproxy/reducedUsageTime";
import type {
    RuntimeSettingsSnapshot,
    RuntimeSettingsValues,
} from "@/src/inproxy/runtimeSettings";

/** Where the page was opened from; decides the back row label and fallback. */
export type QuietHoursOrigin = "home" | "settings";

/** Lowest reduced speed offered (decimal MB/s, integer steps). */
export const QUIET_HOURS_SPEED_MIN_MBPS = 1;

/** All five reduced fields cleared together: Quiet hours off. */
export const QUIET_HOURS_OFF: Partial<RuntimeSettingsValues> = {
    reducedStartTime: undefined,
    reducedEndTime: undefined,
    reducedMaxClients: undefined,
    reducedLimitUpstreamBytesPerSecond: undefined,
    reducedLimitDownstreamBytesPerSecond: undefined,
};

export function isQuietHoursOn(values: RuntimeSettingsValues): boolean {
    return (
        values.reducedStartTime !== undefined &&
        values.reducedEndTime !== undefined
    );
}

/** Reduced Public peers range: 1 … the normal Public cap. */
export function quietHoursPeersRange(values: RuntimeSettingsValues) {
    return { min: 1, max: Math.max(1, values.maxClients) };
}

/**
 * Reduced speed range in whole MB/s: 1 … the lower of the normal up/down
 * rates (one slider sets both reduced directions; each must stay at or below
 * its normal rate).
 */
export function quietHoursSpeedRange(values: RuntimeSettingsValues) {
    const normal = Math.min(
        values.limitUpstreamBytesPerSecond,
        values.limitDownstreamBytesPerSecond,
    );
    return {
        min: QUIET_HOURS_SPEED_MIN_MBPS,
        max: Math.max(
            QUIET_HOURS_SPEED_MIN_MBPS,
            Math.floor(bytesToMB(normal)),
        ),
    };
}

const clamp = (value: number, range: { min: number; max: number }) =>
    Math.max(range.min, Math.min(range.max, Math.round(value)));

/** Reduced speed patch: one MB/s value for both directions, clamped. */
export function quietHoursSpeedPatch(
    values: RuntimeSettingsValues,
    mbps: number,
): Partial<RuntimeSettingsValues> {
    const bytes = MBToBytes(clamp(mbps, quietHoursSpeedRange(values)));
    return {
        reducedLimitUpstreamBytesPerSecond: bytes,
        reducedLimitDownstreamBytesPerSecond: bytes,
    };
}

export function quietHoursPeersPatch(
    values: RuntimeSettingsValues,
    peers: number,
): Partial<RuntimeSettingsValues> {
    return { reducedMaxClients: clamp(peers, quietHoursPeersRange(values)) };
}

/**
 * Turning Quiet hours on: the default local schedule (22:00–07:00) stored as
 * UTC, about half the normal Public peers and speed (Figma's values are
 * samples). All five reduced fields are set together.
 */
export function quietHoursOnPatch(
    values: RuntimeSettingsValues,
    now: Date = new Date(),
): Partial<RuntimeSettingsValues> {
    return {
        reducedStartTime:
            localTimeToUtc(DEFAULT_QUIET_HOURS_LOCAL.start, now) ?? undefined,
        reducedEndTime:
            localTimeToUtc(DEFAULT_QUIET_HOURS_LOCAL.end, now) ?? undefined,
        ...quietHoursPeersPatch(values, Math.ceil(values.maxClients / 2)),
        ...quietHoursSpeedPatch(
            values,
            Math.floor(quietHoursSpeedRange(values).max / 2),
        ),
    };
}

export type QuietHoursTimeField = "start" | "end";

const FIELD_KEY = {
    start: "reducedStartTime",
    end: "reducedEndTime",
} as const;

/**
 * A picked local time for one end of the schedule → the release patch, or
 * `"equal"` when it would equal the other end (locally or once stored as
 * UTC), which the station cannot represent.
 */
export function quietHoursTimePatch(
    values: RuntimeSettingsValues,
    field: QuietHoursTimeField,
    local: string,
    now: Date = new Date(),
): Partial<RuntimeSettingsValues> | "equal" | null {
    const utc = localTimeToUtc(local, now);
    if (utc === null) return null;
    const otherUtc = values[FIELD_KEY[field === "start" ? "end" : "start"]];
    const otherLocal = otherUtc ? utcTimeToLocal(otherUtc, now) : null;
    if (utc === otherUtc || local === otherLocal) return "equal";
    return { [FIELD_KEY[field]]: utc };
}

/** Leaving the page discards a preview that was never applied (or is invalid). */
export function shouldDiscardOnLeave(state: RuntimeSettingsSnapshot): boolean {
    return state.phase === "editing" || state.error === "invalid";
}
