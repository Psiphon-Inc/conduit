import { MBToBytes, bytesToMB } from "@/src/common/utils";
import {
    INPROXY_MAX_CLIENTS_MAX,
    INPROXY_MAX_MBPS_PER_PEER_MAX,
} from "@/src/constants";
import {
    type TimeZoneRule,
    deviceTimeZone,
    localTimeToUtc,
    utcTimeToLocal,
} from "@/src/inproxy/reducedUsageTime";
import type {
    RuntimeSettingsSnapshot,
    RuntimeSettingsValues,
} from "@/src/inproxy/runtimeSettings";

/** Where the page was opened from; decides the back row label and fallback. */
export type QuietHoursOrigin = "home" | "settings";

/**
 * Local schedule set when Quiet hours is turned on: daytime, 09:00–17:00.
 * Overnight is when bandwidth and power are most
 * available, so the default reduces sharing during the working day instead.
 * Stored as UTC like any picked time (`quietHoursOnPatch`).
 */
export const QUIET_HOURS_DEFAULT_LOCAL = {
    start: "09:00",
    end: "17:00",
} as const;

/** Lowest reduced speed offered (decimal MB/s). */
export const QUIET_HOURS_SPEED_MIN_MBPS = 1;

/** Below this speed (MB/s) the reduced speed moves in half steps. */
export const QUIET_HOURS_SPEED_HALF_STEPS_BELOW_MBPS = 5;

/**
 * Reduced speeds offered (decimal MB/s): 1, 1.5 … 4.5, 5, then whole MB/s up
 * to the normal speed's own maximum (40). Every step is a whole number of
 * bytes/s, as the station's limits are.
 */
export const QUIET_HOURS_SPEED_STEPS_MBPS: readonly number[] = (() => {
    const steps: number[] = [];
    for (
        let mbps = QUIET_HOURS_SPEED_MIN_MBPS;
        mbps < QUIET_HOURS_SPEED_HALF_STEPS_BELOW_MBPS;
        mbps += 0.5
    )
        steps.push(mbps);
    for (
        let mbps = QUIET_HOURS_SPEED_HALF_STEPS_BELOW_MBPS;
        mbps <= INPROXY_MAX_MBPS_PER_PEER_MAX;
        mbps++
    )
        steps.push(mbps);
    return steps;
})();

/**
 * The Quiet hours sliders' full tracks: Public peers 1 … 25 and speed
 * 1 … 40 MB/s, the same maximums as the normal limits. Only values up to the
 * normal limit can be chosen (`quietHoursPeersRange`, `quietHoursSpeedRange`);
 * the track marks the normal value.
 */
export const QUIET_HOURS_PEERS_TRACK = {
    min: 1,
    max: INPROXY_MAX_CLIENTS_MAX,
} as const;
export const QUIET_HOURS_SPEED_TRACK = {
    min: QUIET_HOURS_SPEED_MIN_MBPS,
    max: INPROXY_MAX_MBPS_PER_PEER_MAX,
} as const;

