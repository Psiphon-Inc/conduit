import {
    HOME_ORB_LIGHT_CAP,
    isCloudStationLive,
    resolveHomeOrbs,
    resolvePoolFocusCard,
} from "@/src/components/home/orb/homeOrbSemantics";

const off = { live: false, publicConnected: 0, personalConnected: 0 };

describe("resolveHomeOrbs", () => {
    test("Android without Cloud: This Device centre and the pool, no left orb", () => {
        const orbs = resolveHomeOrbs({ thisDevice: off, cloud: null });
        expect(orbs.map((orb) => orb.slot)).toEqual(["centre", "pool"]);
        expect(orbs[0]).toMatchObject({
            role: "this-device",
            live: false,
            connected: 0,
            focus: { card: "this-device", emphasis: null },
        });
        expect(orbs[1]).toMatchObject({
            role: "personal-pool",
            live: false,
            focus: { card: "this-device", emphasis: "personal" },
        });
    });

    test("owned Cloud adds the left orb; personal peers show at their station and at the pool", () => {
        const orbs = resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: 3,
                personalConnected: 2,
            },
            cloud: { live: true, publicConnected: 1, personalConnected: 4 },
        });
        expect(orbs.map((orb) => [orb.slot, orb.role])).toEqual([
            ["centre", "this-device"],
            ["left", "cloud"],
            ["pool", "personal-pool"],
        ]);
        expect(orbs[0]).toMatchObject({
            live: true,
            connected: 5,
            lights: 5,
        });
        expect(orbs[1]).toMatchObject({
            connected: 5,
            lights: 5,
            focus: { card: "cloud", emphasis: null },
        });
        // Public peers never reach the pool.
        expect(orbs[2]).toMatchObject({
            live: true,
            connected: 6,
            lights: 6,
        });
    });

    test("an off station shows no peers and dims; the pool stays live while Cloud is", () => {
        const orbs = resolveHomeOrbs({
            thisDevice: {
                live: false,
                publicConnected: 9,
                personalConnected: 9,
            },
            cloud: { live: true, publicConnected: 0, personalConnected: 1 },
        });
        expect(orbs[0]).toMatchObject({
            live: false,
            connected: 0,
            lights: 0,
        });
        expect(orbs[2]).toMatchObject({
            live: true,
            connected: 1,
            lights: 1,
        });
    });

    test("no local station (web): Cloud takes the centre; without Cloud the orbs are decorative", () => {
        const withCloud = resolveHomeOrbs({
            thisDevice: null,
            cloud: { live: true, publicConnected: 2, personalConnected: 1 },
        });
        expect(withCloud.map((orb) => [orb.slot, orb.role])).toEqual([
            ["centre", "cloud"],
            ["pool", "personal-pool"],
        ]);
        expect(withCloud[1].focus).toEqual({
            card: "cloud",
            emphasis: "personal",
        });
        const none = resolveHomeOrbs({ thisDevice: null, cloud: null });
        expect(none.map((orb) => [orb.slot, orb.role, orb.focus])).toEqual([
            ["centre", null, null],
            ["pool", null, null],
        ]);
        expect(none.every((orb) => !orb.live)).toBe(true);
    });

    test("invalid counts are treated as zero, never fabricated", () => {
        const [centre] = resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: Number.NaN,
                personalConnected: -3,
            },
            cloud: null,
        });
        expect(centre.connected).toBe(0);
        expect(centre.lights).toBe(0);
    });
});

