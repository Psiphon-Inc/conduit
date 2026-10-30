import { z } from "zod";

import { hexToRgbChannels } from "@/src/common/colorUtils";
import { palette } from "@/src/styles";

/** Stable skin IDs stored independently of account or tunnel state. */
export const AppSkinIdSchema = z.enum(["current", "classic-dark"]);

/** A skin choice is independent of the orb scene's evolution level. */
export type AppSkinId = z.infer<typeof AppSkinIdSchema>;

/** One paint endpoint of the existing seven-second sign-in hero pulse. */
export interface SkinHeroPulsePaint {
    readonly gradient: readonly [string, string];
    readonly glowColor: string;
    readonly glowAlpha: number;
    readonly innerShadow: string;
}

/**
 * Home orb layers (Figma `Orbs`): live = `body` base + `ring` radial from
 * `liveRingStart`; off = `ring` radial from `offRingStart` at `offRingOpacity`
 * with no base (dim outline). Rim `highlight` and outer `glow` in both states.
 */
export interface HomeOrbPaint {
    readonly body: string;
    readonly bodyOpacity: number;
    readonly ring: string;
    readonly liveRingStart: number;
    readonly offRingStart: number;
    readonly offRingOpacity: number;
    readonly highlight: string;
    readonly highlightOpacity: number;
    readonly glow: string;
    readonly glowLiveOpacity: number;
    readonly glowOffOpacity: number;
    /** Easter-egg tap shine. */
    readonly shine: string;
    /** Web hover wash (8%). */
    readonly hover: string;
    readonly focusRing: string;
}

