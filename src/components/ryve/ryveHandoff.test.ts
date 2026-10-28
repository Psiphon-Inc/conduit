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
import { ed25519 } from "@noble/curves/ed25519";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { base64nopad } from "@scure/base";

import {
    RYVE_CLAIM_BUNDLES_ENABLED,
    RYVE_EXPLAINER_SEEN_STORAGE_KEY,
    buildRyveClaimBundleLink,
    createRyveFirstUseStore,
    localRyveClaim,
    planRyveClaim,
    ryveNickname,
    ryveStationIdentity,
    selectHostedRyveClaims,
} from "@/src/components/ryve/ryveHandoff";

/** Spec test fixture (`ryve-claim-bundles.md`): never use outside tests. */
function fixtureKey(seedByte: number): string {
    const seed = new Uint8Array(32).fill(seedByte);
    return base64nopad.encode(
        new Uint8Array([...seed, ...ed25519.getPublicKey(seed)]),
    );
}
const KEY_0 =
    "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGKiOPddAnxlf1S2y08ul1yymcJvx2UEhvzdIgBtA9vXA";
const KEY_1 =
    "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgKBOXcOqH0XX1ajVGbDTH7My42KkbTuN6Jd9g9bj8mzlA";
const SPEC_LINK =
    "network.ryve.app://(app)/conduits?claim=eyJ2ZXJzaW9uIjoyLCJkYXRhIjp7InN0YXRpb25zIjpbeyJzb3VyY2UiOiJsb2NhbCIsImtleSI6IkFRRUJBUUVCQVFFQkFRRUJBUUVCQVFFQkFRRUJBUUVCQVFFQkFRRUJBUUdLaU9QZGRBbnhsZjFTMnkwOHVsMXl5bWNKdngyVUVodnpkSWdCdEE5dlhBIiwibmFtZSI6IlRlc3QgcGhvbmUifSx7InNvdXJjZSI6Imhvc3RlZCIsImtleSI6IkFnSUNBZ0lDQWdJQ0FnSUNBZ0lDQWdJQ0FnSUNBZ0lDQWdJQ0FnSUNBZ0tCT1hjT3FIMFhYMWFqVkdiRFRIN015NDJLa2JUdU42SmQ5ZzliajhtemxBIiwibmFtZSI6IlRlc3QgaG9zdGVkIn1dfX0=";

afterEach(() => AsyncStorage.clear());

test("the spec fixture keys reproduce", () => {
    expect(fixtureKey(0x01)).toBe(KEY_0);
    expect(fixtureKey(0x02)).toBe(KEY_1);
    expect(ryveStationIdentity(KEY_0)).toBe(
        "iojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w",
    );
    expect(ryveStationIdentity(KEY_1)).toBe(
        "gTl3Dqh9F19Wo1Rmw0x+zMuNipG07jeiXfYPW4/Js5Q",
    );
});

test("gate ON, Android local + hosted reproduces the spec's exact link", () => {
    expect(
        planRyveClaim({
            platform: "android",
            localClaim: { version: 1, key: KEY_0 },
            hostedClaims: [
                { version: 1, key: KEY_1, default_name: "Test hosted" },
            ],
            stationName: "Test phone",
            bundles: true,
        }),
    ).toEqual({ kind: "link", link: SPEC_LINK, version: 2, stationCount: 2 });
});

test("the release gate is ON by default (no EXPO_PUBLIC_RYVE_CLAIM_BUNDLES)", () => {
    expect(process.env.EXPO_PUBLIC_RYVE_CLAIM_BUNDLES).toBeUndefined();
    expect(RYVE_CLAIM_BUNDLES_ENABLED).toBe(true);
});

test.each([
    [undefined, true],
    ["1", true],
    ["", true],
    ["0", false],
])(
    "EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=%p → gate %p (only 0 turns it off)",
    (value, enabled) => {
        const original = process.env.EXPO_PUBLIC_RYVE_CLAIM_BUNDLES;
        if (value === undefined)
            delete process.env.EXPO_PUBLIC_RYVE_CLAIM_BUNDLES;
        else process.env.EXPO_PUBLIC_RYVE_CLAIM_BUNDLES = value;
        try {
            jest.isolateModules(() => {
                const gate = jest.requireActual(
                    "@/src/components/ryve/ryveHandoff",
                ) as typeof import("@/src/components/ryve/ryveHandoff");
                expect(gate.RYVE_CLAIM_BUNDLES_ENABLED).toBe(enabled);
                expect(gate.ryveClaimBundlesEnabled()).toBe(enabled);
                // The planner's default follows the gate.
                expect(
                    gate.planRyveClaim({
                        platform: "android",
                        localClaim: { version: 1, key: KEY_0 },
                        hostedClaims: [
                            {
                                version: 1,
                                key: KEY_1,
                                default_name: "Test hosted",
                            },
                        ],
                        stationName: "Test phone",
                    }),
                ).toEqual(
                    enabled
                        ? {
                              kind: "link",
                              link: SPEC_LINK,
                              version: 2,
                              stationCount: 2,
                          }
                        : expect.objectContaining({
                              kind: "link",
                              version: 1,
                              stationCount: 1,
                          }),
                );
            });
        } finally {
            if (original === undefined)
                delete process.env.EXPO_PUBLIC_RYVE_CLAIM_BUNDLES;
            else process.env.EXPO_PUBLIC_RYVE_CLAIM_BUNDLES = original;
        }
    },
);

