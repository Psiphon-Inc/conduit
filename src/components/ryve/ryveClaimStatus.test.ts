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
import { base64, base64nopad, base64url } from "@scure/base";

import {
    type RyveClaimStatusSnapshot,
    countClaimedRyveStations,
    createRyveClaimStatusStore,
    e2eRyveClaimReport,
    hostedStationPublicKeys,
    normalizeStationPublicKey,
    parseRyveClaimReport,
    ryveStationClaimStatus,
} from "@/src/components/ryve/ryveClaimStatus";
import {
    planRyveClaim,
    ryveClaimStationIdentities,
    ryveStationIdentity,
} from "@/src/components/ryve/ryveHandoff";
import { type RyveClaimMaterial } from "@/src/components/ryveClaim";
import { RYVE_CLAIM_DEEP_LINK } from "@/src/constants";

// Synthetic keys from fixed byte patterns; not real station keys.
const key = (fill: number) => base64nopad.encode(new Uint8Array(32).fill(fill));
const A = key(0x11);
const B = key(0x22);
const C = key(0x33);
function claim(seedByte: number): RyveClaimMaterial {
    const seed = new Uint8Array(32).fill(seedByte);
    return {
        version: 1,
        key: base64nopad.encode(
            new Uint8Array([...seed, ...ed25519.getPublicKey(seed)]),
        ),
    };
}

const stored = (checked: string[], claimed: string[], extra = {}) =>
    JSON.stringify({ schema: 1, checked, claimed, receivedAt: 5, ...extra });

describe("parseRyveClaimReport", () => {
    test("reads the stored report", () => {
        expect(parseRyveClaimReport(stored([A, B], [A], { x: 1 }))).toEqual({
            checked: new Set([A, B]),
            claimed: new Set([A]),
            receivedAt: 5,
        });
    });

    test.each([
        ["none", null],
        ["empty", ""],
        ["not JSON", "{"],
        [
            "unknown schema",
            JSON.stringify({
                schema: 2,
                checked: [],
                claimed: [],
                receivedAt: 1,
            }),
        ],
        [
            "no receivedAt",
            JSON.stringify({ schema: 1, checked: [], claimed: [] }),
        ],
        ["claimed outside checked", stored([A], [B])],
        ["a padded key", stored([`${A}=`], [])],
        [
            "a URL-safe key",
            stored(
                [
                    base64url
                        .encode(new Uint8Array(32).fill(0xfb))
                        .replace(/=+$/, ""),
                ],
                [],
            ),
        ],
        [
            "too many keys",
            stored(
                Array.from({ length: 65 }, (_, i) => key(i)),
                [],
            ),
        ],
    ])("%s is no report", (_name, json) => {
        expect(parseRyveClaimReport(json)).toBeNull();
    });
});

describe("normalizeStationPublicKey", () => {
    const bytes = new Uint8Array(32).fill(0xfb);
    const canonical = base64nopad.encode(bytes);
    test.each([
        ["unpadded standard", canonical],
        ["padded standard", base64.encode(bytes)],
        ["URL-safe", base64url.encode(bytes).replace(/=+$/, "")],
        ["padded URL-safe", base64url.encode(bytes)],
    ])("%s becomes Ryve's encoding", (_name, value) => {
        expect(normalizeStationPublicKey(value)).toBe(canonical);
    });

    test.each([
        ["too short", canonical.slice(1)],
        ["64 bytes", base64nopad.encode(new Uint8Array(64))],
        ["non-zero trailing bits", `${canonical.slice(0, -1)}9`],
        ["not base64", `${canonical.slice(0, -1)}!`],
    ])("%s is rejected", (_name, value) => {
        expect(normalizeStationPublicKey(value)).toBeNull();
    });
});

test("hosted station keys: claimable conduits only, inproxy_public_key first, else the claim's identity", () => {
    const withKey = claim(4);
    const withoutKey = claim(5);
    const identity4 = ryveStationIdentity(withKey.key)!;
    expect(
        hostedStationPublicKeys([
            {
                inproxy_public_key: base64url
                    .encode(base64nopad.decode(identity4))
                    .replace(/=+$/, ""),
                ryve_claim: withKey,
            },
            { ryve_claim: withoutKey },
            // Not claimable from Conduit: left out.
            { inproxy_public_key: C },
            // Duplicate.
            { inproxy_public_key: identity4, ryve_claim: withKey },
        ]),
    ).toEqual([identity4, ryveStationIdentity(withoutKey.key)]);
    expect(hostedStationPublicKeys([])).toEqual([]);
});

describe("station claim status", () => {
    const snapshot = (
        report: string | null,
        extra: Partial<RyveClaimStatusSnapshot> = {},
    ): RyveClaimStatusSnapshot => ({
        report: parseRyveClaimReport(report),
        ryveInstalled: true,
        assumeRyveInstalled: false,
        ...extra,
    });
    const status = (
        identity: string,
        s: RyveClaimStatusSnapshot,
        platform = "android",
    ) => ryveStationClaimStatus(identity, platform, s.ryveInstalled, s);

    test("claimed, unclaimed or unknown from the last report", () => {
        const s = snapshot(stored([A, B], [A]));
        expect(status(A, s)).toBe("claimed");
        expect(status(B, s)).toBe("unclaimed");
        // A reset local key, or a newer Cloud station.
        expect(status(C, s)).toBe("unknown");
        expect(countClaimedRyveStations([A, B, C], "android", s)).toBe(1);
    });

    test("unknown without a report, without Ryve, and off Android", () => {
        expect(status(A, snapshot(null))).toBe("unknown");
        const claimed = stored([A], [A]);
        expect(status(A, snapshot(claimed, { ryveInstalled: false }))).toBe(
            "unknown",
        );
        expect(status(A, snapshot(claimed, { ryveInstalled: null }))).toBe(
            "unknown",
        );
        for (const platform of ["ios", "web"])
            expect(status(A, snapshot(claimed), platform)).toBe("unknown");
        // E2E builds: an injected report stands in for an installed Ryve.
        expect(
            status(
                A,
                snapshot(claimed, {
                    ryveInstalled: false,
                    assumeRyveInstalled: true,
                }),
            ),
        ).toBe("claimed");
    });
});

