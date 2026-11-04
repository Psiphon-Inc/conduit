import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
    Easing,
    type SharedValue,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, G, RadialGradient, Stop } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { type HomeOrbPaint } from "@/src/appearance/appSkins";
import { useHighlightTarget } from "@/src/components/guidedFlow";
import { HomeOrbLights } from "@/src/components/home/orb/HomeOrbLights";
import {
    HOME_ORB_CIRCLES,
    HOME_ORB_GLOW_EXTENT,
    HOME_ORB_GLOW_STOPS,
    HOME_ORB_HIGHLIGHT,
    HOME_ORB_RING_END,
    HOME_ORB_RING_RADIUS,
    type HomeOrbPlacement,
    homeOrbScale,
    homeOrbStageHeight,
    placeHomeOrb,
} from "@/src/components/home/orb/homeOrbGeometry";
import {
    type HomeOrb,
    type HomeOrbFocusTarget,
    type HomeOrbSlot,
} from "@/src/components/home/orb/homeOrbSemantics";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";

/** Off ↔ live paint transition (Reduce Motion 150 ms). */
export const HOME_ORB_TRANSITION_MS = 600;
export const HOME_ORB_REDUCED_TRANSITION_MS = 150;
/** Easter-egg shine on tap: 160 ms rise + 340 ms fall. */
export const HOME_ORB_SHINE_MS = 500;

/** Stable test IDs; the centre keeps the long-standing `orb-primary`. */
export const HOME_ORB_TEST_ID: Readonly<Record<HomeOrbSlot, string>> = {
    centre: "orb-primary",
    left: "home-orb-left",
    pool: "home-orb-pool",
};

const FLOAT_PERIOD_MS: Readonly<Record<HomeOrbSlot, number>> = {
    centre: 7000,
    left: 5600,
    pool: 6400,
};
const FLOAT_AMPLITUDE = 3;

/** Per-orb motion shared by the orb visuals and their tap targets. */
export interface HomeOrbSlotMotion {
    /** Idle float, −1…1 (driven by the visual layer). */
    readonly float: SharedValue<number>;
    /** Tap shine, 0…1 (driven by the target layer). */
    readonly shine: SharedValue<number>;
}
export type HomeOrbMotion = Readonly<Record<HomeOrbSlot, HomeOrbSlotMotion>>;

/**
 * Motion shared by `HomeOrbs layer="scene"` (the fixed visuals behind the
 * scrolling cards) and `layer="targets"` (the tap targets inside the cards'
 * scroll content), so a target floats with its orb and its tap shines it.
 */
export function useHomeOrbMotion(): HomeOrbMotion {
    const centreFloat = useSharedValue(0);
    const centreShine = useSharedValue(0);
    const leftFloat = useSharedValue(0);
    const leftShine = useSharedValue(0);
    const poolFloat = useSharedValue(0);
    const poolShine = useSharedValue(0);
    return React.useMemo(
        () => ({
            centre: { float: centreFloat, shine: centreShine },
            left: { float: leftFloat, shine: leftShine },
            pool: { float: poolFloat, shine: poolShine },
        }),
        [centreFloat, centreShine, leftFloat, leftShine, poolFloat, poolShine],
    );
}

/**
 * Home orb composition (Figma `Orbs` `1406:20497`): three peach orbs with
 * a soft white glow; bright when their station is live, dim outlines when off
 * (600 ms). What each orb stands for comes from `homeOrbSemantics`. Each
 * connected peer is one of 2.5's connection lights flying into its orb
 * (`HomeOrbLights`, behind the bodies). Tapping a
 * station orb shines and asks Home to focus that station's card; nothing
 * toggles and no modal opens. Discrete component so a later highlight target
 * can attach to it; no Orb line here.
 *
 * `layer` splits the composition: Home draws the
 * `scene` (visuals, no touch) as a fixed layer behind its scrolling cards,
 * so the glow is never clipped and nothing re-renders on scroll, and the
 * `targets` (the orb buttons) inside the cards' scroll content, kept over
 * the fixed orbs, so cards scrolled over an orb also cover its button.
 * Both layers must share one `useHomeOrbMotion()`. `both` (default) stacks
 * them in one stage.
 */
