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
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    QRDisplay,
    canEncodeQRData,
    qrModuleCount,
} from "@/src/components/QRDisplay";
import { buildRyveClaimBundleLink } from "@/src/components/ryve/ryveHandoff";
import { buildRyveClaimDeepLink } from "@/src/components/ryveClaim";
import { buildPairingShareOutput } from "@/src/pairing/token";

jest.mock("react-native-svg", () => {
    const React = require("react");
    const mock = (name: string) => {
        const Component = (props: Record<string, unknown>) =>
            React.createElement(name, props);
        Component.displayName = name;
        return Component;
    };
    return {
        __esModule: true,
        default: mock("Svg"),
        Rect: mock("Rect"),
        Path: mock("Path"),
    };
});

describe("QRDisplay", () => {
    let requestAnimationFrameMock: jest.SpyInstance;

    beforeEach(() => {
        requestAnimationFrameMock = jest
            .spyOn(global, "requestAnimationFrame")
            .mockImplementation(() => 17);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test("renders one static path of square modules, no frame callbacks", () => {
        let renderer: ReturnType<typeof create>;

        act(() => {
            renderer = create(<QRDisplay data="test" />);
        });

        // The Skia predecessor pulsed corner radii from a rAF loop through
        // React state; the SVG treatment must stay fully static.
        expect(requestAnimationFrameMock).not.toHaveBeenCalled();

        // Background rect plus one path, whatever the module count.
        const svg = renderer!.root.findAll(
            (node) => String(node.type) === "Svg",
        )[0];
        expect(svg.props.viewBox).toBe("0 0 21 21");
        const rects = renderer!.root.findAll(
            (node) => String(node.type) === "Rect",
        );
        expect(rects).toHaveLength(1);
        expect(rects[0].props).toMatchObject({ width: 21, height: 21 });
        expect(rects[0].props.rx).toBeUndefined();
        const paths = renderer!.root.findAll(
            (node) => String(node.type) === "Path",
        );
        expect(paths).toHaveLength(1);
        expect(paths[0].props.d).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);

        act(() => renderer!.unmount());
    });

    test("scales the module grid to the rendered size", () => {
        let renderer: ReturnType<typeof create>;

        act(() => {
            renderer = create(<QRDisplay data="test" size={420} />);
        });

        const svg = renderer!.root.findAll(
            (node) => String(node.type) === "Svg",
        )[0];
        expect(svg.props).toMatchObject({
            width: 420,
            height: 420,
            viewBox: "0 0 21 21",
        });

        act(() => renderer!.unmount());
    });

    test("a dense code is still three SVG nodes (no element per module)", () => {
        let renderer: ReturnType<typeof create>;
        // Version 36 (161 × 161 modules): 13,090 module rects before.
        const data = "Conduit-".repeat(400).slice(0, 2431);
        act(() => {
            renderer = create(<QRDisplay data={data} size={400} />);
        });
        const svgNodes = renderer!.root.findAll((node) =>
            ["Svg", "Rect", "Path"].includes(String(node.type)),
        );
        expect(svgNodes).toHaveLength(3);
        act(() => renderer!.unmount());
    });
});

/**
 * Independent reference encoder: `qrcode` (devDependency pinned at 1.5.4;
 * the same one `visual/verify-pairing.mjs` and `verify-ryve.mjs` use).
 */
const referenceQr = require("qrcode") as {
    create: (
        segments: { data: string; mode: "byte" }[],
        options: { errorCorrectionLevel: "L"; maskPattern: number },
    ) => {
        version: number;
        modules: { size: number; get: (row: number, col: number) => number };
    };
};

/** Byte capacity per version at level L (ISO/IEC 18004 Table 7). */
const BYTE_CAPACITY_L = [
    17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586,
    644, 718, 792, 858, 929, 1003, 1091, 1171, 1273, 1367, 1465, 1528, 1628,
    1732, 1840, 1952, 2068, 2188, 2303, 2431, 2563, 2699, 2809, 2953,
];

/** Dark-module rows of the rendered code, read back from its path. */
function renderedMatrix(data: string, size = 400): string[] {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(<QRDisplay data={data} size={size} />);
    });
    const count = renderer!.root.findAll(
        (node) => String(node.type) === "Rect",
    )[0].props.width as number;
    const d = renderer!.root.findAll((node) => String(node.type) === "Path")[0]
        .props.d as string;
    const rows = Array.from({ length: count }, () => Array(count).fill("0"));
    for (const [, x, y, run] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g))
        for (let i = 0; i < Number(run); i++)
            rows[Number(y)][Number(x) + i] = "1";
    act(() => renderer!.unmount());
    return rows.map((row) => row.join(""));
}