/** Paint shared by app surfaces and the native/SVG renderer. */
export interface AppSkinTokens {
    readonly id: AppSkinId;
    readonly labelKey: string;
    readonly navigationMode: "default" | "dark";
    readonly background: string;
    readonly surface: string;
    readonly text: string;
    readonly mutedText: string;
    readonly accent: string;
    readonly border: string;
    readonly subtleBorder: string;
    readonly dropdown: {
        readonly surface: string;
        readonly gradient: readonly [string, string];
    };
    readonly segmentedControl: {
        /** Legacy pill paint (hosted chart-mode/plan buttons), not the shared primitive. */
        readonly selectedSurface: string;
        readonly idleSurface: string;
        readonly groupSurface: string;
        /** connected glass track for `SegmentedControl` (Figma `1492:8748`). */
        readonly trackSurface: string;
        readonly trackBorder: string;
        readonly thumbSurface: string;
        readonly thumbShadow: string;
        readonly selectedText: string;
        readonly idleText: string;
        readonly disabledText: string;
        readonly hoverSurface: string;
    };
    /**
     * Dashboard chart and legend paint. Personal/Public line colours are
     * the named legend roles; text roles are opaque.
     */
    readonly chart: {
        readonly personal: string;
        readonly public: string;
        readonly personalOrb: string;
        readonly publicOrb: string;
        readonly orbCenter: string;
        readonly gridline: string;
        readonly axisText: string;
        readonly emptySurface: string;
        /** Text action inside the panel that replaces the chart (“Go to Home”). */
        readonly emptyAction: string;
    };
    readonly chartNoticeButton: {
        readonly surface: string;
        readonly text: string;
    };
    /**
     * Figma `surface/skeleton` (, primitive `1181:90`): loading
     * placeholder paint. `color` is opaque; `opacity` is the token alpha,
     * applied as view opacity so the pulse can raise it (to 1.6×).
     */
    readonly skeleton: {
        readonly color: string;
        readonly opacity: number;
    };
    readonly navigationDivider: string;
    readonly disabledPrimarySurface: string;
    readonly bottomNav: {
        /**
         * Nav pill glass fill. Light is Figma's `#FFFFFF` 40% (Home
         * `1453:6103`, `Conduit Nav Bar 3`); decision “match
         * Figma exactly” with an APCA nav-label exception (`app-appearance.md`).
         */
        readonly surface: string;
        /** Ryve (OAT) button glass fill: Figma `ryve-button` 30% on light. */
        readonly oatSurface: string;
        /** Pill / Ryve backdrop blur, CSS px = Figma ÷ 2 (20 → 10, 8 → 4). */
        readonly blurCssPx: number;
        readonly oatBlurCssPx: number;
        readonly opaqueSurface: string;
        /** Unselected tab icon + label. */
        readonly idle: string;
        /**
         * Selected tab icon + label. There is no selection pill (2.6 device
         * review): selection is this colour, distinct from `idle` by ΔE ≥ 15,
         * plus `aria-selected`/`accessibilityState.selected`.
         */
        readonly active: string;
        /**
         * OAT seed tint. The OAT button is an action, not a tab, so it keeps
         * the pre-review glyph colour instead of the unselected-tab grey.
         */
        readonly seed: string;
        readonly hover: string;
        readonly pressed: string;
        readonly focusGap: string;
        readonly border: readonly [string, string, string];
    };
    /**
     * Home paint. Every text role is opaque (no text opacity) and was
     * chosen for APCA Lc ≥ 75 on the composited card/glass over the sky
     * gradient (`visual/verify-home.mjs` measures actual pixels).
     */
    readonly home: {
        readonly logo: string;
        readonly text: string;
        readonly secondaryText: string;
        /**
         * Glass card fill (2.6.0 , decision): every card —
         * Home feed/station/Personal Pairing/Cloud CTA, Dashboard, Settings,
         * Account, Personal Pairing page, Station name, Quiet hours. Light is
         * Figma's `#FFFFFF` 40% (`1406:20720`, `1485:11163`, `1406:20731`,
         * `1427:9449`) without the 28px background blur. Cards carry the
         * `glassCardMarker` (APCA floor, `app-appearance.md`).
         */
        readonly cardSurface: string;
        /**
         * Card backdrop blur as a CSS `blur()` length in px (= Gaussian σ in
         * dp), i.e. **Figma's BACKGROUND_BLUR value ÷ 2**: Figma `28` exports
         * `backdrop-blur-[14px]` (Home `1453:6103`). Do not re-map it to the
         * Figma number. Web uses it verbatim; Android derives a density-
         * correct expo-blur radius from it (`androidBlurProps`, `blurMapping.ts`). Drawn
         * under the unchanged `cardSurface` fill. 0 = no blur (Classic Dark:
         * its 95% fill would hide it). Kill switch:
         * `CARD_BACKDROP_BLUR_ENABLED` (`GlassCardBlur.tsx`).
         */
        readonly cardBackdropBlurCssPx: number;
        readonly cardBorder: string;
        readonly tileSurface: string;
        readonly divider: string;
        readonly capacityTrack: string;
        readonly capacityFill: string;
        readonly sliderTrack: string;
        readonly sliderFill: string;
        readonly sliderThumb: string;
        readonly switchSurface: string;
        readonly switchBorder: string;
        readonly switchTrackOff: string;
        readonly switchTrackOn: string;
        readonly switchThumb: string;
        /** Outline-button hover wash (was also the Home CTA card fill). */
        readonly homeCardSurface: string;
        /**
         * Raised non-card surface: header control hover (PP button, LIVE/OFF
         * pill) and the stats sync row. The pre-card fill.
         */
        readonly raisedSurface: string;
        readonly actionPrimary: string;
        readonly onActionPrimary: string;
        readonly outlineBorder: string;
        readonly outlineSurface: string;
        readonly modalSurface: string;
        readonly scrim: string;
        readonly errorText: string;
        /**
         * Call-to-action highlight for text that asks the user to act (the
         * unnamed “Sharing from” row). The onboarding/tour accent family
         * (`onboarding.dotActive`/`calloutCounter`): purple on Classic Light,
         * the light blue tint on Classic Dark; APCA ≥ 75 on both skins' card
         * and modal surfaces.
         */
        readonly attention: string;
        /**
         * Home sky (Figma `1406:20720`/`1406:20719`): bottom → top stops
         * at `skyLocations` (0 = bottom). Same sky live and off.
         */
        readonly sky: readonly [string, string, string];
        readonly skyLocations: readonly [number, number, number];
        /** Home orb paint (Figma `Orbs` `1406:20497`/`1406:20449`). */
        readonly orb: HomeOrbPaint;
    };
    readonly switchActiveTrack: string;
    readonly selectedBackground: string;
    readonly action: string;
    readonly strongSurface: string;
    readonly statusBar: "light" | "dark";
    readonly systemBackground: string;
    readonly labBackground: string;
    readonly sharedSurface: string;
    readonly controlSurface: string;
    readonly panelSurface: string;
    readonly statusSurface: string;
    readonly metricsText: string;
    readonly aliasPlaceholder: string;
    readonly setupButtons: {
        readonly selectedPlanSurface: string;
        readonly selectedPlanShadow: string;
        readonly disabledSurface: string;
        readonly primarySurface: string;
        readonly secondarySurface: string;
        readonly gradientSurface: string;
        readonly gradient: readonly [string, string];
        readonly rewardsGradient: readonly [string, string];
    };
    readonly accountButtons: {
        readonly disabledPrimary: string;
        readonly disabledDanger: string;
        readonly disabledSecondary: string;
        readonly primary: string;
        readonly secondary: string;
        readonly dangerConfirmationSurface: string;
    };
    readonly hero: {
        readonly bandColors: readonly [string, string, ...string[]];
        readonly bandPositions: readonly [number, number, ...number[]];
        readonly pulseVariants: readonly [
            SkinHeroPulsePaint,
            SkinHeroPulsePaint,
        ];
    };
    readonly onboardingOrb: {
        readonly center: string;
        readonly outer: string;
        readonly topLeftShadow: string;
        readonly bottomRightShadow: string;
    };
    /**
     * first launch (Figma S1 `1469:6624`, tour `1535:20622`): the two
     * full-screen onboarding pages and the Home tour's scrim, spotlight ring
     * and callout. Text roles are opaque; dark is derived from the Classic
     * Dark Home tokens (not drawn in Figma).
     */
    readonly firstRun: {
        /** Wash over the Home sky behind the onboarding pages. */
        readonly pageVeil: string;
        readonly illustrationSurface: string;
        readonly illustrationBorder: string;
        readonly bodySurface: string;
        readonly bodyBorder: string;
        readonly dotActive: string;
        readonly dotIdle: string;
        readonly tourScrim: string;
        readonly tourRing: string;
        readonly tourRingGlow: string;
        readonly calloutSurface: string;
        /**
         * The callout where it can't blur what is behind it (native, where
         * a backdrop blur inside Home would capture itself, and Reduce
         * Transparency): the 86% glass composited over the scrimmed sky.
         */
        readonly calloutOpaqueSurface: string;
        readonly calloutBorder: string;
        readonly calloutShadow: string;
        readonly calloutCounter: string;
        readonly calloutText: string;
        /**
         * The 2.5 Welcome / explanation animations (`components/canvas`):
         * chain pieces, the gradient bands and the phone frame. Light keeps
         * the 2.5 paint; dark uses the Classic Dark orb colours.
         */
        readonly scene: {
            readonly chainFill: string;
            readonly chainDetail: string;
            readonly bandLeft: readonly [string, string];
            readonly bandRight: readonly [string, string];
            /** Phone frame gradient, bottom → top. */
            readonly phoneFrame: readonly [string, string];
        };
    };
    readonly miniOrb: {
        readonly cycleColors: readonly [string, string, string, string, string];
        readonly topLeftShadow: string;
        readonly idleBottomRightShadow: string;
        readonly activeBottomRightShadow: string;
        readonly rim: string;
    };
    /**
     * Sub-page backdrop (Settings and its sub-pages, Account, Personal
     * Pairing, Dashboard, Appearance crossfade), drawn bottom → top at
     * `screenGradientLocations` (0 = bottom) by `ScreenGradient`. Light is
     * Figma's Home sky under a uniform 40% white veil (`1406:20860`,
     * `1485:11151`, `1427:9534`, `1453:6048`, `1463:6645`, `1440:8584`).
     */
    readonly screenGradient: readonly [string, string, string];
    readonly screenGradientLocations: readonly [number, number, number];
    readonly skyGradients: readonly [string, string, string][];
    readonly orb: {
        /** Pastel evolution tables remain the original renderer compatibility profile. */
        readonly sceneProfile: "pastel" | "cold-rim";
        readonly center: string;
        readonly blue: string;
        readonly purple: string;
        readonly deepBlue: string;
        readonly deepPurple: string;
        readonly rim: string;
        readonly light: string;
        readonly particle: string;
    };
}