export function HomeOrbs({
    orbs,
    width,
    active = true,
    frozen = false,
    onFocusStation,
    layer = "both",
    motion,
    onTurnOn,
}: {
    readonly orbs: readonly HomeOrb[];
    /** Stage width (the Home content width). */
    readonly width: number;
    /** Idle motion runs only while Home is focused. */
    readonly active?: boolean;
    /** Deterministic stills for the visual lab: no idle motion. */
    readonly frozen?: boolean;
    readonly onFocusStation: (target: HomeOrbFocusTarget) => void;
    readonly layer?: "both" | "scene" | "targets";
    /** Shared between a separate scene and targets; owned here otherwise. */
    readonly motion?: HomeOrbMotion;
    /**
     * This Device decision: while the This Device orb is
     * off, tapping it turns the station on instead of focusing its card.
     */
    readonly onTurnOn?: () => void;
}) {
    const ownMotion = useHomeOrbMotion();
    const shared = motion ?? ownMotion;
    const scale = homeOrbScale(width);
    const height = homeOrbStageHeight(scale);
    const scene = layer !== "targets";
    const targets = layer !== "scene";
    const floats = React.useMemo(
        () => ({
            centre: shared.centre.float,
            left: shared.left.float,
            pool: shared.pool.float,
        }),
        [shared],
    );
    return (
        <View
            testID={scene ? "home-orbs" : "home-orb-targets"}
            pointerEvents={scene && !targets ? "none" : "box-none"}
            style={{ width, height }}
        >
            {scene ? (
                <HomeOrbLights
                    orbs={orbs}
                    width={width}
                    motion={active && !frozen}
                    frozen={frozen}
                    floats={floats}
                    floatAmplitude={FLOAT_AMPLITUDE * scale}
                    orbTestIds={HOME_ORB_TEST_ID}
                />
            ) : null}
            {scene
                ? orbs.map((orb) => (
                      <HomeOrbVisual
                          key={orb.slot}
                          orb={orb}
                          placement={placeHomeOrb(orb.slot, width)}
                          scale={scale}
                          motion={active && !frozen}
                          float={shared[orb.slot].float}
                          shine={shared[orb.slot].shine}
                      />
                  ))
                : null}
            {targets
                ? orbs.map((orb) => (
                      <HomeOrbTarget
                          key={orb.slot}
                          orb={orb}
                          placement={placeHomeOrb(orb.slot, width)}
                          scale={scale}
                          float={shared[orb.slot].float}
                          shine={shared[orb.slot].shine}
                          onFocusStation={onFocusStation}
                          onTurnOn={onTurnOn}
                      />
                  ))
                : null}
        </View>
    );
}

function useSvgId(prefix: string): string {
    const id = React.useId().replace(/[^a-zA-Z0-9]/g, "");
    return `${prefix}${id}`;
}

function useFloatStyle(float: SharedValue<number>, scale: number) {
    return useAnimatedStyle(() => ({
        transform: [{ translateY: float.value * FLOAT_AMPLITUDE * scale }],
    }));
}

