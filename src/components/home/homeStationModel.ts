import { bytesToMB } from "@/src/common/utils";
import type { ThisDeviceNotice } from "@/src/components/home/StationSettings";
import { INPROXY_MAX_CLIENTS_TOTAL_MAX } from "@/src/constants";
import type { ConduitView } from "@/src/hosted/contracts";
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

/**
 * This Device is waiting for people: the one rule behind the card's
 * “Waiting for people to connect…” line and the main orb's radar ripple.
 * The station is running, its live counts are in, nobody is connected and
 * it is announcing itself to the broker (announcing is long-polling, so
 * announcing workers with no connections is exactly the waiting state).
 * Never while the card reports a settings problem (apply failed, load
 * failed, invalid limits); the next-start hint is no problem.
 */
export function isThisDeviceWaitingForPeers({
    running,
    statsReady,
    publicConnected,
    personalConnected,
    announcing,
    notice,
}: {
    readonly running: boolean;
    readonly statsReady: boolean;
    readonly publicConnected: number | undefined;
    readonly personalConnected: number | undefined;
    readonly announcing: number | undefined;
    readonly notice: ThisDeviceNotice;
}): boolean {
    return (
        running &&
        statsReady &&
        wholeCount(publicConnected) + wholeCount(personalConnected) === 0 &&
        wholeCount(announcing) > 0 &&
        (notice === null || notice === "next-start")
    );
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
 * Global Personal Pairing card (Home feed):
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

/**
 * Summed personal capacity of the account's Cloud stations: the fixed
 * per-station `CLOUD_PERSONAL_PEER_CAP` (HCB `HCB_INPROXY_PERSONAL_MAX_CLIENTS`,
 * default 99; not reported to the app) once per distinct `active`
 * personal-scope conduit `proxy_id` in the hosted conduits snapshot — the
 * same set HCB sums into a hosted target's `personal` stats segment. An
 * active snapshot whose conduits carry no `traffic_scope` (older HCB) still
 * counts as one station, as before.
 */
export function resolveCloudPersonalCapacity(
    conduits: readonly Pick<
        ConduitView,
        "proxy_id" | "status" | "traffic_scope"
    >[],
): number {
    const personal = new Set(
        conduits.flatMap((conduit) =>
            conduit.status === "active" && conduit.traffic_scope === "personal"
                ? [conduit.proxy_id]
                : [],
        ),
    );
    return CLOUD_PERSONAL_PEER_CAP * Math.max(1, personal.size);
}

/**
 * Home's global Personal Pairing card inputs → `resolveGlobalPersonalPairing`
 * (moved out of the Home screen). This Device: the live native personal
 * count while running (0 stopped) against the configured Personal cap
 * (unknown without a runtime cap, e.g. web). Cloud: HCB stats
 * `personal_active_users` of the account's hosted stats target, which HCB
 * already **aggregates over every active hosted conduit on the account**
 * (`/v1/stats/recent|live` for a `hosted` target; `proxy_id` only
 * authorises), so it is used once — summing per-ID responses would count
 * the account total once per ID — against `resolveCloudPersonalCapacity`.
 * `null` Cloud stats are unknown (left out of both sums).
 */
export function resolveHomePersonalPairing({
    pending,
    thisDevice,
    cloud,
}: {
    readonly pending: boolean;
    readonly thisDevice: {
        readonly running: boolean;
        readonly personalConnected: number | null | undefined;
        readonly personalCap: number | null;
    } | null;
    readonly cloud: {
        readonly personalActiveUsers: number | null;
        readonly conduits: readonly Pick<
            ConduitView,
            "proxy_id" | "status" | "traffic_scope"
        >[];
    } | null;
}): PeerPool | null {
    const sources: PersonalPairingSource[] = [];
    if (thisDevice) {
        sources.push({
            // Without a configured cap the source is unknown.
            connected:
                thisDevice.personalCap == null
                    ? null
                    : thisDevice.running
                      ? thisDevice.personalConnected
                      : 0,
            cap: thisDevice.personalCap ?? 0,
        });
    }
    if (cloud) {
        sources.push({
            connected: cloud.personalActiveUsers,
            cap: resolveCloudPersonalCapacity(cloud.conduits),
        });
    }
    return resolveGlobalPersonalPairing({ pending, sources });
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
 * the stored (fixed UTC) start/end next occur (Quiet hours time policy,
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
