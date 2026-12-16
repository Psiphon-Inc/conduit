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
    // Darker than 2.5's peachy mauve: the fallback name sits on glass over the
    // more saturated sub-page backdrop and must keep Lc 75 there.
    for (const card of ["#F3EBF2", "#F5ECF1"])
        expect(
            apcaLc(parseColor(skin.aliasPlaceholder).rgb, parseColor(card).rgb),
        ).toBeGreaterThanOrEqual(75);
    expect(skin.aliasPlaceholder).not.toBe(skin.text);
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

// The nav has no selection pill. The selected tab's icon
// and label are `active`, the others `idle`. Selected and unselected must
// read clearly differently: ΔE*ab (CIE76) ≥ 15.
//
// Classic Dark keeps APCA Lc ≥ 75 for both labels (12px) on the glass over
// the darkest content that can scroll beneath it (unblurred, i.e. stricter
// than the composited blur) and on the opaque surface (Reduce Transparency /
// Android < 31 / no blur target).
//
// Classic Light (matches Figma exactly): Figma's 40%
// glass. Opaque surface ≥ 75; over what the nav rests on (Home sky bottom,
// sub-page backdrop bottom, a glass card over them, white) ≥ 55; over dark
// content scrolling beneath it the labels fall to ≈ 17–30, the accepted
// nav-label exception, whose verifier floor is Lc 15 (`visual/lib.mjs`).
const NAV_REST_LIGHT = ["#F59F86", "#F9C5B6", "#FFFFFF"];
const NAV_DARK_CONTENT_LIGHT = ["#4E3677", "#1A0F30"];

test.each([
    {
        id: "classic-dark" as const,
        tiers: [{ beneath: ["#000000", "#23495A"], floor: 75 }],
    },
    {
        id: "current" as const,
        tiers: [
            { beneath: NAV_REST_LIGHT, floor: 55 },
            { beneath: NAV_DARK_CONTENT_LIGHT, floor: 15 },
        ],
    },
])(
    "$id bottom-nav labels keep their APCA floors on glass and Lc 75 on the opaque surface",
    ({ id, tiers }) => {
        const nav = APP_SKINS[id].bottomNav;
        expect(parseColor(nav.idle).alpha).toBe(1);
        expect(parseColor(nav.active).alpha).toBe(1);
        const surfaces = [
            ...tiers.flatMap(({ beneath, floor }) =>
                beneath.flatMap((content) => {
                    const base = parseColor(content).rgb;
                    const onCard = over(APP_SKINS[id].home.cardSurface, base);
                    return [
                        {
                            name: `glass over ${content}`,
                            rgb: over(nav.surface, base),
                            floor,
                        },
                        {
                            name: `glass over a card over ${content}`,
                            rgb: over(nav.surface, onCard),
                            floor,
                        },
                    ];
                }),
            ),
            {
                name: "opaque",
                rgb: parseColor(nav.opaqueSurface).rgb,
                floor: 75,
            },
        ];
        for (const surface of surfaces) {
            for (const role of ["idle", "active"] as const) {
                const lc = apcaLc(parseColor(nav[role]).rgb, surface.rgb);
                expect({
                    surface: surface.name,
                    role,
                    pass: lc >= surface.floor,
                }).toEqual({ surface: surface.name, role, pass: true });
            }
        }
    },
);