/** Orb paint, glow and shine; never a touch target. */
function HomeOrbVisual({
    orb,
    placement,
    scale,
    motion,
    float,
    shine,
}: {
    readonly orb: HomeOrb;
    readonly placement: HomeOrbPlacement;
    readonly scale: number;
    readonly motion: boolean;
    readonly float: SharedValue<number>;
    readonly shine: SharedValue<number>;
}) {
    const { skin } = useAppAppearance();
    const paint = skin.home.orb;
    const reducedMotion = useReducedMotionPreference();
    const live = useSharedValue(orb.live ? 1 : 0);
    const idle = motion && !reducedMotion && orb.live;
    const { left, top, radius } = placement;

    React.useEffect(() => {
        live.value = withTiming(orb.live ? 1 : 0, {
            duration: reducedMotion
                ? HOME_ORB_REDUCED_TRANSITION_MS
                : HOME_ORB_TRANSITION_MS,
            easing: Easing.inOut(Easing.quad),
        });
    }, [live, orb.live, reducedMotion]);

    React.useEffect(() => {
        if (!idle) {
            cancelAnimation(float);
            float.value = withTiming(0, { duration: 300 });
            return;
        }
        const half = FLOAT_PERIOD_MS[orb.slot] / 2;
        float.value = withSequence(
            withTiming(-1, {
                duration: half / 2,
                easing: Easing.out(Easing.sin),
            }),
            withRepeat(
                withTiming(1, {
                    duration: half,
                    easing: Easing.inOut(Easing.sin),
                }),
                -1,
                true,
            ),
        );
        return () => cancelAnimation(float);
    }, [float, idle, orb.slot]);

    const floatStyle = useFloatStyle(float, scale);
    const offRatio = paint.glowOffOpacity / paint.glowLiveOpacity;
    const glowStyle = useAnimatedStyle(() => ({
        opacity: offRatio + (1 - offRatio) * live.value,
    }));
    const liveStyle = useAnimatedStyle(() => ({ opacity: live.value }));
    const offStyle = useAnimatedStyle(() => ({ opacity: 1 - live.value }));
    // Reduce Motion: an opacity flash only, no bloom scale.
    const shineStyle = useAnimatedStyle(() => ({
        opacity: shine.value,
        transform: [{ scale: reducedMotion ? 1 : 0.92 + 0.12 * shine.value }],
    }));

    const size = radius * 2;
    const glowSize = (radius + HOME_ORB_GLOW_EXTENT * scale) * 2;
    const glowInset = -HOME_ORB_GLOW_EXTENT * scale;
    // Home tour step 1 spotlights the fixed main orb (the visual,
    // not its scrolling button).
    const tourTarget = useHighlightTarget(
        orb.slot === "centre" ? HOME_TOUR_TARGET_IDS.orb : null,
    );

    return (
        <Animated.View
            pointerEvents="none"
            style={[
                { position: "absolute", left, top, width: size, height: size },
                floatStyle,
            ]}
        >
            {/* Measurement anchor: fills the orb and floats with it, without
                wrapping (or changing) the orb's layers. */}
            <View
                ref={tourTarget.ref}
                onLayout={tourTarget.onLayout}
                collapsable={false}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
            />
            <Animated.View
                style={[
                    {
                        position: "absolute",
                        left: glowInset,
                        top: glowInset,
                        width: glowSize,
                        height: glowSize,
                    },
                    glowStyle,
                ]}
            >
                <OrbGlow
                    size={glowSize}
                    radius={radius}
                    scale={scale}
                    paint={paint}
                />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, offStyle]}>
                <OrbBody radius={radius} paint={paint} live={false} />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, liveStyle]}>
                <OrbBody radius={radius} paint={paint} live />
            </Animated.View>
            <View style={StyleSheet.absoluteFill}>
                <OrbHighlight radius={radius} paint={paint} />
            </View>
            <Animated.View
                style={[
                    {
                        position: "absolute",
                        left: glowInset,
                        top: glowInset,
                        width: glowSize,
                        height: glowSize,
                        opacity: 0,
                    },
                    shineStyle,
                ]}
            >
                <OrbShine size={glowSize} radius={radius} paint={paint} />
            </Animated.View>
        </Animated.View>
    );
}

/**
 * The orb's button (station orbs) or inert test anchor (decorative orbs),
 * floating with its visual. Hover/focus paint is drawn here, over the orb.
 */
