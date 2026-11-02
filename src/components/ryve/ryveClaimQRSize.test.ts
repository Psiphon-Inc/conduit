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
import { base64nopad } from "@scure/base";

import { QR_MIN_MODULE_PX, qrModuleCount } from "@/src/components/QRDisplay";
import { ryveClaimQRSize } from "@/src/components/RyveCallToAction";
import { buildRyveClaimBundleLink } from "@/src/components/ryve/ryveHandoff";
import { buildRyveClaimDeepLink } from "@/src/components/ryveClaim";

/** Fixture key from a fixed seed (never a real station key). */
function fixtureKey(seedByte: number): string {
    const seed = new Uint8Array(32).fill(seedByte);
    return base64nopad.encode(
        new Uint8Array([...seed, ...ed25519.getPublicKey(seed)]),
    );
}

/** A web bundle of `count` hosted stations named like the lab fixtures. */
function webBundle(count: number): string {
    return buildRyveClaimBundleLink(
        Array.from({ length: count }, (_, i) => ({
            source: "hosted" as const,
            key: fixtureKey(0x40 + i),
            name: `Fixture Cloud ${i + 1}`,
        })),
    );
}

const QUIET_ZONE = 12;
const modulePx = (link: string, size: number) =>
    (size - QUIET_ZONE * 2) / (qrModuleCount(link) ?? Infinity);

test("a single-station claim keeps the 240 px code where it fits (160 px floor on tiny screens)", () => {
    const link = buildRyveClaimDeepLink(
        { version: 1, key: fixtureKey(0x01) },
        "Test phone",
    );
    for (const width of [390, 1280])
        expect(ryveClaimQRSize(link, width, "web")).toBe(240);
    // 320 px: the panel content is 320 − 32 − 1 (borders) − 48 = 239 px.
    expect(ryveClaimQRSize(link, 320, "web")).toBe(239);
    expect(ryveClaimQRSize(link, 200, "web")).toBe(160);
});

test.each([
    // [stations, window width, expected size (null = too-long message)]
    [2, 320, 239],
    [2, 390, 255],
    [2, 1280, 255],
    [4, 320, 239],
    [4, 390, 309],
    [4, 1280, 315],
    [8, 320, null],
    [8, 390, 309],
    [8, 1280, 351],
    [15, 1280, null],
    [16, 1280, null],
] as const)(
    "%i stations at %i px: QR size %p, modules never under 2 px",
    (stations, width, expected) => {
        const link = webBundle(stations);
        const size = ryveClaimQRSize(link, width, "web");
        expect(size).toBe(expected);
        if (size !== null) {
            expect(modulePx(link, size)).toBeGreaterThanOrEqual(
                QR_MIN_MODULE_PX,
            );
            // Never wider than the panel content: min(width − 32, 400)
            // minus 0.5 px borders and 24 px padding on each side.
            expect(size).toBeLessThanOrEqual(Math.min(width - 32, 400) - 49);
        }
    },
);

test("beyond QR version 40 there is no code at any width", () => {
    expect(qrModuleCount(webBundle(16))).toBeNull();
    expect(ryveClaimQRSize(webBundle(16), 4000, "web")).toBeNull();
});

test("native panels are capped at 360 px wide", () => {
    expect(ryveClaimQRSize(webBundle(4), 1280, "ios")).toBe(311);
});