test("gate OFF keeps the single-station version 1 claim (no bundle, no downgrade of one)", () => {
    const hosted = [
        { version: 1, key: KEY_1, default_name: "Cloud" },
        { version: 1, key: fixtureKey(3) },
    ];
    const android = planRyveClaim({
        platform: "android",
        localClaim: { version: 1, key: KEY_0 },
        hostedClaims: hosted,
        stationName: "Phone",
        bundles: false,
    });
    expect(android).toMatchObject({ kind: "link", version: 1 });
    const web = planRyveClaim({
        platform: "web",
        localClaim: { version: 1, key: KEY_0 },
        hostedClaims: hosted,
        stationName: null,
        bundles: false,
    });
    expect(web).toMatchObject({ kind: "link", version: 1, stationCount: 1 });
});

test.each([
    ["android without a local key pair", "android", null, [], true],
    [
        "android without a local key pair, hosted present",
        "android",
        null,
        [KEY_1],
        false,
    ],
] as const)("%s is unavailable", (_name, platform, local, hosted, bundles) => {
    expect(
        planRyveClaim({
            platform,
            localClaim: local,
            hostedClaims: hosted.map((key) => ({ version: 1, key })),
            stationName: null,
            bundles,
        }),
    ).toEqual({ kind: "unavailable" });
});

test("web without a hosted claim has nothing to hand over", () => {
    for (const bundles of [true, false])
        expect(
            planRyveClaim({
                platform: "web",
                localClaim: { version: 1, key: KEY_0 },
                hostedClaims: [],
                stationName: null,
                bundles,
            }),
        ).toEqual({ kind: "none" });
});

test("a malformed key is invalid, never silently dropped", () => {
    for (const key of [
        "h".repeat(86),
        "short",
        // Public half does not match the seed.
        KEY_0.slice(0, 43) + KEY_1.slice(43),
    ])
        for (const bundles of [true, false])
            expect(
                planRyveClaim({
                    platform: "web",
                    localClaim: null,
                    hostedClaims: [{ version: 1, key }],
                    stationName: null,
                    bundles,
                }),
            ).toEqual({ kind: "invalid" });
});

test("duplicates (by derived public key) are sent once; one remaining station stays version 1", () => {
    const plan = planRyveClaim({
        platform: "android",
        localClaim: { version: 1, key: KEY_0 },
        hostedClaims: [{ version: 1, key: KEY_0, default_name: "Same" }],
        stationName: "Phone",
        bundles: true,
    });
    expect(plan).toMatchObject({ kind: "link", version: 1, stationCount: 1 });
});

test("more than 16 eligible stations is explicit, never truncated", () => {
    const hostedClaims = Array.from({ length: 17 }, (_, i) => ({
        version: 1,
        key: fixtureKey(10 + i),
    }));
    expect(
        planRyveClaim({
            platform: "web",
            localClaim: null,
            hostedClaims,
            stationName: null,
            bundles: true,
        }),
    ).toEqual({ kind: "too-many", count: 17 });
    expect(
        planRyveClaim({
            platform: "web",
            localClaim: null,
            hostedClaims: hostedClaims.slice(0, 16),
            stationName: null,
            bundles: true,
        }),
    ).toMatchObject({ kind: "link", version: 2, stationCount: 16 });
    expect(() =>
        buildRyveClaimBundleLink(
            hostedClaims.map((c) => ({ source: "hosted", key: c.key })),
        ),
    ).toThrow();
    expect(() => buildRyveClaimBundleLink([])).toThrow();
});

test("names are kept only where Ryve's nickname policy keeps them", () => {
    expect(ryveNickname("  Test   phone ")).toBe("Test phone");
    expect(ryveNickname("Robin's Laptop")).toBeUndefined();
    expect(ryveNickname("Robin’s Laptop")).toBeUndefined();
    expect(ryveNickname("ab")).toBeUndefined();
    expect(ryveNickname("x".repeat(33))).toBeUndefined();
    expect(ryveNickname("Ryve")).toBeUndefined();
    expect(ryveNickname("Ünïcode_station-1.0")).toBe("Ünïcode_station-1.0");
    expect(ryveNickname(null)).toBeUndefined();
});

test("local claim is the 86-character key pair, or null without one", () => {
    const privateKey = new Uint8Array(32).fill(1);
    const pair = {
        privateKey,
        publicKey: new Uint8Array(ed25519.getPublicKey(privateKey)),
    };
    expect(localRyveClaim(pair)).toEqual({ version: 1, key: KEY_0 });
    expect(localRyveClaim(undefined)).toBeNull();
    expect(localRyveClaim({} as never)).toBeNull();
});

test("hosted claims are every conduit carrying one, in snapshot order", () => {
    const a = { version: 1, key: KEY_0 };
    const b = { version: 1, key: KEY_1 };
    expect(
        selectHostedRyveClaims([{}, { ryve_claim: a }, { ryve_claim: b }]),
    ).toEqual([a, b]);
    expect(selectHostedRyveClaims([{}])).toEqual([]);
});

test("first use persists one flag per device/browser", async () => {
    const store = createRyveFirstUseStore();
    expect(await store.hasSeen()).toBe(false);
    await store.markSeen();
    expect(await AsyncStorage.getItem(RYVE_EXPLAINER_SEEN_STORAGE_KEY)).toBe(
        "1",
    );
    expect(await createRyveFirstUseStore().hasSeen()).toBe(true);
});