function HomeOrbTarget({
    orb,
    placement,
    scale,
    float,
    shine,
    onFocusStation,
    onTurnOn,
}: {
    readonly orb: HomeOrb;
    readonly placement: HomeOrbPlacement;
    readonly scale: number;
    readonly float: SharedValue<number>;
    readonly shine: SharedValue<number>;
    readonly onFocusStation: (target: HomeOrbFocusTarget) => void;
    readonly onTurnOn?: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const paint = skin.home.orb;
    const reducedMotion = useReducedMotionPreference();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        paint.focusRing,
    );
    const floatStyle = useFloatStyle(float, scale);
    const { left, top, radius } = placement;
    const size = radius * 2;

    const focus = orb.focus;
    // The off This Device orb turns the station on; live, it shines and
    // focuses its card as before.
    const turnOn =
        onTurnOn && orb.role === "this-device" && !orb.live ? onTurnOn : null;
    const onPress = focus
        ? () => {
              shine.value = reducedMotion
                  ? withSequence(
                        withTiming(0.3, { duration: 60 }),
                        withTiming(0, { duration: 90 }),
                    )
                  : withSequence(
                        withTiming(1, {
                            duration: 160,
                            easing: Easing.out(Easing.quad),
                        }),
                        withTiming(0, {
                            duration: HOME_ORB_SHINE_MS - 160,
                            easing: Easing.in(Easing.quad),
                        }),
                    );
              if (turnOn) turnOn();
              else onFocusStation(focus);
          }
        : undefined;

    const state = t(
        orb.live ? "HOME_ORB_LIVE_I18N.string" : "HOME_ORB_OFF_I18N.string",
    );
    const cardName = (card: "this-device" | "cloud") =>
        t(
            card === "cloud"
                ? "HOME_CLOUD_I18N.string"
                : "HOME_THIS_DEVICE_I18N.string",
        );
    const label = !focus
        ? undefined
        : turnOn
          ? t("HOME_ORB_TURN_ON_ACCESSIBILITY_I18N.string")
          : orb.role === "personal-pool"
            ? t("HOME_ORB_POOL_ACCESSIBILITY_I18N.string", {
                  state,
                  connected: orb.connected,
                  station: cardName(focus.card),
              })
            : t("HOME_ORB_STATION_ACCESSIBILITY_I18N.string", {
                  station: cardName(focus.card),
                  state,
                  connected: orb.connected,
              });

    return (
        <Animated.View
            pointerEvents="box-none"
            style={[
                { position: "absolute", left, top, width: size, height: size },
                floatStyle,
            ]}
        >
            {focus ? (
                <Pressable
                    {...interaction}
                    testID={HOME_ORB_TEST_ID[orb.slot]}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityHint={
                        turnOn
                            ? t("HOME_TURN_ON_ACCESSIBILITY_HINT_I18N.string")
                            : undefined
                    }
                    onPress={onPress}
                    hitSlop={Math.max(0, (44 - size) / 2)}
                    style={[
                        StyleSheet.absoluteFill,
                        {
                            borderRadius: radius,
                            backgroundColor: hovered
                                ? paint.hover
                                : "transparent",
                        },
                        focusStyle,
                    ]}
                />
            ) : (
                <View
                    testID={HOME_ORB_TEST_ID[orb.slot]}
                    pointerEvents="none"
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                    style={StyleSheet.absoluteFill}
                />
            )}
        </Animated.View>
    );
}

/**
 * A still, live Home orb (glow, body and rim highlight in the skin's paint)
 * for illustrations: the onboarding art and Cloud setup's sign-in step. No
 * motion, no touch target, nothing for assistive technology. The glow keeps
 * the Home orb's proportions (its 175.75px orb is scale 1).
 */
export function HomeOrbStill({ radius }: { readonly radius: number }) {
    const { skin } = useAppAppearance();
    const paint = skin.home.orb;
    const scale = radius / HOME_ORB_CIRCLES.centre.r;
    const glowExtent = HOME_ORB_GLOW_EXTENT * scale;
    const glowSize = (radius + glowExtent) * 2;
    return (
        <View
            pointerEvents="none"
            style={{ width: radius * 2, height: radius * 2 }}
        >
            <View
                style={{
                    position: "absolute",
                    left: -glowExtent,
                    top: -glowExtent,
                    width: glowSize,
                    height: glowSize,
                }}
            >
                <OrbGlow
                    size={glowSize}
                    radius={radius}
                    scale={scale}
                    paint={paint}
                />
            </View>
            <View style={StyleSheet.absoluteFill}>
                <OrbBody radius={radius} paint={paint} live />
            </View>
            <View style={StyleSheet.absoluteFill}>
                <OrbHighlight radius={radius} paint={paint} />
            </View>
        </View>
    );
}