test("the store notifies only on change", () => {
    const store = createRyveClaimStatusStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    store.publish({ ryveInstalled: null });
    expect(listener).not.toHaveBeenCalled();
    store.publish({ ryveInstalled: true });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({
        report: null,
        ryveInstalled: true,
        assumeRyveInstalled: false,
    });
    unsubscribe();
    store.publish({ ryveInstalled: false });
    expect(listener).toHaveBeenCalledTimes(1);
});

test("E2E reports: claimed, partial (all but the last), unclaimed and unknown", () => {
    const parse = (json: string) => JSON.parse(json) as unknown;
    expect(parse(e2eRyveClaimReport("claimed", [A, B]))).toEqual({
        schema: 1,
        checked: [A, B],
        claimed: [A, B],
    });
    expect(parse(e2eRyveClaimReport("partial", [A, B]))).toEqual({
        schema: 1,
        checked: [A, B],
        claimed: [A],
    });
    expect(parse(e2eRyveClaimReport("unclaimed", [A, B]))).toEqual({
        schema: 1,
        checked: [A, B],
        claimed: [],
    });
    expect(parse(e2eRyveClaimReport("unknown", [A, B]))).toEqual({
        schema: 1,
        checked: [],
        claimed: [],
    });
});

describe("planRyveClaim with claim status", () => {
    const local = claim(1);
    const hosted = [claim(2), claim(3)];
    const [L, H1, H2] = [local, ...hosted].map(
        (c) => ryveStationIdentity(c.key)!,
    );
    const plan = (claimed?: ReadonlySet<string>, platform = "android") =>
        planRyveClaim({
            platform,
            localClaim: local,
            hostedClaims: hosted,
            stationName: "Fixture",
            bundles: true,
            claimed,
        });

    test("every station claimed: nothing is handed over", () => {
        expect(plan(new Set([L, H1, H2]))).toEqual({
            kind: "claimed",
            stationCount: 3,
        });
    });

    test("some claimed: the rest, counting what was left out", () => {
        expect(plan(new Set([L]))).toMatchObject({
            kind: "link",
            version: 2,
            stationCount: 2,
            alreadyClaimed: 1,
        });
        expect(plan(new Set([L, H2]))).toMatchObject({
            kind: "link",
            version: 1,
            stationCount: 1,
            alreadyClaimed: 2,
        });
    });

    test("a lone Cloud station left keeps its own name, not this phone's alias", () => {
        const decode = (link: string) =>
            JSON.parse(
                new TextDecoder().decode(
                    base64url.decode(link.slice(RYVE_CLAIM_DEEP_LINK.length)),
                ),
            ) as { version: number; data: { key: string; name?: string } };
        const named = { ...hosted[0], default_name: "Cloud One" };
        const planned = (claimed: ReadonlySet<string>, platform = "android") =>
            planRyveClaim({
                platform,
                localClaim: local,
                hostedClaims: [named],
                stationName: "Kitchen phone",
                bundles: true,
                claimed,
            });
        const cloudOnly = planned(new Set([L]));
        expect(cloudOnly).toMatchObject({ kind: "link", version: 1 });
        if (cloudOnly.kind !== "link") throw new Error("no link");
        expect(decode(cloudOnly.link).data).toEqual({
            key: named.key,
            name: "Cloud One",
        });
        // Without a default name, no name rather than the alias.
        const unnamed = planRyveClaim({
            platform: "android",
            localClaim: local,
            hostedClaims: [hosted[0]],
            stationName: "Kitchen phone",
            bundles: true,
            claimed: new Set([L]),
        });
        if (unnamed.kind !== "link") throw new Error("no link");
        expect(decode(unnamed.link).data.name).toBeUndefined();
        // This phone left alone keeps its alias.
        const localOnly = planned(new Set([H1]));
        if (localOnly.kind !== "link") throw new Error("no link");
        expect(decode(localOnly.link).data.name).toBe("Kitchen phone");
    });

    test("no claim status (or none matching): today's plan, unchanged", () => {
        const today = plan();
        expect(today).toEqual({
            kind: "link",
            link: expect.any(String),
            version: 2,
            stationCount: 3,
        });
        expect(plan(new Set([A]))).toEqual(today);
        expect(plan(new Set())).toEqual(today);
    });

    test("the identities a claim covers", () => {
        expect(
            ryveClaimStationIdentities({
                platform: "android",
                localClaim: local,
                hostedClaims: [...hosted, hosted[0]],
                bundles: true,
            }),
        ).toEqual([L, H1, H2]);
        expect(
            ryveClaimStationIdentities({
                platform: "android",
                localClaim: null,
                hostedClaims: hosted,
                bundles: true,
            }),
        ).toBeNull();
        expect(
            ryveClaimStationIdentities({
                platform: "android",
                localClaim: local,
                hostedClaims: hosted,
                bundles: false,
            }),
        ).toEqual([L]);
    });
});
