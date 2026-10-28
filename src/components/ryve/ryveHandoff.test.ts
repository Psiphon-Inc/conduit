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

import {
    RYVE_EXPLAINER_SEEN_STORAGE_KEY,
    buildRyveHandoffLink,
    createRyveFirstUseStore,
    localRyveClaim,
    selectHostedRyveClaim,
    selectRyveClaim,
} from "@/src/components/ryve/ryveHandoff";

const privateKey = new Uint8Array(32).fill(1);
const KEY_PAIR = {
    privateKey,
    publicKey: new Uint8Array(ed25519.getPublicKey(privateKey)),
};
const LOCAL = { version: 1, key: "l".repeat(86) };
const HOSTED = { version: 1, key: "h".repeat(86), default_name: "Cloud" };

afterEach(() => AsyncStorage.clear());

test.each([
    ["android", LOCAL, HOSTED, { source: "local", claim: LOCAL }],
    ["android", LOCAL, undefined, { source: "local", claim: LOCAL }],
    ["android", null, HOSTED, null],
    ["web", LOCAL, HOSTED, { source: "hosted", claim: HOSTED }],
    ["web", LOCAL, undefined, null],
    ["ios", null, HOSTED, { source: "hosted", claim: HOSTED }],
] as const)(
    "%s with local=%p hosted=%p selects %p",
    (platform, localClaim, hostedClaim, expected) => {
        expect(selectRyveClaim({ platform, localClaim, hostedClaim })).toEqual(
            expected,
        );
    },
);

test("local claim is the 86-character key pair, or null without one", () => {
    expect(localRyveClaim(KEY_PAIR)?.key).toHaveLength(86);
    expect(localRyveClaim(KEY_PAIR)?.version).toBe(1);
    expect(localRyveClaim(undefined)).toBeNull();
    expect(localRyveClaim({} as never)).toBeNull();
});

test("hosted claim is the first conduit carrying one, in snapshot order", () => {
    expect(
        selectHostedRyveClaim([
            {},
            { ryve_claim: HOSTED },
            { ryve_claim: LOCAL },
        ]),
    ).toBe(HOSTED);
    expect(selectHostedRyveClaim([{}])).toBeUndefined();
});

test("the handoff link targets Ryve's Conduits screen and throws on malformed material", () => {
    expect(
        buildRyveHandoffLink({ source: "hosted", claim: HOSTED }, null),
    ).toMatch(/^network\.ryve\.app:\/\/\(app\)\/conduits\?claim=/);
    expect(() =>
        buildRyveHandoffLink(
            { source: "hosted", claim: { version: 1, key: "short" } },
            null,
        ),
    ).toThrow();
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