/**
 * `HomeOrbStill` as SVG shapes (glow, body, rim highlight) centred on
 * `cx`/`cy`, for illustrations that clip or layer the orb with other SVG
 * (the Welcome art's orb rising out of a tunnel). Same paint and
 * proportions; static.
 */
export function HomeOrbStillShapes({
    cx,
    cy,
    radius,
}: {
    readonly cx: number;
    readonly cy: number;
    readonly radius: number;
}) {
    const { skin } = useAppAppearance();
    const paint = skin.home.orb;
    const glowId = useSvgId("orbStillGlow");
    const bodyId = useSvgId("orbStillBody");
    const rimId = useSvgId("orbStillRim");
    const scale = radius / HOME_ORB_CIRCLES.centre.r;
    const outer = radius + HOME_ORB_GLOW_EXTENT * scale;
    return (
        <G>
            <Defs>
                <RadialGradient
                    id={glowId}
                    cx={cx}
                    cy={cy}
                    r={outer}
                    gradientUnits="userSpaceOnUse"
                >
                    {[
                        <Stop
                            key="inside"
                            offset={Math.max(0, (radius - 0.5) / outer)}
                            stopColor={paint.glow}
                            stopOpacity={0}
                        />,
                        ...HOME_ORB_GLOW_STOPS.map(([distance, strength]) => (
                            <Stop
                                key={distance}
                                offset={Math.min(
                                    1,
                                    (radius + distance * scale) / outer,
                                )}
                                stopColor={paint.glow}
                                stopOpacity={strength * paint.glowLiveOpacity}
                            />
                        )),
                    ]}
                </RadialGradient>
                <RadialGradient
                    id={bodyId}
                    cx={cx}
                    cy={cy}
                    r={radius * HOME_ORB_RING_RADIUS}
                    gradientUnits="userSpaceOnUse"
                >
                    <Stop
                        offset={paint.liveRingStart}
                        stopColor={paint.ring}
                        stopOpacity={0}
                    />
                    <Stop
                        offset={HOME_ORB_RING_END}
                        stopColor={paint.ring}
                        stopOpacity={1}
                    />
                </RadialGradient>
                <RadialGradient
                    id={rimId}
                    cx={cx + HOME_ORB_HIGHLIGHT.dx * radius}
                    cy={cy + HOME_ORB_HIGHLIGHT.dy * radius}
                    r={radius * HOME_ORB_HIGHLIGHT.radius}
                    gradientUnits="userSpaceOnUse"
                >
                    <Stop
                        offset={HOME_ORB_HIGHLIGHT.start}
                        stopColor={paint.highlight}
                        stopOpacity={0}
                    />
                    <Stop
                        offset={1}
                        stopColor={paint.highlight}
                        stopOpacity={1}
                    />
                </RadialGradient>
            </Defs>
            <Circle cx={cx} cy={cy} r={outer} fill={`url(#${glowId})`} />
            <Circle
                cx={cx}
                cy={cy}
                r={radius}
                fill={paint.body}
                fillOpacity={paint.bodyOpacity}
            />
            <Circle cx={cx} cy={cy} r={radius} fill={`url(#${bodyId})`} />
            <Circle
                cx={cx}
                cy={cy}
                r={radius}
                fill={`url(#${rimId})`}
                fillOpacity={paint.highlightOpacity}
            />
        </G>
    );
}

