import {
    type Rgb,
    apcaLc,
    over,
    parseColor,
} from "@/src/appearance/apcaContrast";
import { APP_SKINS } from "@/src/appearance/appSkins";
import { hexToRgbChannels } from "@/src/common/colorUtils";
import { palette } from "@/src/styles";

function luminance(hex: string): number {
    const { r, g, b } = hexToRgbChannels(hex);
    const linear = (channel: number) => {
        const value = channel / 255;
        return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

test("Classic placeholder is muted but readable, and active switch track is distinct from its surface", () => {
    const skin = APP_SKINS["classic-dark"];
    const background = luminance(skin.background);
    expect(luminance(skin.aliasPlaceholder)).toBeLessThan(luminance(skin.text));
    expect(
        (luminance(skin.aliasPlaceholder) + 0.05) / (background + 0.05),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
        (luminance(skin.switchActiveTrack) + 0.05) / (background + 0.05),
    ).toBeGreaterThanOrEqual(3);
    expect(skin.switchActiveTrack).not.toBe(skin.action);
    expect(skin.navigationDivider).toBe(skin.border);
});

test("Current keeps original native control and navigation paint roles", () => {
    const skin = APP_SKINS.current;
    expect(skin.switchActiveTrack).toBe(palette.purple);
    expect(skin.navigationDivider).toBe(palette.thinPurple);
    expect(skin.aliasPlaceholder).toBe(palette.peachyMauve);
    expect(skin.navigationMode).toBe("default");
    expect(skin.background).toBe(palette.white);
});

/** CIE L*a*b* (D65) of an opaque sRGB colour. */
function lab(rgb: Rgb): readonly [number, number, number] {
    const linear = (channel: number) => {
        const value = channel / 255;
        return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
    };
    const [r, g, b] = rgb.map(linear);
    const f = (t: number) =>
        t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** CIE76 colour difference ΔE*ab. */
function deltaE(a: Rgb, b: Rgb): number {
    const [l1, a1, b1] = lab(a);
    const [l2, a2, b2] = lab(b);
    return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function contrastRatio(a: Rgb, b: Rgb): number {
    const y = (rgb: Rgb) => ((lab(rgb)[0] + 16) / 116) ** 3;
    const [high, low] = [y(a), y(b)].sort((x, z) => z - x);
    return (high + 0.05) / (low + 0.05);
}

// 2.6 device review: the nav has no selection pill. The selected tab's icon
// and label are `active`, the others `idle`. Both labels (12px) keep APCA
// Lc ≥ 75 on the glass over the darkest content that can scroll beneath it
// (unblurred, i.e. stricter than the composited blur) and on the opaque
// surface used with Reduce Transparency / Android < 31 / no blur target.
// Selected and unselected must read clearly differently: ΔE*ab (CIE76) ≥ 15.
test.each([
    {
        id: "current" as const,
        beneath: ["#4E3677", "#1A0F30", "#9C81C9", "#F59F86", "#FFFFFF"],
    },
    { id: "classic-dark" as const, beneath: ["#000000", "#23495A"] },
])(
    "$id bottom-nav labels keep APCA Lc 75 on glass and opaque surfaces",
    ({ id, beneath }) => {
        const nav = APP_SKINS[id].bottomNav;
        expect(parseColor(nav.idle).alpha).toBe(1);
        expect(parseColor(nav.active).alpha).toBe(1);
        const surfaces = [
            ...beneath.map((content) => ({
                name: `glass over ${content}`,
                rgb: over(nav.surface, parseColor(content).rgb),
            })),
            { name: "opaque", rgb: parseColor(nav.opaqueSurface).rgb },
        ];
        for (const surface of surfaces) {
            for (const role of ["idle", "active"] as const) {
                const lc = apcaLc(parseColor(nav[role]).rgb, surface.rgb);
                expect({ surface: surface.name, role, pass: lc >= 75 }).toEqual(
                    { surface: surface.name, role, pass: true },
                );
            }
        }
    },
);

test.each(["current", "classic-dark"] as const)(
    "%s selected and unselected nav items are distinguishable without a pill",
    (id) => {
        const nav = APP_SKINS[id].bottomNav;
        expect(nav).not.toHaveProperty("selected");
        expect(
            deltaE(parseColor(nav.active).rgb, parseColor(nav.idle).rgb),
        ).toBeGreaterThanOrEqual(15);
        // Hover/press stay visible as translucent accent washes on the item.
        expect(parseColor(nav.hover).alpha).toBe(0.08);
        expect(parseColor(nav.pressed).alpha).toBe(0.12);
    },
);

test("Classic Light selected nav item is the accent purple; unselected a dark grey", () => {
    const skin = APP_SKINS.current;
    expect(skin.bottomNav.active).toBe(skin.accent);
    const [, a, b] = lab(parseColor(skin.bottomNav.idle).rgb);
    // Grey: near-neutral chroma, unlike the purple.
    expect(Math.hypot(a, b)).toBeLessThan(6);
});

// The OAT seed has its own `seed` token (an action, not a selection state;
// the pre-review glyph colour): non-text contrast ≥ 3:1 on the OAT glass.
test.each([
    {
        id: "current" as const,
        beneath: ["#4E3677", "#1A0F30", "#9C81C9", "#F59F86", "#FFFFFF"],
    },
    { id: "classic-dark" as const, beneath: ["#000000", "#23495A"] },
])("$id OAT seed keeps 3:1 on its glass", ({ id, beneath }) => {
    const nav = APP_SKINS[id].bottomNav;
    for (const surface of [
        ...beneath.map((content) =>
            over(nav.oatSurface, parseColor(content).rgb),
        ),
        parseColor(nav.opaqueSurface).rgb,
    ]) {
        expect(
            contrastRatio(parseColor(nav.seed).rgb, surface),
        ).toBeGreaterThanOrEqual(3);
    }
});

test("OAT seed keeps its pre-review colour, independent of tab selection", () => {
    expect(APP_SKINS.current.bottomNav.seed).toBe("#1A0F30");
    expect(APP_SKINS["classic-dark"].bottomNav.seed).toBe("#C4D7DF");
    for (const id of ["current", "classic-dark"] as const) {
        const nav = APP_SKINS[id].bottomNav;
        expect(nav.seed).not.toBe(nav.idle);
        expect(nav.seed).not.toBe(nav.active);
    }
});

// F5: the unnamed-station placeholder on the Personal Pairing glass card.
test("Classic Dark alias placeholder reaches APCA Lc 75 on the dark card glass", () => {
    const skin = APP_SKINS["classic-dark"];
    const card = over(skin.home.cardSurface, parseColor(skin.background).rgb);
    expect(
        apcaLc(parseColor(skin.aliasPlaceholder).rgb, card),
    ).toBeGreaterThanOrEqual(75);
});

// 2.6 device review: Home's station cards scroll over the fixed orb scene,
// so card text sits over the orbs' brightest paint (white at worst). Rim
// (secondary) and primary text keep APCA Lc 75 on the card and on a tile.
test.each(["current", "classic-dark"] as const)(
    "%s Home card text keeps Lc 75 over the fixed orbs",
    (id) => {
        const home = APP_SKINS[id].home;
        for (const beneath of ["#FFFFFF", home.orb.body, home.orb.ring]) {
            const card = over(home.cardSurface, parseColor(beneath).rgb);
            const tile = over(home.tileSurface, card);
            for (const surface of [card, tile])
                for (const text of [home.text, home.secondaryText])
                    expect(
                        apcaLc(parseColor(text).rgb, surface),
                    ).toBeGreaterThanOrEqual(75);
        }
    },
);

// Device walkthrough: the modal × must read on its panel in both skins —
// the glyph is the primary text token (icon target Lc ≥ 60, ≥ 3:1).
test.each(["current", "classic-dark"] as const)(
    "%s close glyph colour reads on the modal panel",
    (id) => {
        const home = APP_SKINS[id].home;
        for (const beneath of ["#FFFFFF", "#000000"]) {
            const panel = over(home.modalSurface, parseColor(beneath).rgb);
            expect(
                apcaLc(parseColor(home.text).rgb, panel),
            ).toBeGreaterThanOrEqual(60);
            expect(
                contrastRatio(parseColor(home.text).rgb, panel),
            ).toBeGreaterThanOrEqual(3);
        }
    },
);

// Connection lights (skin.orb.light) replaced the orbiting peer marks; the
// orb paint carries no peer-mark tokens any more.
test.each(["current", "classic-dark"] as const)(
    "%s Home orb paint has no peer-mark tokens",
    (id) => {
        const orb = APP_SKINS[id].home.orb as unknown as Record<
            string,
            unknown
        >;
        for (const key of [
            "peerPublic",
            "peerPublicStroke",
            "peerPersonal",
            "peerPersonalStroke",
        ])
            expect(orb).not.toHaveProperty(key);
    },
);