describe("personal-pool orb focus", () => {
    const live = (personalConnected: number) => ({
        live: true,
        publicConnected: 1,
        personalConnected,
    });

    test("focuses the station with the most personal peers", () => {
        const orbs = resolveHomeOrbs({ thisDevice: live(2), cloud: live(4) });
        expect(orbs.find((orb) => orb.slot === "pool")?.focus).toEqual({
            card: "cloud",
            emphasis: "personal",
        });
        expect(resolvePoolFocusCard(live(3), live(1))).toBe("this-device");
    });

    test("a tie, including no personal peers, goes to This Device", () => {
        expect(resolvePoolFocusCard(live(2), live(2))).toBe("this-device");
        expect(resolvePoolFocusCard(off, off)).toBe("this-device");
    });

    test("an off station's peers do not count", () => {
        expect(
            resolvePoolFocusCard(live(0), {
                live: false,
                publicConnected: 0,
                personalConnected: 9,
            }),
        ).toBe("this-device");
        expect(
            resolvePoolFocusCard(
                { live: false, publicConnected: 0, personalConnected: 9 },
                live(1),
            ),
        ).toBe("cloud");
    });

    test("is re-resolved from the counts at tap time", () => {
        const before = resolveHomeOrbs({ thisDevice: live(1), cloud: live(0) });
        const after = resolveHomeOrbs({ thisDevice: live(1), cloud: live(3) });
        expect(before.at(-1)?.focus?.card).toBe("this-device");
        expect(after.at(-1)?.focus?.card).toBe("cloud");
    });

    test("single station: that station; none: decorative", () => {
        expect(resolvePoolFocusCard(live(0), null)).toBe("this-device");
        expect(resolvePoolFocusCard(null, live(0))).toBe("cloud");
        expect(resolvePoolFocusCard(null, null)).toBeNull();
    });
});

describe("connection lights per orb", () => {
    const station = (publicConnected: number, personalConnected: number) => ({
        live: true,
        publicConnected,
        personalConnected,
    });

    test("one light per connected peer, none without peers", () => {
        const none = resolveHomeOrbs({
            thisDevice: station(0, 0),
            cloud: station(0, 0),
        });
        expect(none.map((orb) => [orb.slot, orb.lights])).toEqual([
            ["centre", 0],
            ["left", 0],
            ["pool", 0],
        ]);
        const some = resolveHomeOrbs({
            thisDevice: station(2, 1),
            cloud: station(3, 4),
        });
        expect(some.map((orb) => [orb.slot, orb.lights])).toEqual([
            ["centre", 3],
            ["left", 7],
            ["pool", 5],
        ]);
    });

    test("clamped per orb as 2.5's lanes (12); the announced count stays real", () => {
        expect(HOME_ORB_LIGHT_CAP).toBe(12);
        const orbs = resolveHomeOrbs({
            thisDevice: station(18, 4),
            cloud: station(52, 35),
        });
        expect(
            orbs.map((orb) => [orb.slot, orb.connected, orb.lights]),
        ).toEqual([
            ["centre", 22, 12],
            ["left", 87, 12],
            ["pool", 39, 12],
        ]);
        const [centre] = resolveHomeOrbs({
            thisDevice: station(HOME_ORB_LIGHT_CAP, 0),
            cloud: null,
        });
        expect(centre.lights).toBe(HOME_ORB_LIGHT_CAP);
    });
});

describe("waiting for the first connection", () => {
    test("a live This Device waiting with nobody connected ripples until the first peer", () => {
        const waiting = (publicConnected: number, personalConnected: number) =>
            resolveHomeOrbs({
                thisDevice: {
                    live: true,
                    publicConnected,
                    personalConnected,
                    waiting: true,
                },
                cloud: { live: true, publicConnected: 0, personalConnected: 0 },
            });
        expect(waiting(0, 0).map((orb) => [orb.slot, orb.waiting])).toEqual([
            ["centre", true],
            // Cloud doesn't report waiting; the pool is never a station.
            ["left", false],
            ["pool", false],
        ]);
        expect(waiting(1, 0)[0].waiting).toBe(false);
        expect(waiting(0, 1)[0].waiting).toBe(false);
    });

    test("an off or not-waiting station never ripples", () => {
        const [offOrb] = resolveHomeOrbs({
            thisDevice: { ...off, waiting: true },
            cloud: null,
        });
        expect(offOrb.waiting).toBe(false);
        const [idle] = resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: 0,
                personalConnected: 0,
            },
            cloud: null,
        });
        expect(idle.waiting).toBe(false);
        const none = resolveHomeOrbs({ thisDevice: null, cloud: null });
        expect(none.every((orb) => !orb.waiting)).toBe(true);
    });
});

test("isCloudStationLive: an active conduit whose host is not failing", () => {
    expect(isCloudStationLive([{ status: "active" }])).toBe(true);
    expect(
        isCloudStationLive([
            { status: "active", host_state: { status: "error" } },
        ]),
    ).toBe(false);
    expect(isCloudStationLive([{ status: "provisioning" }])).toBe(false);
    expect(isCloudStationLive([])).toBe(false);
});
