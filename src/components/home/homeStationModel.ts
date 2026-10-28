import { bytesToMB } from "@/src/common/utils";
import { INPROXY_MAX_CLIENTS_TOTAL_MAX } from "@/src/constants";
import { utcTimeToLocal } from "@/src/inproxy/reducedUsageTime";
import type { RuntimeSettingsValues } from "@/src/inproxy/runtimeSettings";

/** Conduit Cloud limits are fixed by the hosted service; Home never offers controls. */
export const CLOUD_PUBLIC_PEER_CAP = 99;
export const CLOUD_PERSONAL_PEER_CAP = 99;

/** One live pool count against its configured limit; counts never exceed what was reported. */
export interface PeerPool {
    readonly connected: number;
    readonly cap: number;
}

/** Tile/header values for a station; `connected` is a live report, `cap` is configuration. */
export interface StationCapacity {
    readonly public: PeerPool;
    readonly personal: PeerPool;
    readonly total: PeerPool;
}

function wholeCount(value: number | undefined): number {
    return Number.isFinite(value) ? Math.max(0, Math.round(value ?? 0)) : 0;
}

/**
 * This Device capacity uses the configured JS baseline (not a native numeric
 * acknowledgement) and the live segment reports. A stopped station reports 0.
 */
export function resolveThisDeviceCapacity({
    running,
    publicConnected,
    personalConnected,
    configured,
}: {
    readonly running: boolean;
    readonly publicConnected: number | undefined;
    readonly personalConnected: number | undefined;
    readonly configured: Pick<
        RuntimeSettingsValues,
        "maxClients" | "maxPersonalClients"
    >;
}): StationCapacity {
    const publicCount = running ? wholeCount(publicConnected) : 0;
    const personalCount = running ? wholeCount(personalConnected) : 0;
    return {
        public: { connected: publicCount, cap: configured.maxClients },
        personal: {
            connected: personalCount,
            cap: configured.maxPersonalClients,
        },
        total: {
            connected: publicCount + personalCount,
            cap: configured.maxClients + configured.maxPersonalClients,
        },
    };
}

/** Cloud: fixed 99 Public / 99 Personal (198 total), with reported hosted counts. */
export function resolveCloudCapacity({
    publicConnected,
    personalConnected,
}: {
    readonly publicConnected: number | undefined;
    readonly personalConnected: number | undefined;
}): StationCapacity {
    const publicCount = wholeCount(publicConnected);
    const personalCount = wholeCount(personalConnected);
    return {
        public: { connected: publicCount, cap: CLOUD_PUBLIC_PEER_CAP },
        personal: { connected: personalCount, cap: CLOUD_PERSONAL_PEER_CAP },
        total: {
            connected: publicCount + personalCount,
            cap: CLOUD_PUBLIC_PEER_CAP + CLOUD_PERSONAL_PEER_CAP,
        },
    };
}

/**
 * One station's contribution to the global Personal Pairing card: its live
 * personal (paired, not public) connections, or `null` when that station's
 * count is not known, and its configured personal capacity.
 */
export interface PersonalPairingSource {
    readonly connected: number | null | undefined;
    readonly cap: number;
}

/**
 * Global Personal Pairing card (Home feed, decision):
 * personal connections summed across this device and the account's Cloud
 * stations against their summed personal capacity. Never fabricated: while a
 * source is still loading the card waits (`null`), and a source whose count
 * is unknown is left out of both sums rather than counted as 0. Hidden
 * (`null`) when nobody is connected.
 */
export function resolveGlobalPersonalPairing({
    sources,
    pending = false,
}: {
    readonly sources: readonly PersonalPairingSource[];
    readonly pending?: boolean;
}): PeerPool | null {
    if (pending) return null;
    let connected = 0;
    let cap = 0;
    for (const source of sources) {
        if (source.connected == null || !Number.isFinite(source.connected))
            continue;
        connected += wholeCount(source.connected);
        cap += Math.max(0, source.cap);
    }
    return connected > 0 ? { connected, cap } : null;
}

/** Bar fill in [0, 1]; a zero cap renders empty rather than dividing by zero. */
export function capacityFraction(pool: PeerPool): number {
    if (pool.cap <= 0) return 0;
    return Math.max(0, Math.min(1, pool.connected / pool.cap));
}

