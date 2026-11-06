/**
 * Home orb semantics (tentative; may be refined). This is the only place that decides what each Home orb stands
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
 *   `resolvePoolFocusCard`).
 *
 * Peers are drawn as 2.5's flying connection lights, one per connected peer
 * (restored from 2.5; they replaced the earlier orbiting peer marks). Counts are real live counts, clamped per orb as
 * 2.5's lanes (`clampLights`), never fabricated.
 */
import {
    MAX_LIGHTS_PER_LANE,
    clampLights,
} from "@/src/components/orb-scene/orbUtils";

export type HomeOrbSlot = "centre" | "left" | "pool";
export type HomeOrbRole = "this-device" | "cloud" | "personal-pool";
export type HomeStationCardId = "this-device" | "cloud";

/** Live state and connected peers of one station. */
export interface HomeOrbStationInput {
    readonly live: boolean;
    readonly publicConnected: number;
    readonly personalConnected: number;
    /**
     * The station is running (not only switched on) and waits for its first
     * peer. This Device only: Cloud doesn't report it.
     */
    readonly waiting?: boolean;
}

export interface HomeOrbInput {
    /** `null` where this platform has no local station (web, iOS). */
    readonly thisDevice: HomeOrbStationInput | null;
    /** `null` unless the user owns an accessible Cloud station. */
    readonly cloud: HomeOrbStationInput | null;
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
    /** Connection lights flying into the orb: `connected`, clamped. */
    readonly lights: number;
    /**
     * Live, nobody connected yet: the orb sends out a slow radar ripple
     * until the first connection light arrives.
     */
    readonly waiting: boolean;
    readonly focus: HomeOrbFocusTarget | null;
}

/** Most connection lights drawn per orb (2.5's `MAX_LIGHTS_PER_LANE`). */
export const HOME_ORB_LIGHT_CAP = MAX_LIGHTS_PER_LANE;

function count(value: number): number {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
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
        lights: clampLights(publicConnected + personalConnected),
        waiting:
            live &&
            station.waiting === true &&
            publicConnected + personalConnected === 0,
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
            lights: 0,
            waiting: false,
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
        lights: clampLights(personal),
        waiting: false,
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