/** Light Home sky (Figma `1406:20720`/`1406:20719`), bottom → top. */
const LIGHT_SKY: readonly [string, string, string] = [
    "#F59F86",
    "#BB89AD",
    "#9C81C9",
];
const LIGHT_SKY_LOCATIONS: readonly [number, number, number] = [
    0.08435, 0.47045, 0.78815,
];

/**
 * Figma's light sub-pages fill the frame with the Home sky plus a SOLID
 * `#FFFFFF` layer at 40%. A uniform veil commutes with linear interpolation,
 * so the backdrop is the sky's own stops each mixed 40% with white.
 */
const SUB_PAGE_WHITE_VEIL = 0.4;

/** Opaque `#rrggbb` of `hex` seen through a white layer of opacity `veil`. */
function veilWithWhite(hex: string, veil: number): string {
    const { r, g, b } = hexToRgbChannels(hex);
    return `#${[r, g, b]
        .map((channel) =>
            Math.round(channel + (255 - channel) * veil)
                .toString(16)
                .padStart(2, "0"),
        )
        .join("")
        .toUpperCase()}`;
}

const classicOrbColors = {
    center: "#000000",
    blue: "#3b7a96",
    purple: "#5d4264",
    deepBlue: "#23495a",
    deepPurple: "#2e2132",
    rim: "#c4d7df",
    light: "#c4d7df",
    particle: "rgba(196,215,223,0.3)",
};

