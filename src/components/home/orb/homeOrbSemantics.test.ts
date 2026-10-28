import {
    HOME_ORB_MARK_CAP,
    capHomeOrbMarks,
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
            marks: { public: 3, personal: 2 },
        });
        expect(orbs[1]).toMatchObject({
            connected: 5,
            marks: { public: 1, personal: 4 },
            focus: { card: "cloud", emphasis: null },
        });
        // Public peers never reach the pool.
        expect(orbs[2]).toMatchObject({
            live: true,
            connected: 6,
            marks: { public: 0, personal: 6 },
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
            marks: { public: 0, personal: 0 },
        });
        expect(orbs[2]).toMatchObject({
            live: true,
            connected: 1,
            marks: { public: 0, personal: 1 },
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
        expect(centre.marks).toEqual({ public: 0, personal: 0 });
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

describe("capHomeOrbMarks", () => {
    test("every peer gets a mark under the cap", () => {
        expect(capHomeOrbMarks("centre", 4, 3)).toEqual({
            public: 4,
            personal: 3,
        });
    });

    test("above the cap marks split in proportion and keep both kinds", () => {
        const cap = HOME_ORB_MARK_CAP.left;
        const marks = capHomeOrbMarks("left", 52, 35);
        expect(marks.public + marks.personal).toBe(cap);
        expect(marks.personal).toBeGreaterThan(0);
        expect(marks.public).toBeGreaterThan(marks.personal);
        expect(capHomeOrbMarks("centre", 200, 1)).toEqual({
            public: HOME_ORB_MARK_CAP.centre - 1,
            personal: 1,
        });
        expect(capHomeOrbMarks("pool", 0, 40)).toEqual({
            public: 0,
            personal: HOME_ORB_MARK_CAP.pool,
        });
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