/** All five reduced fields cleared together: Quiet hours off. */
export const QUIET_HOURS_OFF: QuietHoursDraft = {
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

/**
 * Selectable reduced Public peers: 1 … the normal Public cap. Tunnel core
 * rejects a reduced cap above the normal one, so the slider stops there.
 */
export function quietHoursPeersRange(values: RuntimeSettingsValues) {
    return {
        min: QUIET_HOURS_PEERS_TRACK.min,
        max: Math.max(
            QUIET_HOURS_PEERS_TRACK.min,
            Math.min(QUIET_HOURS_PEERS_TRACK.max, values.maxClients),
        ),
    };
}

/** The lower of the normal up/down rates (bytes/s): the reduced ceiling. */
function normalSpeedCeiling(values: RuntimeSettingsValues): number {
    return Math.min(
        values.limitUpstreamBytesPerSecond,
        values.limitDownstreamBytesPerSecond,
    );
}

/** The normal speed the reduced one may not exceed (MB/s): the slider's marker. */
export function quietHoursNormalSpeedMbps(
    values: RuntimeSettingsValues,
): number {
    return bytesToMB(normalSpeedCeiling(values));
}

/** The highest of `steps` at or below `mbps`, or the first step. */
function speedStepAtOrBelow(
    mbps: number,
    steps: readonly number[] = QUIET_HOURS_SPEED_STEPS_MBPS,
): number {
    let step = steps[0];
    for (const candidate of steps) if (candidate <= mbps) step = candidate;
    return step;
}

/**
 * The reduced speeds this station offers (MB/s): `QUIET_HOURS_SPEED_STEPS_MBPS`
 * plus the exact normal speed when it falls between steps (e.g. a stored
 * 2.3 MB/s) or below them (a legacy rate under 1 MB/s), so the marker, the
 * ceiling and a reduced speed equal to normal are always a step: the slider,
 * its accessibility value and actions, and what is saved agree.
 */
export function quietHoursSpeedSteps(
    values: RuntimeSettingsValues,
): readonly number[] {
    const normal = quietHoursNormalSpeedMbps(values);
    if (
        normal > QUIET_HOURS_SPEED_TRACK.max ||
        QUIET_HOURS_SPEED_STEPS_MBPS.includes(normal)
    )
        return QUIET_HOURS_SPEED_STEPS_MBPS;
    return [...QUIET_HOURS_SPEED_STEPS_MBPS, normal].sort((a, b) => a - b);
}

/**
 * Selectable reduced speed (MB/s, `quietHoursSpeedSteps`): the first step …
 * the lower of the normal up/down rates (one slider sets both reduced
 * directions; each must stay at or below its normal rate), or 40 MB/s when
 * normal is above the track. A legacy normal rate below 1 MB/s yields
 * `normal … normal`, and the page disables the slider
 * (`quietHoursSpeedAdjustable`).
 */
export function quietHoursSpeedRange(values: RuntimeSettingsValues) {
    const steps = quietHoursSpeedSteps(values);
    return {
        min: steps[0],
        max: speedStepAtOrBelow(quietHoursNormalSpeedMbps(values), steps),
    };
}

const clamp = (value: number, range: { min: number; max: number }) =>
    Math.max(range.min, Math.min(range.max, Math.round(value)));

/** Whether the reduced speed has more than one valid step. */
export function quietHoursSpeedAdjustable(values: RuntimeSettingsValues) {
    const range = quietHoursSpeedRange(values);
    return range.max > range.min;
}

/**
 * Reduced speed patch: one MB/s value for both directions, snapped to the
 * nearest offered step within the range (`quietHoursSpeedSteps`), and never
 * above the normal rate, so the patch is always schema-valid. Choosing the
 * normal speed saves exactly the normal rate.
 */
export function quietHoursSpeedPatch(
    values: RuntimeSettingsValues,
    mbps: number,
): Partial<RuntimeSettingsValues> {
    const range = quietHoursSpeedRange(values);
    // The nearest offered step within the range (the lower one on a tie).
    let step = range.min;
    for (const candidate of quietHoursSpeedSteps(values))
        if (
            candidate <= range.max &&
            Math.abs(candidate - mbps) < Math.abs(step - mbps)
        )
            step = candidate;
    const bytes = Math.min(
        Math.round(MBToBytes(step)),
        normalSpeedCeiling(values),
    );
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
 * Turning Quiet hours on: the default daytime local schedule
 * (`QUIET_HOURS_DEFAULT_LOCAL`, 09:00–17:00) stored as UTC, about half the
 * normal Public peers and speed (the speed step at or below half). All five
 * reduced fields are set together.
 */
export function quietHoursOnPatch(
    values: RuntimeSettingsValues,
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): Partial<RuntimeSettingsValues> {
    return {
        reducedStartTime:
            localTimeToUtc(QUIET_HOURS_DEFAULT_LOCAL.start, now, zone) ??
            undefined,
        reducedEndTime:
            localTimeToUtc(QUIET_HOURS_DEFAULT_LOCAL.end, now, zone) ??
            undefined,
        ...quietHoursPeersPatch(values, Math.ceil(values.maxClients / 2)),
        ...quietHoursSpeedPatch(
            values,
            speedStepAtOrBelow(
                quietHoursSpeedRange(values).max / 2,
                quietHoursSpeedSteps(values),
            ),
        ),
    };
}

export type QuietHoursTimeField = "start" | "end";

const FIELD_KEY = {
    start: "reducedStartTime",
    end: "reducedEndTime",
} as const;

/**
 * A picked local time for one end of the schedule → its UTC patch, or `null`
 * for an unparsable time. The pick is staged even when it makes both ends
 * equal; `quietHoursTimesEqual` then shows the inline error and keeps Done
 * unavailable.
 */
export function quietHoursTimePatch(
    field: QuietHoursTimeField,
    local: string,
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): QuietHoursDraft | null {
    const utc = localTimeToUtc(local, now, zone);
    if (utc === null) return null;
    return { [FIELD_KEY[field]]: utc };
}

/**
 * Whether an on schedule has equal From and To, either as stored (UTC: the
 * station cannot represent it) or as shown (local: e.g. a fall-back overlap
 * where different UTC values read the same).
 */
export function quietHoursTimesEqual(
    values: RuntimeSettingsValues,
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): boolean {
    const { reducedStartTime: start, reducedEndTime: end } = values;
    if (start === undefined || end === undefined) return false;
    if (start === end) return true;
    const startLocal = utcTimeToLocal(start, now, zone);
    return startLocal !== null && startLocal === utcTimeToLocal(end, now, zone);
}

/** The five reduced fields: what the Quiet hours page stages and applies. */
export const QUIET_HOURS_FIELDS = [
    "reducedStartTime",
    "reducedEndTime",
    "reducedMaxClients",
    "reducedLimitUpstreamBytesPerSecond",
    "reducedLimitDownstreamBytesPerSecond",
] as const;

/**
 * The page's staged Quiet hours: all five reduced fields, applied together
 * by Done as one owner patch (stage edits, apply
 * on Done, then the restart prompt).
 */
export type QuietHoursDraft = Pick<
    RuntimeSettingsValues,
    (typeof QUIET_HOURS_FIELDS)[number]
>;

/** The Quiet hours part of a settings value (all five keys, maybe undefined). */
export function quietHoursDraftOf(
    values: RuntimeSettingsValues,
): QuietHoursDraft {
    return {
        reducedStartTime: values.reducedStartTime,
        reducedEndTime: values.reducedEndTime,
        reducedMaxClients: values.reducedMaxClients,
        reducedLimitUpstreamBytesPerSecond:
            values.reducedLimitUpstreamBytesPerSecond,
        reducedLimitDownstreamBytesPerSecond:
            values.reducedLimitDownstreamBytesPerSecond,
    };
}

export function sameQuietHoursDraft(
    a: QuietHoursDraft,
    b: QuietHoursDraft,
): boolean {
    return QUIET_HOURS_FIELDS.every((key) => a[key] === b[key]);
}

/**
 * Keeps a staged draft valid when the applied normal limits change under it
 * (e.g. Public peers or a speed lowered on Home/Settings while this page has
 * a draft): reduced Public peers to 1 … `maxClients`, each reduced rate to at
 * most its normal rate (and at least 1 byte/s). Fields left unset (Quiet
 * hours off) stay unset; the schedule is never touched (equal times keep
 * their own inline reason). Returns the same object when nothing changes.
 */
export function clampQuietHoursDraft(
    draft: QuietHoursDraft,
    values: RuntimeSettingsValues,
): QuietHoursDraft {
    const cap = (value: number | undefined, max: number) =>
        value === undefined
            ? undefined
            : Math.max(1, Math.min(Math.round(value), Math.max(1, max)));
    const next: QuietHoursDraft = {
        ...draft,
        reducedMaxClients: cap(draft.reducedMaxClients, values.maxClients),
        reducedLimitUpstreamBytesPerSecond: cap(
            draft.reducedLimitUpstreamBytesPerSecond,
            values.limitUpstreamBytesPerSecond,
        ),
        reducedLimitDownstreamBytesPerSecond: cap(
            draft.reducedLimitDownstreamBytesPerSecond,
            values.limitDownstreamBytesPerSecond,
        ),
    };
    return sameQuietHoursDraft(next, draft) ? draft : next;
}

/**
 * Whether Done may apply `draft` on top of `values` (the applied normal
 * limits): all five fields or none, unequal times (`quietHoursTimesEqual`),
 * reduced Public peers and both reduced rates positive integers within the
 * normal limits. Mirrors the reduced-usage rules of `InproxyParametersSchema`,
 * which stays the owner's final check (a rejected release shows the
 * invalid-draft notice).
 */
export function isQuietHoursDraftValid(
    draft: QuietHoursDraft,
    values: RuntimeSettingsValues,
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): boolean {
    const set = QUIET_HOURS_FIELDS.filter((key) => draft[key] !== undefined);
    if (set.length === 0) return true;
    if (set.length !== QUIET_HOURS_FIELDS.length) return false;
    const within = (value: number | undefined, max: number) =>
        value !== undefined &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= max;
    return (
        !quietHoursTimesEqual({ ...values, ...draft }, now, zone) &&
        within(draft.reducedMaxClients, values.maxClients) &&
        within(
            draft.reducedLimitUpstreamBytesPerSecond,
            values.limitUpstreamBytesPerSecond,
        ) &&
        within(
            draft.reducedLimitDownstreamBytesPerSecond,
            values.limitDownstreamBytesPerSecond,
        )
    );
}

/**
 * Turning the switch on in a draft: back to the applied schedule when one is
 * applied (so off → on is no change), else the defaults (`quietHoursOnPatch`).
 */
export function quietHoursSwitchOnDraft(
    applied: RuntimeSettingsValues,
    now: Date = new Date(),
    zone: TimeZoneRule = deviceTimeZone,
): QuietHoursDraft {
    return isQuietHoursOn(applied)
        ? quietHoursDraftOf(applied)
        : { ...QUIET_HOURS_OFF, ...quietHoursOnPatch(applied, now, zone) };
}

/** Leaving the page discards a preview that was never applied (or is invalid). */
export function shouldDiscardOnLeave(state: RuntimeSettingsSnapshot): boolean {
    return state.phase === "editing" || state.error === "invalid";
}