/** Current paint is preserved verbatim; Classic Dark recalls the 2025 orb. */
export const APP_SKINS: {
    readonly [Id in AppSkinId]: AppSkinTokens & { readonly id: Id };
} = {
    current: {
        id: "current",
        labelKey: "SKIN_CURRENT_I18N.string",
        navigationMode: "default",
        background: palette.white,
        surface: "#FFFFFF",
        text: palette.black,
        mutedText: palette.midGrey,
        accent: palette.purple,
        border: "rgba(0, 0, 0, 0.12)",
        subtleBorder: palette.thinPurple,
        dropdown: {
            surface: "rgba(157, 129, 201, 0.12)",
            gradient: [
                "rgba(255, 255, 255, 0.94)",
                "rgba(157, 129, 201, 0.52)",
            ],
        },
        segmentedControl: {
            selectedSurface: palette.selectedPurple,
            idleSurface: "rgba(25, 18, 36, 0.08)",
            groupSurface: "rgba(25, 18, 36, 0.06)",
            trackSurface: "rgba(255,255,255,0.45)",
            trackBorder: "#FFFFFF",
            thumbSurface: "#FFFFFF",
            thumbShadow: "rgba(0,0,0,0.12)",
            selectedText: "#1A0F30",
            idleText: "#1A0F30",
            disabledText: "#6E6382",
            hoverSurface: "rgba(126,92,184,0.08)",
        },
        chart: {
            personal: "#4E3677",
            public: "#C2522E",
            personalOrb: "#9C81C9",
            publicOrb: "#F5A086",
            orbCenter: "rgba(255,255,255,0.95)",
            gridline: "rgba(26,15,48,0.12)",
            axisText: "#1A0F30",
            emptySurface: "rgba(255,255,255,0.6)",
            emptyAction: "#4E3677",
        },
        chartNoticeButton: {
            surface: "rgba(255, 255, 255, 0.78)",
            text: palette.midGrey,
        },
        skeleton: {
            color: "#191224",
            opacity: 0.08,
        },
        navigationDivider: palette.thinPurple,
        disabledPrimarySurface: "#C8BAE1",
        bottomNav: {
            // 2.6 device review: no selection pill. The selected tab is the
            // accent purple, unselected tabs a dark grey (ΔE 38 apart).
            // : the glass is
            // Figma's 40% white (was 0.88 for Lc 75 over anything beneath);
            // labels keep ≥ 55 over the backdrops/cards the nav rests on and
            // fall to ≈ 30 over dark content scrolling beneath — the
            // approved nav-label exception. Both stay ≥ 75 on the opaque
            // (reduced transparency) surface.
            surface: "rgba(255,255,255,0.4)",
            oatSurface: "rgba(255,255,255,0.3)",
            blurCssPx: 10,
            oatBlurCssPx: 4,
            opaqueSurface: "#F0E9F7",
            idle: "#45434A",
            active: "#4E3677",
            seed: "#1A0F30",
            hover: "rgba(126,92,184,0.08)",
            pressed: "rgba(126,92,184,0.12)",
            focusGap: palette.white,
            border: [
                "#FFFFFF",
                "rgba(255,255,255,0.15)",
                "rgba(255,255,255,0.4)",
            ],
        },
        home: {
            logo: "#000000",
            text: "#1A0F30",
            secondaryText: "#1A0F30",
            cardSurface: "rgba(255,255,255,0.4)",
            cardBackdropBlurCssPx: 14,
            cardBorder: "#FFFFFF",
            tileSurface: "rgba(47,32,71,0.05)",
            divider: "rgba(47,32,71,0.12)",
            capacityTrack: "rgba(78,54,119,0.15)",
            capacityFill: "#4E3677",
            sliderTrack: "#4E3677",
            sliderFill: "#9C81C9",
            sliderThumb: "#FFFFFF",
            switchSurface: "rgba(255,255,255,0.72)",
            switchBorder: "#FFFFFF",
            switchTrackOff: "rgba(78,54,119,0.25)",
            switchTrackOn: "#F59F86",
            switchThumb: "#FFFFFF",
            homeCardSurface: "rgba(255,255,255,0.9)",
            raisedSurface: "rgba(255,255,255,0.72)",
            actionPrimary: "#4E3677",
            onActionPrimary: "#FFFFFF",
            outlineBorder: "#4E3677",
            outlineSurface: "rgba(255,255,255,0.35)",
            modalSurface: "rgba(255,255,255,0.96)",
            scrim: "rgba(26,15,48,0.24)",
            errorText: "#6B0F0F",
            attention: "#4E3677",
            sky: LIGHT_SKY,
            skyLocations: LIGHT_SKY_LOCATIONS,
            orb: {
                body: "#FFFFFF",
                bodyOpacity: 0.6,
                ring: "#F59F86",
                liveRingStart: 0.3173,
                offRingStart: 0.6194,
                offRingOpacity: 0.4,
                highlight: "#FFFFFF",
                highlightOpacity: 0.4,
                glow: "#FFFFFF",
                glowLiveOpacity: 0.32,
                glowOffOpacity: 0.15,
                shine: "#FFFFFF",
                hover: "rgba(255,255,255,0.08)",
                focusRing: "#FFFFFF",
            },
        },
        switchActiveTrack: palette.purple,
        selectedBackground: "rgba(126, 92, 184, 0.16)",
        action: palette.purple,
        strongSurface: palette.black,
        statusBar: "dark",
        systemBackground: palette.black,
        labBackground: palette.black,
        sharedSurface: palette.white,
        controlSurface: "rgba(255, 255, 255, 0.35)",
        panelSurface: "rgba(255, 255, 255, 0.42)",
        statusSurface: palette.whiteHighlight,
        metricsText: "rgba(35, 30, 40, 0.78)",
        // Fallback name on glass over the light sub-page backdrop: Lc ≥ 75.
        aliasPlaceholder: "#583B68",
        setupButtons: {
            selectedPlanSurface: "#7E5CB8",
            selectedPlanShadow: "#7E5CB8",
            disabledSurface: palette.fadedMauve,
            primarySurface: palette.purpleTint3,
            secondarySurface: palette.white,
            gradientSurface: palette.transparent,
            gradient: ["#7E5CB8", "rgba(156, 129, 201, 0.69)"],
            rewardsGradient: ["#A475E3", "rgba(156, 129, 201, 0.69)"],
        },
        accountButtons: {
            disabledPrimary: palette.fadedMauve,
            disabledDanger: palette.redTint5,
            disabledSecondary: palette.fadedMauve,
            primary: palette.purple,
            secondary: palette.white,
            dangerConfirmationSurface: palette.redTint5,
        },
        hero: {
            bandColors: [
                "rgba(219,211,236,0)",
                "rgba(187,174,227,0.18)",
                "rgba(161,143,212,0.42)",
                "rgba(136, 99, 189, 1)",
                "rgba(136, 99, 189, 1)",
                "rgba(161,143,212,0.42)",
                "rgba(187,174,227,0.18)",
                "rgba(219,211,236,0)",
            ],
            bandPositions: [0, 0.16, 0.25, 0.4, 0.6, 0.75, 0.84, 1],
            pulseVariants: [
                {
                    gradient: ["#8E77C3", "#EFA48D"],
                    glowColor: "#FFFFFF",
                    glowAlpha: 0.5,
                    innerShadow: "rgba(246,198,185,0.72)",
                },
                {
                    gradient: ["#9C85CD", "#F2B09A"],
                    glowColor: "#FFFFFF",
                    glowAlpha: 0.68,
                    innerShadow: "rgba(234,182,168,0.88)",
                },
            ],
        },
        onboardingOrb: {
            center: palette.fadedMauve,
            outer: palette.purple,
            topLeftShadow: palette.mauve,
            bottomRightShadow: palette.peach,
        },
        firstRun: {
            pageVeil: "rgba(255,255,255,0.4)",
            illustrationSurface: "rgba(255,255,255,0.35)",
            illustrationBorder: "#FFFFFF",
            bodySurface: "rgba(255,255,255,0.4)",
            bodyBorder: "#FFFFFF",
            dotActive: "#4E3677",
            dotIdle: "rgba(78,54,119,0.3)",
            // Figma: #1A0F30 at 60%; ring 1.5px white 95% + 18px white glow.
            tourScrim: "rgba(26,15,48,0.6)",
            tourRing: "rgba(255,255,255,0.95)",
            tourRingGlow: "rgba(255,255,255,0.55)",
            calloutSurface: "rgba(255,255,255,0.86)",
            calloutOpaqueSurface: "#E8E5ED",
            calloutBorder: "rgba(255,255,255,0.9)",
            calloutShadow: "rgba(0,0,0,0.18)",
            calloutCounter: "#4E3677",
            calloutText: "#1A0F30",
            scene: {
                chainFill: palette.white,
                chainDetail: palette.purple,
                bandLeft: [palette.white, palette.deepMauve],
                bandRight: [palette.white, palette.peach],
                phoneFrame: [palette.purple, palette.mauve],
            },
        },
        miniOrb: {
            cycleColors: [
                palette.deepMauve,
                palette.peach,
                palette.fadedMauve,
                palette.mauve,
                palette.fadedMauve,
            ],
            topLeftShadow: palette.mauve,
            idleBottomRightShadow: palette.peachyMauve,
            activeBottomRightShadow: palette.peach,
            rim: palette.deepMauve,
        },
        // #F9C5B6 / #D6B8CE / #C4B3DF (appSkins.test.ts).
        screenGradient: [
            veilWithWhite(LIGHT_SKY[0], SUB_PAGE_WHITE_VEIL),
            veilWithWhite(LIGHT_SKY[1], SUB_PAGE_WHITE_VEIL),
            veilWithWhite(LIGHT_SKY[2], SUB_PAGE_WHITE_VEIL),
        ],
        screenGradientLocations: LIGHT_SKY_LOCATIONS,
        skyGradients: [
            [palette.mauve, palette.fadedMauve, palette.white],
            [palette.peach, palette.mauve, palette.fadedMauve],
            ["#F59F86", "#BB89AD", "#B3D4FF"],
            ["#F59F86", "#BB89AD", "#9C81C9"],
        ],
        orb: {
            sceneProfile: "pastel",
            center: palette.white,
            blue: palette.peachyMauve,
            purple: palette.peach,
            deepBlue: palette.deepMauve,
            deepPurple: palette.purple,
            rim: palette.fadedMauve,
            light: palette.peach,
            particle: "rgba(255,222,205,0.2)",
        },
    },
    "classic-dark": {
        id: "classic-dark",
        labelKey: "SKIN_CLASSIC_DARK_I18N.string",
        navigationMode: "dark",
        background: "#000000",
        surface: "#10161c",
        text: "#E0E0E0",
        mutedText: "#c4d7df",
        accent: "#9dbcca",
        border: "rgba(196,215,223,0.24)",
        subtleBorder: "rgba(196,215,223,0.24)",
        dropdown: {
            surface: "#10161c",
            gradient: ["#10161c", classicOrbColors.deepBlue],
        },
        segmentedControl: {
            selectedSurface: classicOrbColors.deepBlue,
            idleSurface: "#10161c",
            groupSurface: "#10161c",
            trackSurface: "rgba(16,22,28,0.6)",
            trackBorder: "rgba(196,215,223,0.4)",
            thumbSurface: "#F1F8FC",
            thumbShadow: "rgba(0,0,0,0.4)",
            selectedText: "#10161C",
            idleText: "#F1F8FC",
            disabledText: "#7F939C",
            hoverSurface: "rgba(157,188,202,0.08)",
        },
        chart: {
            personal: "#B9A3E3",
            public: "#F0906E",
            personalOrb: "#9C81C9",
            publicOrb: "#F5A086",
            orbCenter: "rgba(241,248,252,0.9)",
            gridline: "rgba(196,215,223,0.16)",
            axisText: "#F1F8FC",
            emptySurface: "rgba(196,215,223,0.08)",
            emptyAction: "#F1F8FC",
        },
        chartNoticeButton: {
            surface: classicOrbColors.deepBlue,
            text: classicOrbColors.rim,
        },
        skeleton: {
            color: "#C4D7DF",
            opacity: 0.24,
        },
        navigationDivider: "rgba(196,215,223,0.24)",
        disabledPrimarySurface: "#34434E",
        bottomNav: {
            surface: "rgba(16,22,28,0.8)",
            oatSurface: "rgba(16,22,28,0.7)",
            blurCssPx: 10,
            oatBlurCssPx: 4,
            opaqueSurface: "#182630",
            // No selection pill: the selected tab is a light accent tint,
            // unselected tabs a muted light grey (ΔE 18; both Lc ≥ 75).
            idle: "#D4D4D4",
            active: "#C0E9FF",
            seed: "#C4D7DF",
            hover: "rgba(157,188,202,0.08)",
            pressed: "rgba(157,188,202,0.12)",
            focusGap: palette.white,
            border: [
                "#C4D7DF",
                "rgba(196,215,223,0.15)",
                "rgba(196,215,223,0.4)",
            ],
        },
        home: {
            logo: "#FFFFFF",
            text: "#F1F8FC",
            secondaryText: classicOrbColors.rim,
            // 0.95 (was 0.86, now as homeCardSurface): Home's cards scroll
            // over the fixed, bright orbs, and rim text on a tile must keep
            // Lc ≥ 75 even over the orb's white body (appSkins.test.ts).
            cardSurface: "rgba(16,22,28,0.95)",
            cardBackdropBlurCssPx: 0,
            cardBorder: "rgba(196,215,223,0.24)",
            tileSurface: "rgba(196,215,223,0.08)",
            divider: "rgba(196,215,223,0.16)",
            capacityTrack: "rgba(196,215,223,0.18)",
            capacityFill: "#9DBCCA",
            sliderTrack: "#34434E",
            sliderFill: "#9DBCCA",
            sliderThumb: "#F1F8FC",
            switchSurface: "rgba(16,22,28,0.86)",
            switchBorder: "rgba(196,215,223,0.4)",
            switchTrackOff: "rgba(196,215,223,0.25)",
            switchTrackOn: "#9DBCCA",
            switchThumb: "#F1F8FC",
            homeCardSurface: "rgba(16,22,28,0.95)",
            raisedSurface: "rgba(16,22,28,0.95)",
            actionPrimary: classicOrbColors.deepBlue,
            onActionPrimary: "#F1F8FC",
            outlineBorder: "#9DBCCA",
            outlineSurface: "rgba(16,22,28,0.6)",
            modalSurface: "rgba(16,22,28,0.96)",
            scrim: "rgba(26,15,48,0.24)",
            errorText: "#FFC9C2",
            attention: "#C0E9FF",
            // Dark equivalent of the purple → peach sky in the cold-rim palette.
            sky: ["#2E2132", "#141826", "#0B0F14"],
            skyLocations: [0.08435, 0.47045, 0.78815],
            orb: {
                body: "#C4D7DF",
                bodyOpacity: 0.22,
                ring: "#9DBCCA",
                liveRingStart: 0.3173,
                offRingStart: 0.6194,
                offRingOpacity: 0.4,
                highlight: "#F1F8FC",
                highlightOpacity: 0.5,
                glow: "#9DBCCA",
                glowLiveOpacity: 0.3,
                glowOffOpacity: 0.1,
                shine: "#F1F8FC",
                hover: "rgba(241,248,252,0.08)",
                focusRing: "#F1F8FC",
            },
        },
        switchActiveTrack: "#9dbcca",
        selectedBackground: "#23495a",
        action: "#23495a",
        strongSurface: "#23495a",
        statusBar: "light",
        systemBackground: "#000000",
        labBackground: classicOrbColors.center,
        sharedSurface: "#10161c",
        controlSurface: "#10161c",
        panelSurface: "#10161c",
        statusSurface: "#10161c",
        metricsText: classicOrbColors.rim,
        // F5: the secondary text token (#A0A0A0 measured Lc 50 on the
        // Personal Pairing card); Lc ≈ 79 on the dark glass.
        aliasPlaceholder: classicOrbColors.rim,
        setupButtons: {
            selectedPlanSurface: classicOrbColors.deepBlue,
            selectedPlanShadow: classicOrbColors.deepBlue,
            disabledSurface: "#10161c",
            primarySurface: "#10161c",
            secondarySurface: "#10161c",
            gradientSurface: "#10161c",
            gradient: [classicOrbColors.deepBlue, classicOrbColors.deepPurple],
            rewardsGradient: [
                classicOrbColors.deepBlue,
                classicOrbColors.deepPurple,
            ],
        },
        accountButtons: {
            disabledPrimary: classicOrbColors.deepBlue,
            disabledDanger: "#10161c",
            disabledSecondary: "#10161c",
            primary: classicOrbColors.deepBlue,
            secondary: "#10161c",
            dangerConfirmationSurface: "#261719",
        },
        hero: {
            bandColors: [
                "#00000000",
                classicOrbColors.deepPurple,
                classicOrbColors.deepBlue,
                "#00000000",
            ],
            bandPositions: [0, 0.4, 0.6, 1],
            pulseVariants: [
                {
                    gradient: [
                        classicOrbColors.center,
                        classicOrbColors.deepBlue,
                    ],
                    glowColor: classicOrbColors.blue,
                    glowAlpha: 0.5 * 0.65,
                    innerShadow: classicOrbColors.purple,
                },
                {
                    gradient: [
                        classicOrbColors.center,
                        classicOrbColors.deepBlue,
                    ],
                    glowColor: classicOrbColors.blue,
                    glowAlpha: 0.68 * 0.65,
                    innerShadow: classicOrbColors.purple,
                },
            ],
        },
        onboardingOrb: {
            center: classicOrbColors.center,
            outer: classicOrbColors.deepBlue,
            topLeftShadow: classicOrbColors.blue,
            bottomRightShadow: classicOrbColors.purple,
        },
        firstRun: {
            pageVeil: "rgba(0,0,0,0)",
            illustrationSurface: "rgba(16,22,28,0.6)",
            illustrationBorder: "rgba(196,215,223,0.4)",
            // The Home card glass (`home.cardSurface`), so rim text stays opaque.
            bodySurface: "rgba(16,22,28,0.95)",
            bodyBorder: "rgba(196,215,223,0.24)",
            dotActive: "#C0E9FF",
            dotIdle: "rgba(196,215,223,0.3)",
            // #1A0F30 would lighten the near-black sky; a deeper neutral scrim
            // keeps the spotlight reading as a cut-out.
            tourScrim: "rgba(5,8,11,0.7)",
            tourRing: "rgba(241,248,252,0.95)",
            tourRingGlow: "rgba(157,188,202,0.5)",
            calloutSurface: "rgba(16,22,28,0.94)",
            calloutOpaqueSurface: "#10161C",
            calloutBorder: "rgba(196,215,223,0.4)",
            calloutShadow: "rgba(0,0,0,0.5)",
            calloutCounter: "#C0E9FF",
            calloutText: "#F1F8FC",
            scene: {
                chainFill: classicOrbColors.rim,
                chainDetail: classicOrbColors.deepBlue,
                bandLeft: ["rgba(16,22,28,0)", classicOrbColors.deepBlue],
                bandRight: ["rgba(16,22,28,0)", classicOrbColors.purple],
                phoneFrame: [classicOrbColors.blue, classicOrbColors.rim],
            },
        },
        miniOrb: {
            cycleColors: [
                classicOrbColors.center,
                classicOrbColors.deepBlue,
                classicOrbColors.deepPurple,
                classicOrbColors.blue,
                classicOrbColors.deepPurple,
            ],
            topLeftShadow: classicOrbColors.blue,
            idleBottomRightShadow: classicOrbColors.purple,
            activeBottomRightShadow: classicOrbColors.purple,
            rim: classicOrbColors.rim,
        },
        // No shipped Classic Dark sub-page frame in Figma: the 2.5 backdrop is
        // kept (its old fourth stop repeated the third, black to the top).
        screenGradient: ["#1b131e", "#0b181e", "#000000"],
        screenGradientLocations: [0.08, 0.19, 0.33],
        skyGradients: [
            ["#09060a", "#000000", "#000000"],
            ["#1b131e", "#0b181e", "#000000"],
            ["#0b181e", "#09060a", "#000000"],
            ["#2e2132", "#0b181e", "#000000"],
        ],
        orb: {
            sceneProfile: "cold-rim",
            ...classicOrbColors,
        },
    },
};

/** Unknown, missing and future skin IDs deliberately fall back to current paint. */
export function parseAppSkinPreference(value: unknown): AppSkinId {
    const parsed = AppSkinIdSchema.safeParse(value);
    return parsed.success ? parsed.data : "current";
}
