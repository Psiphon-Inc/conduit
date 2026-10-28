/**
 * Home orb semantics (, decision; tentative — the user may
 * refine it). This is the only place that decides what each Home orb stands
 * for, when it is bright, which peers it shows and which station card a tap
 * focuses. `HomeOrbs` only paints what this returns.
 *
 * - Centre orb: This Device (bright while This Device is live). Platforms with
 *   no local station (web, iOS) show the owned Cloud station here instead, or
 *   a dim decorative orb when there is none.
 * - Left small orb: the Cloud station, present only when the user owns an
 *   accessible Cloud station (and This Device holds the centre).
 * - Right small orb: the personal sharing pool. Personal peers are drawn at the
 *   pool AND at the station orb carrying the connection; public peers only at
 *   their station orb. Tapping it focuses the station card with the most
 *   personal peers at tap time (This Device vs Cloud; a tie → This Device;
 *   decision, `resolvePoolFocusCard`).
 *
 * Counts are real live counts; marks are capped per orb, never fabricated.
 */

export type HomeOrbSlot = "centre" | "left" | "pool";
export type HomeOrbRole = "this-device" | "cloud" | "personal-pool";
export type HomeStationCardId = "this-device" | "cloud";

/** Live state and connected peers of one station. */
export interface HomeOrbStationInput {
    readonly live: boolean;
    readonly publicConnected: number;
    readonly personalConnected: number;
}

export interface HomeOrbInput {
    /** `null` where this platform has no local station (web, iOS). */
    readonly thisDevice: HomeOrbStationInput | null;
    /** `null` unless the user owns an accessible Cloud station. */
    readonly cloud: HomeOrbStationInput | null;
}

/** Peer marks drawn around one orb (already capped). */
export interface HomeOrbPeerMarks {
    readonly public: number;
    readonly personal: number;
}

/** A tap shows this card: expand it, collapse the others, scroll to it. */
export interface HomeOrbFocusTarget {
    readonly card: HomeStationCardId;
    /** Emphasise the card's PERSONAL tile (personal pool orb). */
    readonly emphasis: "personal" | null;
}

export interface HomeOrb {
    readonly slot: HomeOrbSlot;
    /** `null` = decorative (no station to show; not a button). */
    readonly role: HomeOrbRole | null;
    readonly live: boolean;
    /** Uncapped connected count announced to screen readers. */
    readonly connected: number;
    readonly marks: HomeOrbPeerMarks;
    readonly focus: HomeOrbFocusTarget | null;
}

/** Most marks drawn per orb slot (sized to the orb's circumference). */
export const HOME_ORB_MARK_CAP: Readonly<Record<HomeOrbSlot, number>> = {
    centre: 12,
    left: 6,
    pool: 6,
};

function count(value: number): number {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Caps marks to the slot. Under the cap every peer gets a mark; above it the
 * marks are split in proportion, keeping at least one mark for a non-empty kind.
 */
export function capHomeOrbMarks(
    slot: HomeOrbSlot,
    publicConnected: number,
    personalConnected: number,
): HomeOrbPeerMarks {
    const cap = HOME_ORB_MARK_CAP[slot];
    const publicCount = count(publicConnected);
    const personalCount = count(personalConnected);
    const total = publicCount + personalCount;
    if (total <= cap) return { public: publicCount, personal: personalCount };
    let personal = Math.round((cap * personalCount) / total);
    if (personalCount > 0) personal = Math.max(1, personal);
    if (publicCount > 0) personal = Math.min(cap - 1, personal);
    return { public: cap - personal, personal };
}

function stationOrb(
    slot: HomeOrbSlot,
    role: "this-device" | "cloud",
    station: HomeOrbStationInput,
): HomeOrb {
    const live = station.live;
    const publicConnected = live ? count(station.publicConnected) : 0;
    const personalConnected = live ? count(station.personalConnected) : 0;
    return {
        slot,
        role,
        live,
        connected: publicConnected + personalConnected,
        marks: capHomeOrbMarks(slot, publicConnected, personalConnected),
        focus: { card: role, emphasis: null },
    };
}

/** Resolves the Home orbs, centre first. */
export function resolveHomeOrbs(input: HomeOrbInput): readonly HomeOrb[] {
    const { thisDevice, cloud } = input;
    const orbs: HomeOrb[] = [];
    if (thisDevice) {
        orbs.push(stationOrb("centre", "this-device", thisDevice));
        if (cloud) orbs.push(stationOrb("left", "cloud", cloud));
    } else if (cloud) {
        orbs.push(stationOrb("centre", "cloud", cloud));
    } else {
        orbs.push({
            slot: "centre",
            role: null,
            live: false,
            connected: 0,
            marks: { public: 0, personal: 0 },
            focus: null,
        });
    }

    const carriers = [thisDevice, cloud].filter(
        (station): station is HomeOrbStationInput => station != null,
    );
    const personal = carriers.reduce(
        (sum, station) =>
            sum + (station.live ? count(station.personalConnected) : 0),
        0,
    );
    const poolCard = resolvePoolFocusCard(thisDevice, cloud);
    orbs.push({
        slot: "pool",
        role: poolCard ? "personal-pool" : null,
        live: carriers.some((station) => station.live),
        connected: personal,
        marks: capHomeOrbMarks("pool", 0, personal),
        focus: poolCard ? { card: poolCard, emphasis: "personal" } : null,
    });
    return orbs;
}

/**
 * The card the personal-pool orb focuses: the
 * station with the most personal peers connected right now — only a live
 * station counts its peers — with a tie (including none) going to This
 * Device. Where there is no local station, Cloud; with neither, `null`.
 * Orbs are resolved on every render from live counts, so the target is the
 * one at tap time.
 */
export function resolvePoolFocusCard(
    thisDevice: HomeOrbStationInput | null,
    cloud: HomeOrbStationInput | null,
): HomeStationCardId | null {
    if (thisDevice && cloud) {
        const personal = (station: HomeOrbStationInput) =>
            station.live ? count(station.personalConnected) : 0;
        return personal(cloud) > personal(thisDevice) ? "cloud" : "this-device";
    }
    if (thisDevice) return "this-device";
    return cloud ? "cloud" : null;
}

/**
 * A Cloud conduit counts as live while it is active and its host is not
 * failing or being deleted (unknown host state is treated as live).
 */
export function isCloudStationLive(
    conduits: readonly {
        readonly status: string;
        readonly host_state?: { readonly status: string };
    }[],
): boolean {
    return conduits.some(
        (conduit) =>
            conduit.status === "active" &&
            conduit.host_state?.status !== "error" &&
            conduit.host_state?.status !== "deleting",
    );
}