/** Decimal MB/s for display, rounded to one decimal place. */
export function formatMegabytesPerSecond(bytesPerSecond: number): string {
    const value = bytesToMB(bytesPerSecond);
    return Number.isInteger(value)
        ? String(value)
        : (Math.round(value * 10) / 10).toString();
}

/**
 * Real helper formula per direction:
 * `(public cap + personal cap) × per-peer MB/s`, using decimal megabytes.
 */
export function resolveFullUseBandwidth(
    values: Pick<
        RuntimeSettingsValues,
        | "maxClients"
        | "maxPersonalClients"
        | "limitUpstreamBytesPerSecond"
        | "limitDownstreamBytesPerSecond"
    >,
): { readonly upstream: string; readonly downstream: string } {
    const peers = values.maxClients + values.maxPersonalClients;
    return {
        upstream: formatMegabytesPerSecond(
            peers * values.limitUpstreamBytesPerSecond,
        ),
        downstream: formatMegabytesPerSecond(
            peers * values.limitDownstreamBytesPerSecond,
        ),
    };
}

/**
 * Keep the dragged pool within the combined cap (30) and its own range. The
 * other pool is never changed implicitly.
 */
export function clampPeerLimit(
    value: number,
    otherPool: number,
    range: { readonly min: number; readonly max: number },
): number {
    const ceiling = Math.min(
        range.max,
        INPROXY_MAX_CLIENTS_TOTAL_MAX - otherPool,
    );
    return Math.max(range.min, Math.min(Math.round(value), ceiling));
}

/**
 * Quiet hours summary: `null` means Off; otherwise the local `HH:MM` at which
 * the stored (fixed UTC) start/end next occur (time policy,
 * `reducedUsageTime.ts`). Formatting for the device locale/12-24h clock
 * happens at render (`formatQuietHoursTime`).
 */
export function resolveQuietHoursSummary(
    values: Pick<RuntimeSettingsValues, "reducedStartTime" | "reducedEndTime">,
    toLocal: (utc: string) => string | null = (utc) => utcTimeToLocal(utc),
): { readonly start: string; readonly end: string } | null {
    if (!values.reducedStartTime || !values.reducedEndTime) return null;
    const start = toLocal(values.reducedStartTime);
    const end = toLocal(values.reducedEndTime);
    if (start === null || end === null) return null;
    return { start, end };
}

/**
 * Applies a normal-limit patch and lowers any Quiet hours limit that would
 * exceed its new normal value (reduced Public peers ≤ Public peers, reduced
 * rates ≤ their normal rates), so a Station settings release never becomes
 * invalid just because Quiet hours is on. Off schedules are untouched.
 */
export function clampReducedToNormal(
    current: RuntimeSettingsValues,
    patch: Partial<RuntimeSettingsValues>,
): Partial<RuntimeSettingsValues> {
    const next = { ...current, ...patch };
    const clamped: {
        -readonly [K in keyof RuntimeSettingsValues]?: RuntimeSettingsValues[K];
    } = { ...patch };
    if (
        next.reducedMaxClients !== undefined &&
        next.reducedMaxClients > next.maxClients
    )
        clamped.reducedMaxClients = next.maxClients;
    if (
        next.reducedLimitUpstreamBytesPerSecond !== undefined &&
        next.reducedLimitUpstreamBytesPerSecond >
            next.limitUpstreamBytesPerSecond
    )
        clamped.reducedLimitUpstreamBytesPerSecond =
            next.limitUpstreamBytesPerSecond;
    if (
        next.reducedLimitDownstreamBytesPerSecond !== undefined &&
        next.reducedLimitDownstreamBytesPerSecond >
            next.limitDownstreamBytesPerSecond
    )
        clamped.reducedLimitDownstreamBytesPerSecond =
            next.limitDownstreamBytesPerSecond;
    return clamped;
}

/** Same JS configuration (identity excluded) — used for the next-start hint. */
export function sameRuntimeConfiguration(
    a: RuntimeSettingsValues,
    b: RuntimeSettingsValues,
): boolean {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<
        keyof RuntimeSettingsValues
    >;
    for (const key of keys) if (a[key] !== b[key]) return false;
    return true;
}