/** Whether `rows` equal the reference code of `data` (byte, L) for some mask. */
function matchesReference(data: string, rows: readonly string[]): boolean {
    for (let maskPattern = 0; maskPattern < 8; maskPattern++) {
        const reference = referenceQr.create([{ data, mode: "byte" }], {
            errorCorrectionLevel: "L",
            maskPattern,
        });
        const n = reference.modules.size;
        if (n !== rows.length) return false;
        let same = true;
        for (let y = 0; y < n && same; y++)
            for (let x = 0; x < n && same; x++)
                same = (reference.modules.get(y, x) ? "1" : "0") === rows[y][x];
        if (same) return true;
    }
    return false;
}

/** Spec-style fixture key from a fixed seed (never a real station key). */
function fixtureKey(seedByte: number): string {
    const seed = new Uint8Array(32).fill(seedByte);
    return base64nopad.encode(
        new Uint8Array([...seed, ...ed25519.getPublicKey(seed)]),
    );
}

function bundle(stations: number, name?: (i: number) => string): string {
    return buildRyveClaimBundleLink(
        Array.from({ length: stations }, (_, i) => ({
            source: i === 0 ? ("local" as const) : ("hosted" as const),
            key: fixtureKey(0x40 + i),
            name: name?.(i),
        })),
    );
}

describe("capacity: versions 1–40 at level L", () => {
    test("each version holds exactly its byte capacity; one more byte needs the next", () => {
        BYTE_CAPACITY_L.forEach((capacity, index) => {
            const version = index + 1;
            expect(qrModuleCount("a".repeat(capacity))).toBe(version * 4 + 17);
            expect(qrModuleCount("a".repeat(capacity + 1))).toBe(
                version === 40 ? null : version * 4 + 21,
            );
        });
        expect(canEncodeQRData("a".repeat(2953))).toBe(true);
        expect(canEncodeQRData("a".repeat(2954))).toBe(false);
        expect(canEncodeQRData("")).toBe(false);
    });

    test("multi-byte text is measured in UTF-8 bytes", () => {
        expect(qrModuleCount("é".repeat(8))).toBe(21); // 16 bytes
        expect(qrModuleCount("é".repeat(9))).toBe(25); // 18 bytes
    });

    test.each(BYTE_CAPACITY_L.map((_, index) => index + 1))(
        "version %i at capacity renders the reference code (canEncodeQRData true iff it renders)",
        (version) => {
            const data = "Conduit-"
                .repeat(400)
                .slice(0, BYTE_CAPACITY_L[version - 1]);
            expect(canEncodeQRData(data)).toBe(true);
            const rows = renderedMatrix(data, version * 4 + 17);
            expect(rows).toHaveLength(version * 4 + 17);
            expect(matchesReference(data, rows)).toBe(true);
        },
    );

    test("beyond version 40 QRDisplay throws, so callers check canEncodeQRData", () => {
        const data = "a".repeat(2954);
        expect(canEncodeQRData(data)).toBe(false);
        const consoleError = jest
            .spyOn(console, "error")
            .mockImplementation(() => {});
        try {
            expect(() =>
                act(() => {
                    create(<QRDisplay data={data} />);
                }),
            ).toThrow(/Data too long/);
        } finally {
            consoleError.mockRestore();
        }
    });
});

describe("claim bundles and pairing links encode exactly their link", () => {
    test("a pairing link keeps its code (smallest version, level L)", () => {
        const { wrapperUrl, deepLink } = buildPairingShareOutput(
            "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
            "Dave’s Conduit",
            "https://pairing.example.test",
        );
        for (const link of [wrapperUrl!, deepLink]) {
            const rows = renderedMatrix(link);
            expect(link.length).toBeLessThanOrEqual(BYTE_CAPACITY_L[9]);
            expect(matchesReference(link, rows)).toBe(true);
        }
    });

    test("a single-station (version 1) claim link", () => {
        const link = buildRyveClaimDeepLink(
            { version: 1, key: fixtureKey(0x01) },
            "Test phone",
        );
        expect(matchesReference(link, renderedMatrix(link))).toBe(true);
    });

    // Spec: about 150–210 link characters per station; QR max 2953 bytes.
    test.each([
        [2, "no names", undefined, 69],
        [2, "short names", (i: number) => `Station ${i}`, 73],
        [4, "no names", undefined, 89],
        [
            4,
            "32-character names",
            (i: number) => "N".repeat(32 - 3) + String(i).padStart(3, "0"),
            101,
        ],
        [16, "no names", undefined, 165],
    ] as const)(
        "%i stations (%s) render the reference code",
        (stations, _label, name, modules) => {
            const link = bundle(stations, name);
            expect(qrModuleCount(link)).toBe(modules);
            expect(
                matchesReference(link, renderedMatrix(link, modules * 2)),
            ).toBe(true);
        },
    );

    test("16 named stations exceed version 40: not encodable", () => {
        const link = bundle(16, (i) => `Fixture Cloud ${i + 1}`);
        expect(new TextEncoder().encode(link).length).toBeGreaterThan(2953);
        expect(canEncodeQRData(link)).toBe(false);
        expect(qrModuleCount(link)).toBeNull();
    });
});