/** Live: base + peach radial from 32%; off: peach radial from 62% at 40%. */
function OrbBody({
    radius,
    paint,
    live,
}: {
    readonly radius: number;
    readonly paint: HomeOrbPaint;
    readonly live: boolean;
}) {
    const id = useSvgId(live ? "orbLive" : "orbOff");
    const size = radius * 2;
    return (
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
                <RadialGradient
                    id={id}
                    cx={radius}
                    cy={radius}
                    r={radius * HOME_ORB_RING_RADIUS}
                    gradientUnits="userSpaceOnUse"
                >
                    <Stop
                        offset={live ? paint.liveRingStart : paint.offRingStart}
                        stopColor={paint.ring}
                        stopOpacity={0}
                    />
                    <Stop
                        offset={HOME_ORB_RING_END}
                        stopColor={paint.ring}
                        stopOpacity={1}
                    />
                </RadialGradient>
            </Defs>
            {live ? (
                <Circle
                    cx={radius}
                    cy={radius}
                    r={radius}
                    fill={paint.body}
                    fillOpacity={paint.bodyOpacity}
                />
            ) : null}
            <Circle
                cx={radius}
                cy={radius}
                r={radius}
                fill={`url(#${id})`}
                fillOpacity={live ? 1 : paint.offRingOpacity}
            />
        </Svg>
    );
}

/** Lower-right rim highlight (Figma: white radial, 40%, “lighten”). */
function OrbHighlight({
    radius,
    paint,
}: {
    readonly radius: number;
    readonly paint: HomeOrbPaint;
}) {
    const id = useSvgId("orbRim");
    const size = radius * 2;
    return (
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
                <RadialGradient
                    id={id}
                    cx={radius + HOME_ORB_HIGHLIGHT.dx * radius}
                    cy={radius + HOME_ORB_HIGHLIGHT.dy * radius}
                    r={radius * HOME_ORB_HIGHLIGHT.radius}
                    gradientUnits="userSpaceOnUse"
                >
                    <Stop
                        offset={HOME_ORB_HIGHLIGHT.start}
                        stopColor={paint.highlight}
                        stopOpacity={0}
                    />
                    <Stop
                        offset={1}
                        stopColor={paint.highlight}
                        stopOpacity={1}
                    />
                </RadialGradient>
            </Defs>
            <Circle
                cx={radius}
                cy={radius}
                r={radius}
                fill={`url(#${id})`}
                fillOpacity={paint.highlightOpacity}
            />
        </Svg>
    );
}

/** Outer glow ring at live strength; the layer's opacity dims it when off. */
function OrbGlow({
    size,
    radius,
    scale,
    paint,
}: {
    readonly size: number;
    readonly radius: number;
    readonly scale: number;
    readonly paint: HomeOrbPaint;
}) {
    const id = useSvgId("orbGlow");
    const outer = size / 2;
    return (
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
                <RadialGradient
                    id={id}
                    cx={outer}
                    cy={outer}
                    r={outer}
                    gradientUnits="userSpaceOnUse"
                >
                    {[
                        <Stop
                            key="inside"
                            offset={Math.max(0, (radius - 0.5) / outer)}
                            stopColor={paint.glow}
                            stopOpacity={0}
                        />,
                        ...HOME_ORB_GLOW_STOPS.map(([distance, strength]) => (
                            <Stop
                                key={distance}
                                offset={Math.min(
                                    1,
                                    (radius + distance * scale) / outer,
                                )}
                                stopColor={paint.glow}
                                stopOpacity={strength * paint.glowLiveOpacity}
                            />
                        )),
                    ]}
                </RadialGradient>
            </Defs>
            <Circle cx={outer} cy={outer} r={outer} fill={`url(#${id})`} />
        </Svg>
    );
}

/** Tap shine: a bright bloom over the orb that fades out. */
function OrbShine({
    size,
    radius,
    paint,
}: {
    readonly size: number;
    readonly radius: number;
    readonly paint: HomeOrbPaint;
}) {
    const id = useSvgId("orbShine");
    const outer = size / 2;
    return (
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
                <RadialGradient
                    id={id}
                    cx={outer}
                    cy={outer}
                    r={outer}
                    gradientUnits="userSpaceOnUse"
                >
                    <Stop
                        offset={0}
                        stopColor={paint.shine}
                        stopOpacity={0.7}
                    />
                    <Stop
                        offset={radius / outer}
                        stopColor={paint.shine}
                        stopOpacity={0.4}
                    />
                    <Stop offset={1} stopColor={paint.shine} stopOpacity={0} />
                </RadialGradient>
            </Defs>
            <Circle cx={outer} cy={outer} r={outer} fill={`url(#${id})`} />
        </Svg>
    );
}
