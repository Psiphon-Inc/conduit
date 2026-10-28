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
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { type HomeOrbPaint } from "@/src/appearance/appSkins";
import {
    HOME_ORB_CIRCLES,
    HOME_ORB_COMPOSITION,
    HOME_ORB_GLOW_EXTENT,
    HOME_ORB_GLOW_STOPS,
    HOME_ORB_HIGHLIGHT,
    HOME_ORB_RING_END,
    HOME_ORB_RING_RADIUS,
    homeOrbScale,
    homeOrbStageHeight,
} from "@/src/components/home/orb/homeOrbGeometry";
import {
    type HomeOrb,
    type HomeOrbFocusTarget,
    type HomeOrbSlot,
} from "@/src/components/home/orb/homeOrbSemantics";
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
const MARK_ORBIT_MS = 60000;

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

interface OrbPlacement {
    readonly left: number;
    readonly top: number;
    readonly radius: number;
}

function placeOrb(slot: HomeOrbSlot, width: number): OrbPlacement {
    const scale = homeOrbScale(width);
    const originX =
        width / 2 +
        HOME_ORB_COMPOSITION.centreOffsetX * scale -
        (HOME_ORB_COMPOSITION.width * scale) / 2;
    const circle = HOME_ORB_CIRCLES[slot];
    return {
        left: originX + (circle.cx - circle.r) * scale,
        top: HOME_ORB_COMPOSITION.topGap + (circle.cy - circle.r) * scale,
        radius: circle.r * scale,
    };
}

/**
 * Home orb composition (, Figma `Orbs` `1406:20497`): three peach orbs with
 * a soft white glow; bright when their station is live, dim outlines when off
 * (600 ms). What each orb stands for comes from `homeOrbSemantics`. Tapping a
 * station orb shines and asks Home to focus that station's card; nothing
 * toggles and no modal opens. Discrete component so a later highlight target
 * can attach to it; no Orb line here.
 *
 * `layer` splits the composition (2.6 device review): Home draws the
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
    return (
        <View
            testID={scene ? "home-orbs" : "home-orb-targets"}
            pointerEvents={scene && !targets ? "none" : "box-none"}
            style={{ width, height }}
        >
            {scene
                ? orbs.map((orb) => (
                      <HomeOrbVisual
                          key={orb.slot}
                          orb={orb}
                          placement={placeOrb(orb.slot, width)}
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
                          placement={placeOrb(orb.slot, width)}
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

/** Orb paint, glow, peer marks and shine; never a touch target. */
function HomeOrbVisual({
    orb,
    placement,
    scale,
    motion,
    float,
    shine,
}: {
    readonly orb: HomeOrb;
    readonly placement: OrbPlacement;
    readonly scale: number;
    readonly motion: boolean;
    readonly float: SharedValue<number>;
    readonly shine: SharedValue<number>;
}) {
    const { skin } = useAppAppearance();
    const paint = skin.home.orb;
    const reducedMotion = useReducedMotionPreference();
    const live = useSharedValue(orb.live ? 1 : 0);
    const orbit = useSharedValue(0);
    const idle = motion && !reducedMotion && orb.live;
    const hasMarks = orb.marks.public + orb.marks.personal > 0;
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

    React.useEffect(() => {
        if (!idle || !hasMarks) {
            cancelAnimation(orbit);
            return;
        }
        orbit.value = orbit.value % 360;
        orbit.value = withRepeat(
            withTiming(orbit.value + 360, {
                duration: MARK_ORBIT_MS,
                easing: Easing.linear,
            }),
            -1,
            false,
        );
        return () => cancelAnimation(orbit);
    }, [hasMarks, idle, orbit]);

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

    return (
        <Animated.View
            pointerEvents="none"
            style={[
                { position: "absolute", left, top, width: size, height: size },
                floatStyle,
            ]}
        >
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
            {hasMarks ? (
                <PeerMarks
                    orb={orb}
                    radius={radius}
                    scale={scale}
                    paint={paint}
                    orbit={orbit}
                />
            ) : null}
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
    readonly placement: OrbPlacement;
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

/** Real connected peers as small marks orbiting the orb (capped, personal first). */
function PeerMarks({
    orb,
    radius,
    scale,
    paint,
    orbit,
}: {
    readonly orb: HomeOrb;
    readonly radius: number;
    readonly scale: number;
    readonly paint: HomeOrbPaint;
    readonly orbit: SharedValue<number>;
}) {
    const orbitStyle = useAnimatedStyle(() => ({
        transform: [{ rotate: `${orbit.value}deg` }],
    }));
    const large = orb.slot === "centre";
    const orbitRadius = radius + (large ? 11 : 7) * scale;
    const dot = (large ? 2.75 : 2.25) * scale;
    const box = (orbitRadius + dot + 1) * 2;
    const total = orb.marks.personal + orb.marks.public;
    const marks = Array.from({ length: total }, (_, index) => {
        const angle = -Math.PI / 2 + (index * 2 * Math.PI) / total;
        return {
            key: index,
            personal: index < orb.marks.personal,
            x: box / 2 + orbitRadius * Math.cos(angle),
            y: box / 2 + orbitRadius * Math.sin(angle),
        };
    });
    return (
        <Animated.View
            testID={`${HOME_ORB_TEST_ID[orb.slot]}-marks`}
            pointerEvents="none"
            accessible={false}
            style={[
                {
                    position: "absolute",
                    left: radius - box / 2,
                    top: radius - box / 2,
                    width: box,
                    height: box,
                },
                orbitStyle,
            ]}
        >
            <Svg width={box} height={box} viewBox={`0 0 ${box} ${box}`}>
                {marks.map((mark) => (
                    <Circle
                        key={mark.key}
                        cx={mark.x}
                        cy={mark.y}
                        r={dot}
                        fill={
                            mark.personal
                                ? paint.peerPersonal
                                : paint.peerPublic
                        }
                        stroke={
                            mark.personal
                                ? paint.peerPersonalStroke
                                : paint.peerPublicStroke
                        }
                        strokeWidth={0.75}
                    />
                ))}
            </Svg>
        </Animated.View>
    );
}