test("Classic Light nav glass is Figma's: pill 40% white blur 10px, Ryve 30% blur 4px", () => {
    const nav = APP_SKINS.current.bottomNav;
    expect(nav.surface).toBe("rgba(255,255,255,0.4)");
    expect(nav.oatSurface).toBe("rgba(255,255,255,0.3)");
    expect(nav.blurCssPx).toBe(10);
    expect(nav.oatBlurCssPx).toBe(4);
});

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
// The OAT glyph over dark content scrolling beneath the light 30% Ryve glass
// falls under 3:1: part of the accepted nav exception.
test.each([
    { id: "current" as const, beneath: NAV_REST_LIGHT },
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

// The unnamed-station placeholder on the Personal Pairing glass card.
test("Classic Dark alias placeholder reaches APCA Lc 75 on the dark card glass", () => {
    const skin = APP_SKINS["classic-dark"];
    const card = over(skin.home.cardSurface, parseColor(skin.background).rgb);
    expect(
        apcaLc(parseColor(skin.aliasPlaceholder).rgb, card),
    ).toBeGreaterThanOrEqual(75);
});

// Home's station cards scroll over the fixed orb scene,
// so card text sits over the orbs' brightest paint (white at worst) as well
// as the sky. Classic Dark keeps APCA Lc 75 for rim (secondary) and primary
// text on the card and on a tile. Classic Light's glass card (Figma
// white 40%) carries the accepted glass-card
// floor Lc 55 instead (`visual/lib.mjs`): the darkest
// sky stop gives ≈ Lc 65.6 for #1A0F30.
test.each([
    ["current", 55],
    ["classic-dark", 75],
] as const)(
    "%s Home card text keeps Lc %d over the orbs and the sky",
    (id, floor) => {
        const home = APP_SKINS[id].home;
        for (const beneath of [
            "#FFFFFF",
            home.orb.body,
            home.orb.ring,
            ...home.sky,
        ]) {
            const card = over(home.cardSurface, parseColor(beneath).rgb);
            const tile = over(home.tileSurface, card);
            for (const surface of [card, tile])
                for (const text of [home.text, home.secondaryText])
                    expect(
                        apcaLc(parseColor(text).rgb, surface),
                    ).toBeGreaterThanOrEqual(floor);
        }
    },
);

test("Classic Light cards are Figma's white 40% glass; Classic Dark is unchanged", () => {
    expect(APP_SKINS.current.home.cardSurface).toBe("rgba(255,255,255,0.4)");
    expect(APP_SKINS.current.home.cardBorder).toBe("#FFFFFF");
    expect(APP_SKINS["classic-dark"].home.cardSurface).toBe(
        "rgba(16,22,28,0.95)",
    );
    // The earlier card fill stays on header-control hover and the sync row.
    expect(APP_SKINS.current.home.raisedSurface).toBe("rgba(255,255,255,0.72)");
    expect(APP_SKINS["classic-dark"].home.raisedSurface).toBe(
        "rgba(16,22,28,0.95)",
    );
});

// Sub-page cards sit on the light backdrop (`screenGradient`); their opaque
// text keeps Lc 75 there even on the darkest stop.
test("Classic Light sub-page card text keeps Lc 75 over the backdrop", () => {
    const skin = APP_SKINS.current;
    for (const stop of skin.screenGradient) {
        const card = over(skin.home.cardSurface, parseColor(stop).rgb);
        expect(
            apcaLc(parseColor(skin.home.text).rgb, card),
        ).toBeGreaterThanOrEqual(75);
    }
});

// The modal × must read on its panel in both skins —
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

// Figma light sub-pages (Settings `1406:20860`, Dashboard `1485:11151`,
// Account `1427:9534`, Choose a plan `1453:6048`, Quiet hours `1463:6645`,
// Personal Pairing `1440:8584`) fill the frame with Home's sky plus SOLID
// #FFFFFF at 40%. A uniform veil commutes with linear interpolation, so the
// backdrop is each sky stop mixed 40% with white, at the sky's own stops.
test("Classic Light sub-page backdrop is the Home sky under a 40% white veil", () => {
    const skin = APP_SKINS.current;
    expect(skin.screenGradient).toEqual(["#F9C5B6", "#D6B8CE", "#C4B3DF"]);
    expect(skin.screenGradientLocations).toEqual(skin.home.skyLocations);
    skin.home.sky.forEach((stop, index) => {
        const veiled = over("rgba(255,255,255,0.4)", parseColor(stop).rgb);
        const { rgb } = parseColor(skin.screenGradient[index]);
        rgb.forEach((channel, c) =>
            expect(Math.abs(channel - veiled[c])).toBeLessThanOrEqual(0.5),
        );
    });
});

test("Classic Dark keeps its 2.5 sub-page backdrop (no shipped dark frame in Figma)", () => {
    const skin = APP_SKINS["classic-dark"];
    expect(skin.screenGradient).toEqual(["#1b131e", "#0b181e", "#000000"]);
    expect(skin.screenGradientLocations).toEqual([0.08, 0.19, 0.33]);
});

test.each(["current", "classic-dark"] as const)(
    "%s sub-page backdrop stops are opaque and ascend within [0, 1]",
    (id) => {
        const skin = APP_SKINS[id];
        for (const stop of skin.screenGradient)
            expect(parseColor(stop).alpha).toBe(1);
        const locations = skin.screenGradientLocations;
        expect(locations).toHaveLength(skin.screenGradient.length);
        expect(locations[0]).toBeGreaterThanOrEqual(0);
        expect(locations[locations.length - 1]).toBeLessThanOrEqual(1);
        expect([...locations].sort((a, b) => a - b)).toEqual([...locations]);
    },
);

// Home tour callout: counter, title/body and the Skip tour text
// action (`chart.emptyAction`) keep APCA Lc 75 on the callout over the
// scrimmed Home (sky stops and white cards beneath), in both skins, on the
// translucent glass and on its opaque native surface.
test.each(["current", "classic-dark"] as const)(
    "%s Home tour callout text keeps Lc 75 over the scrim",
    (id) => {
        const skin = APP_SKINS[id];
        const tour = skin.firstRun;
        for (const beneath of ["#FFFFFF", ...skin.home.sky]) {
            const dimmed = over(tour.tourScrim, parseColor(beneath).rgb);
            for (const surface of [
                over(tour.calloutSurface, dimmed),
                parseColor(tour.calloutOpaqueSurface).rgb,
            ])
                for (const text of [
                    tour.calloutText,
                    tour.calloutCounter,
                    skin.chart.emptyAction,
                ])
                    expect(
                        apcaLc(parseColor(text).rgb, surface),
                    ).toBeGreaterThanOrEqual(75);
        }
    },
);

// Onboarding pages: body text in its glass card over the veiled sky.
test.each(["current", "classic-dark"] as const)(
    "%s onboarding body text keeps Lc 75 in its card",
    (id) => {
        const skin = APP_SKINS[id];
        for (const sky of skin.home.sky) {
            const page = over(skin.firstRun.pageVeil, parseColor(sky).rgb);
            const card = over(skin.firstRun.bodySurface, page);
            expect(
                apcaLc(parseColor(skin.home.text).rgb, card),
            ).toBeGreaterThanOrEqual(75);
        }
    },
);

// The Station name placeholder (“Input your Conduit name”) uses
// `aliasPlaceholder` so an empty field never reads as a typed name. It sits
// on the glass card (40% white) over the sub-page backdrop: light needs
// the glass-card floor Lc 55 (≈ 67.4 at the darkest stop), dark keeps Lc 75.
test.each([
    ["current", 55],
    ["classic-dark", 75],
] as const)(
    "%s Station name placeholder is distinct from text and readable on the card",
    (id, floor) => {
        const skin = APP_SKINS[id];
        expect(skin.aliasPlaceholder).not.toBe(skin.home.text);
        for (const stop of skin.screenGradient) {
            const card = over(skin.home.cardSurface, parseColor(stop).rgb);
            expect(
                apcaLc(parseColor(skin.aliasPlaceholder).rgb, card),
            ).toBeGreaterThanOrEqual(floor);
            // Visibly lighter/dimmer than the typed text on the same card.
            expect(
                Math.abs(
                    apcaLc(parseColor(skin.home.text).rgb, card) -
                        apcaLc(parseColor(skin.aliasPlaceholder).rgb, card),
                ),
            ).toBeGreaterThanOrEqual(10);
        }
    },
);

// The unnamed “Sharing from” chip is the primary button pair; its label
// (normal text) must reach Lc 75 on the fill in both skins.
test.each(["current", "classic-dark"] as const)(
    "%s Sharing from chip label reads on the primary button fill",
    (id) => {
        const skin = APP_SKINS[id];
        expect(
            Math.abs(
                apcaLc(
                    parseColor(skin.home.onActionPrimary).rgb,
                    parseColor(skin.home.actionPrimary).rgb,
                ),
            ),
        ).toBeGreaterThanOrEqual(75);
    },
);

// Home notice dot (Personal Pairing re-share indicator): opaque vivid fill
// with a high-contrast cutout border so it reads clearly against both glass
// header buttons and the top of the Home sky.
test.each(["current", "classic-dark"] as const)(
    "%s Home notice badge contrasts strongly with its cutout border and accent",
    (id) => {
        const skin = APP_SKINS[id];
        const badge = parseColor(skin.home.noticeBadge);
        const border = parseColor(skin.home.noticeBadgeBorder);
        expect(badge.alpha).toBe(1);
        expect(border.alpha).toBe(1);
        expect(contrastRatio(badge.rgb, border.rgb)).toBeGreaterThanOrEqual(
            4.5,
        );
        expect(
            deltaE(badge.rgb, parseColor(skin.accent).rgb),
        ).toBeGreaterThanOrEqual(30);
    },
);
