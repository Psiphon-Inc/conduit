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

/** APCA-W3 0.0.98G Lc magnitude, as `visual/lib.mjs` measures pixels. */
function apcaLc(text: Rgb, background: Rgb): number {
    const y = ([r, g, b]: Rgb) =>
        0.2126729 * (r / 255) ** 2.4 +
        0.7151522 * (g / 255) ** 2.4 +
        0.072175 * (b / 255) ** 2.4;
    const clamp = (value: number) =>
        value > 0.022 ? value : value + (0.022 - value) ** 1.414;
    const yt = clamp(y(text));
    const yb = clamp(y(background));
    const s =
        yb > yt
            ? (yb ** 0.56 - yt ** 0.57) * 1.14
            : (yb ** 0.65 - yt ** 0.62) * 1.14;
    return Math.abs(s) < 0.1 ? 0 : Math.abs(s) * 100 - 2.7;
}

type Rgb = readonly [number, number, number];
interface Rgba {
    readonly rgb: Rgb;
    readonly alpha: number;
}

function parseColor(color: string): Rgba {
    const match = /^rgba?\(([^)]+)\)$/.exec(color);
    if (match) {
        const [r = 0, g = 0, b = 0, alpha = 1] = match[1]
            .split(",")
            .map(Number);
        return { rgb: [r, g, b], alpha };
    }
    const { r, g, b } = hexToRgbChannels(color);
    return { rgb: [r, g, b], alpha: 1 };
}

function over(top: string, bottom: Rgb): Rgb {
    const { rgb, alpha } = parseColor(top);
    return [0, 1, 2].map(
        (index) => rgb[index] * alpha + bottom[index] * (1 - alpha),
    ) as unknown as Rgb;
}

// F1: nav labels (12px, Lc ≥ 75) over content scrolling beneath the
// glass. Light worst cases are the darkest filled controls/text that can sit
// under the nav (unblurred, i.e. stricter than the browser composite).
test.each([
    {
        id: "current" as const,
        beneath: ["#4E3677", "#1A0F30", "#9C81C9", "#F59F86", "#FFFFFF"],
    },
    { id: "classic-dark" as const, beneath: ["#000000", "#23495A"] },
])(
    "$id bottom-nav labels keep APCA Lc 75 over content beneath",
    ({ id, beneath }) => {
        const nav = APP_SKINS[id].bottomNav;
        expect(parseColor(nav.idle).alpha).toBe(1);
        expect(parseColor(nav.active).alpha).toBe(1);
        for (const content of beneath) {
            const glass = over(nav.surface, parseColor(content).rgb);
            const pill = over(nav.selected, glass);
            expect(
                apcaLc(parseColor(nav.idle).rgb, glass),
            ).toBeGreaterThanOrEqual(75);
            expect(
                apcaLc(parseColor(nav.active).rgb, pill),
            ).toBeGreaterThanOrEqual(75);
        }
    },
);

test("Classic Light labels use the primary text token; the selected icon is the accent", () => {
    const nav = APP_SKINS.current.bottomNav;
    expect(nav.idle).toBe("#1A0F30");
    expect(nav.active).toBe("#1A0F30");
    expect(nav.activeIcon).toBe(APP_SKINS.current.accent);
    expect(parseColor(nav.selected).alpha).toBe(1);
});

/** CIE L* (0–100) of an opaque sRGB colour. */
function lightness(rgb: Rgb): number {
    const linear = (channel: number) => {
        const value = channel / 255;
        return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
    };
    const y =
        0.2126 * linear(rgb[0]) +
        0.7152 * linear(rgb[1]) +
        0.0722 * linear(rgb[2]);
    return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
}

function contrastRatio(a: Rgb, b: Rgb): number {
    const y = (rgb: Rgb) => ((lightness(rgb) + 16) / 116) ** 3;
    const [high, low] = [y(a), y(b)].sort((x, z) => z - x);
    return (high + 0.05) / (low + 0.05);
}

// F1 review: the selection must stay visible on the translucent glass AND
// on the opaque path (Android < 31 / no blur target / Reduce Transparency /
// `prefers-reduced-transparency`). Threshold: the selected pill differs from
// the surface beneath it by ΔL* ≥ 6, more than the 8% hover wash does; labels
// keep APCA Lc 75 on both; the selected icon is ≥ 3:1 (non-text) on the pill.
test.each([
    { id: "current" as const, content: "#FFFFFF" },
    { id: "classic-dark" as const, content: "#000000" },
])(
    "$id selection is visible on glass and opaque nav surfaces",
    ({ id, content }) => {
        const nav = APP_SKINS[id].bottomNav;
        const surfaces = {
            glass: over(nav.surface, parseColor(content).rgb),
            opaque: parseColor(nav.opaqueSurface).rgb,
        };
        for (const [name, surface] of Object.entries(surfaces)) {
            const pill = over(nav.selected, surface);
            const hover = over(nav.hover, surface);
            const selectionGap = Math.abs(lightness(pill) - lightness(surface));
            const hoverGap = Math.abs(lightness(hover) - lightness(surface));
            expect({ name, selectionGap: selectionGap >= 6 }).toEqual({
                name,
                selectionGap: true,
            });
            expect(hoverGap).toBeLessThan(selectionGap);
            expect(
                apcaLc(parseColor(nav.active).rgb, pill),
            ).toBeGreaterThanOrEqual(75);
            expect(
                apcaLc(parseColor(nav.idle).rgb, surface),
            ).toBeGreaterThanOrEqual(75);
            expect(
                contrastRatio(parseColor(nav.activeIcon).rgb, pill),
            ).toBeGreaterThanOrEqual(3);
        }
    },
);

// F5: the unnamed-station placeholder on the Personal Pairing glass card.
test("Classic Dark alias placeholder reaches APCA Lc 75 on the dark card glass", () => {
    const skin = APP_SKINS["classic-dark"];
    const card = over(skin.home.cardSurface, parseColor(skin.background).rgb);
    expect(
        apcaLc(parseColor(skin.aliasPlaceholder).rgb, card),
    ).toBeGreaterThanOrEqual(75);
});
