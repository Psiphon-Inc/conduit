import React from "react";
import { useTranslation } from "react-i18next";
import {
    type AccessibilityActionEvent,
    type GestureResponderEvent,
    Platform,
    Pressable,
    StyleSheet,
    View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
    Easing,
    type SharedValue,
    cancelAnimation,
    useAnimatedProps,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, G, RadialGradient, Stop } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { type HomeOrbPaint } from "@/src/appearance/appSkins";
import {
    useHighlightTarget,
    useHighlightTargetActivation,
} from "@/src/components/guidedFlow";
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
import {
    STATION_HOLD_MS,
    playStationHoldCompleteHaptic,
} from "@/src/components/home/stationHold";
import { useScreenReaderEnabled } from "@/src/components/home/useScreenReaderEnabled";
import { useStationSwitchKeyHold } from "@/src/components/home/useStationSwitchKeyHold";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import { useAnchoredHint } from "@/src/components/ui/AnchoredHint";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";

/** Off ↔ live paint transition (Reduce Motion 150 ms). */
export const HOME_ORB_TRANSITION_MS = 600;
export const HOME_ORB_REDUCED_TRANSITION_MS = 150;
/** Easter-egg shine on tap: 160 ms rise + 340 ms fall. */
export const HOME_ORB_SHINE_MS = 500;
/** The held orb shrinks to this scale (Reduce Motion: it doesn't). */
export const HOME_ORB_HELD_SCALE = 0.95;
const HOLD_SHRINK_MS = 180;
/** Finger travel that cancels an orb hold (the scroll view takes over). */
export const HOME_ORB_HOLD_MAX_DISTANCE = 12;
/** Hold ring: gap outside the orb's edge, and stroke width. */
export const HOME_ORB_HOLD_RING_GAP = 6;
export const HOME_ORB_HOLD_RING_WIDTH = 4;
/** One outward radar ripple while a live station waits for its first peer. */
export const HOME_ORB_RIPPLE_MS = 3200;
/** How far the ripple grows, as a multiple of the orb's radius. */
export const HOME_ORB_RIPPLE_SCALE = 1.7;
/** Reduce Motion: a still halo this far out instead of the ripple. */
export const HOME_ORB_HALO_SCALE = 1.18;
/** Ripple phase shown in deterministic stills (visual lab). */
const RIPPLE_STILL_PHASE = 0.35;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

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
    /** Held for turn-off, 0…1: the visual shrinks (driven by the target). */
    readonly press: SharedValue<number>;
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
    const centrePress = useSharedValue(0);
    const leftFloat = useSharedValue(0);
    const leftShine = useSharedValue(0);
    const leftPress = useSharedValue(0);
    const poolFloat = useSharedValue(0);
    const poolShine = useSharedValue(0);
    const poolPress = useSharedValue(0);
    return React.useMemo(
        () => ({
            centre: {
                float: centreFloat,
                shine: centreShine,
                press: centrePress,
            },
            left: { float: leftFloat, shine: leftShine, press: leftPress },
            pool: { float: poolFloat, shine: poolShine, press: poolPress },
        }),
        [
            centreFloat,
            centreShine,
            centrePress,
            leftFloat,
            leftShine,
            leftPress,
            poolFloat,
            poolShine,
            poolPress,
        ],
    );
}

/**
 * Home orb composition (Figma `Orbs` `1406:20497`): three peach orbs with
 * a soft white glow; bright when their station is live, dim outlines when off
 * (600 ms). What each orb stands for comes from `homeOrbSemantics`. Each
 * connected peer is one of 2.5's connection lights flying into its orb
 * (`HomeOrbLights`, behind the bodies). Tapping a
 * station orb shines and asks Home to focus that station's card; no modal
 * opens. The off This Device orb turns the station on (`onTurnOn`); live,
 * holding it for `STATION_HOLD_MS` turns it off (`onTurnOff`), with a ring
 * filling around it, and a tap also shows “Hold to turn off” above it. While
 * it waits for its first peer it sends out a slow radar ripple.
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
    onTurnOff,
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
    /**
     * While the This Device orb is live, holding it turns the station off
     * (same owner and hold time as the header switch).
     */
    readonly onTurnOff?: () => void;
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
                          press={shared[orb.slot].press}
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
                          press={shared[orb.slot].press}
                          onFocusStation={onFocusStation}
                          onTurnOn={onTurnOn}
                          onTurnOff={onTurnOff}
                          active={active}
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
    press,
}: {
    readonly orb: HomeOrb;
    readonly placement: HomeOrbPlacement;
    readonly scale: number;
    readonly motion: boolean;
    readonly float: SharedValue<number>;
    readonly shine: SharedValue<number>;
    readonly press: SharedValue<number>;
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

    // Floats, and shrinks a little while held for turn-off.
    const floatStyle = useAnimatedStyle(() => ({
        transform: [
            { translateY: float.value * FLOAT_AMPLITUDE * scale },
            { scale: 1 - (1 - HOME_ORB_HELD_SCALE) * press.value },
        ],
    }));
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
        <>
            {/* Measurement anchor: the orb's resting place, outside the
                float and hold transforms, so the spotlight is centred on the
                orb wherever it is in its bob when measured. */}
            {orb.slot === "centre" ? (
                <View
                    ref={tourTarget.ref}
                    onLayout={tourTarget.onLayout}
                    collapsable={false}
                    pointerEvents="none"
                    style={{
                        position: "absolute",
                        left,
                        top,
                        width: size,
                        height: size,
                    }}
                />
            ) : null}
            <Animated.View
                pointerEvents="none"
                style={[
                    {
                        position: "absolute",
                        left,
                        top,
                        width: size,
                        height: size,
                    },
                    floatStyle,
                ]}
            >
                {orb.waiting ? (
                    <OrbRipple
                        radius={radius}
                        color={paint.glow}
                        motion={motion}
                        reducedMotion={reducedMotion}
                        testID={`${HOME_ORB_TEST_ID[orb.slot]}-ripple`}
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
        </>
    );
}

/**
 * While a live station waits for its first peer: a ring that leaves the orb's
 * edge and fades as it grows, every `HOME_ORB_RIPPLE_MS` (radar). Reduce
 * Motion: a still halo just outside the orb. Without idle motion (visual-lab
 * stills, Home not focused) it holds one frame of the ripple.
 */
function OrbRipple({
    radius,
    color,
    motion,
    reducedMotion,
    testID,
}: {
    readonly radius: number;
    readonly color: string;
    readonly motion: boolean;
    readonly reducedMotion: boolean;
    readonly testID: string;
}) {
    const phase = useSharedValue(RIPPLE_STILL_PHASE);
    const animate = motion && !reducedMotion;
    React.useEffect(() => {
        if (!animate) {
            cancelAnimation(phase);
            phase.value = RIPPLE_STILL_PHASE;
            return;
        }
        phase.value = 0;
        phase.value = withRepeat(
            withTiming(1, {
                duration: HOME_ORB_RIPPLE_MS,
                easing: Easing.out(Easing.quad),
            }),
            -1,
            false,
        );
        return () => cancelAnimation(phase);
    }, [animate, phase]);
    const rippleStyle = useAnimatedStyle(() =>
        reducedMotion
            ? {
                  opacity: 0.5,
                  transform: [{ scale: HOME_ORB_HALO_SCALE }],
              }
            : {
                  opacity: 0.55 * (1 - phase.value),
                  transform: [
                      {
                          scale: 1 + (HOME_ORB_RIPPLE_SCALE - 1) * phase.value,
                      },
                  ],
              },
    );
    return (
        <Animated.View
            testID={testID}
            pointerEvents="none"
            style={[
                {
                    position: "absolute",
                    left: 0,
                    top: 0,
                    width: radius * 2,
                    height: radius * 2,
                    borderRadius: radius,
                    borderWidth: 2,
                    borderColor: color,
                },
                rippleStyle,
            ]}
        />
    );
}

/**
 * Web: the orb's hold gesture captures the pointer, so the release of a hold
 * slid off the orb still clicks it. A pointer click (`detail` > 0) outside
 * the button and its hit slop is that release, no tap; keyboard and
 * assistive-technology clicks carry no position and always count.
 */
function webReleaseOutside(
    event: GestureResponderEvent | undefined,
    button: unknown,
    slop: number,
): boolean {
    const click = event?.nativeEvent as unknown as
        | { detail?: number; clientX?: number; clientY?: number }
        | undefined;
    const element = button as {
        getBoundingClientRect?: () => {
            left: number;
            top: number;
            right: number;
            bottom: number;
        };
    } | null;
    if (
        !click?.detail ||
        click.clientX == null ||
        click.clientY == null ||
        !element?.getBoundingClientRect
    )
        return false;
    const box = element.getBoundingClientRect();
    return (
        click.clientX < box.left - slop ||
        click.clientX > box.right + slop ||
        click.clientY < box.top - slop ||
        click.clientY > box.bottom + slop
    );
}

/**
 * The orb's button (station orbs) or inert test anchor (decorative orbs),
 * floating with its visual. Hover/focus paint is drawn here, over the orb.
 *
 * The live This Device orb (with `onTurnOff`) also turns the station off by
 * holding it: an RNGH long press (`STATION_HOLD_MS`, the switch's hold) that
 * fails when the finger travels, so a drag that starts on the orb still
 * scrolls Home (the scroll view's native gesture cancels it too). While
 * held, a ring fills around the orb and the orb shrinks a little (Reduce
 * Motion: the ring shows full at once, no shrink); completion plays the
 * switch's haptic. Releasing early is a tap: it shines, shows “Hold to turn
 * off” above the orb and focuses the card; a hold slid off the orb is no
 * tap (`webReleaseOutside` on web). Web keyboard: holding Enter/Space
 * works the same way (`useStationSwitchKeyHold`). Screen readers: activate
 * focuses the card; a “Turn off” custom action (and Android's long-press
 * action, TalkBack's double-tap and hold) turns the station off.
 */
function HomeOrbTarget({
    orb,
    placement,
    scale,
    float,
    shine,
    press,
    onFocusStation,
    onTurnOn,
    onTurnOff,
    active,
}: {
    readonly orb: HomeOrb;
    readonly placement: HomeOrbPlacement;
    readonly scale: number;
    readonly float: SharedValue<number>;
    readonly shine: SharedValue<number>;
    readonly press: SharedValue<number>;
    readonly onFocusStation: (target: HomeOrbFocusTarget) => void;
    readonly onTurnOn?: () => void;
    readonly onTurnOff?: () => void;
    /**
     * Home is focused and the app in the foreground. While not, no hold can
     * start or complete, and one in progress is dropped.
     */
    readonly active: boolean;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const paint = skin.home.orb;
    const reducedMotion = useReducedMotionPreference();
    const screenReader = useScreenReaderEnabled();
    const { showHint } = useAnchoredHint();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        paint.focusRing,
    );
    const floatStyle = useFloatStyle(float, scale);
    const { left, top, radius } = placement;
    const size = radius * 2;
    const testID = HOME_ORB_TEST_ID[orb.slot];
    const buttonRef = React.useRef<View>(null);

    const focus = orb.focus;
    // Home tour step 1 spotlights the main orb. Using it moves the tour on:
    // turning the station on, focusing its card, or a completed hold to turn
    // off. Asking for a hold is not a use by itself (and its hint doesn't
    // show during the tour: `HomeAnchoredHintProvider`).
    const tourActivated = useHighlightTargetActivation(
        orb.slot === "centre" ? HOME_TOUR_TARGET_IDS.orb : null,
    );
    // The off This Device orb turns the station on; live, it shines and
    // focuses its card as before, and a hold turns it off.
    const turnOn =
        onTurnOn && orb.role === "this-device" && !orb.live ? onTurnOn : null;
    const holdEnabled =
        onTurnOff != null && orb.role === "this-device" && orb.live;

    const shineOnce = () => {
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
    };
    /** A tap (or a hold released early): shine, then turn on or focus. */
    const tap = (withHint: boolean) => {
        if (!focus) return;
        shineOnce();
        if (turnOn) {
            turnOn();
            tourActivated();
            return;
        }
        if (withHint && holdEnabled)
            showHint({
                anchor: buttonRef.current,
                message: t("HOME_HOLD_TO_TURN_OFF_I18N.string"),
                placement: "above",
                testID: `${testID}-hint`,
            });
        onFocusStation(focus);
        tourActivated();
    };

    // Hold to turn off.
    const ring = useSharedValue(0);
    /**
     * The current pointer gesture's hold already turned the station off, so
     * its release (if the button still gets one, as on web) is no tap. Reset
     * when the next touch begins: on native the completed long press cancels
     * the button's touch, so that release may never arrive.
     */
    const holdCompleted = React.useRef(false);
    const activeRef = React.useRef(active);
    activeRef.current = active;
    /**
     * Hold generations: each hold that starts takes the next number as
     * `pendingHold`; only the pending hold may complete. Going inactive
     * (blur, background) or leaving the live state clears it, so a hold it
     * interrupted can never complete, even once Home is active again: that
     * takes a fresh hold.
     */
    const holdGeneration = React.useRef(0);
    const pendingHold = React.useRef<number | null>(null);
    /** A screen-reader activate just ran (the platform may add a press). */
    const activatedAt = React.useRef(0);
    const latestTurnOff = React.useRef(onTurnOff);
    latestTurnOff.current = onTurnOff;
    const beginHold = () => {
        holdCompleted.current = false;
        // No hold starts while Home is inactive.
        if (!activeRef.current) return;
        pendingHold.current = ++holdGeneration.current;
        cancelAnimation(ring);
        if (reducedMotion) {
            ring.value = 1;
            return;
        }
        ring.value = 0;
        ring.value = withTiming(1, {
            duration: STATION_HOLD_MS,
            easing: Easing.linear,
        });
        press.value = withTiming(1, { duration: HOLD_SHRINK_MS });
    };
    /** The ring and the shrink go back; the hold (if any) is over. */
    const endHold = () => {
        pendingHold.current = null;
        cancelAnimation(ring);
        ring.value = 0;
        press.value = reducedMotion
            ? 0
            : withTiming(0, { duration: HOLD_SHRINK_MS });
    };
    /** A completed hold (or the screen reader's “Turn off”) turns off. */
    const turnOff = () => {
        endHold();
        playStationHoldCompleteHaptic();
        latestTurnOff.current?.();
        // A use of the spotlit orb, once per hold: the release that follows
        // is no tap (`holdCompleted`), and an interrupted hold never gets
        // here.
        tourActivated();
    };
    /** A hold ran its full time (pointer: RNGH activation; keyboard: timer). */
    const completeHold = (pointer: boolean) => {
        // Only the pending hold of an active Home: not one that inactivity
        // interrupted, nor one that never started.
        if (
            pendingHold.current === null ||
            pendingHold.current !== holdGeneration.current ||
            !activeRef.current
        ) {
            endHold();
            return;
        }
        if (pointer) holdCompleted.current = true;
        turnOff();
    };
    /** Invalidates any hold in progress, touch or key. */
    const interruptHolds = () => {
        holdGeneration.current += 1;
        keyHold.cancel();
        endHold();
    };
    const handlers = React.useRef({
        beginHold,
        endHold,
        completeHold,
        interruptHolds,
    });
    const keyHold = useStationSwitchKeyHold({
        value: holdEnabled,
        // No key hold starts while Home is inactive.
        disabled: !holdEnabled || !active,
        holdMs: STATION_HOLD_MS,
        onStart: beginHold,
        onCancel: endHold,
        // The key press that follows is ignored through `keyDriven()`.
        onComplete: () => completeHold(false),
        onHint: () => tap(true),
        onTurnOn: () => turnOn?.(),
    });
    handlers.current = { beginHold, endHold, completeHold, interruptHolds };
    const holdGesture = React.useMemo(
        () =>
            Gesture.LongPress()
                .enabled(holdEnabled && !screenReader && active)
                .minDuration(STATION_HOLD_MS)
                .maxDistance(HOME_ORB_HOLD_MAX_DISTANCE)
                .shouldCancelWhenOutside(true)
                // Rare, discrete callbacks; the ring itself animates on the
                // UI thread.
                .runOnJS(true)
                .onBegin(() => handlers.current.beginHold())
                .onStart(() => handlers.current.completeHold(true))
                .onFinalize(() => handlers.current.endHold()),
        [holdEnabled, screenReader, active],
    );
    // Leaving the live state mid-hold (e.g. the station stopped elsewhere),
    // or Home going inactive, interrupts any hold and drops the ring.
    React.useEffect(() => {
        if (!holdEnabled || !active) handlers.current.interruptHolds();
    }, [holdEnabled, active]);

    const hitSlop = Math.max(0, (44 - size) / 2);
    const onPress = focus
        ? (event?: GestureResponderEvent) => {
              if (holdCompleted.current) {
                  holdCompleted.current = false;
                  return;
              }
              if (
                  Platform.OS === "web" &&
                  webReleaseOutside(event, buttonRef.current, hitSlop)
              )
                  return;
              if (keyHold.keyDriven()) return;
              if (Date.now() - activatedAt.current < 600) return;
              tap(!screenReader);
          }
        : undefined;

    const ringRadius =
        radius + HOME_ORB_HOLD_RING_GAP + HOME_ORB_HOLD_RING_WIDTH / 2;
    const ringSize = (ringRadius + HOME_ORB_HOLD_RING_WIDTH) * 2;
    const circumference = 2 * Math.PI * ringRadius;
    const ringProps = useAnimatedProps(() => ({
        strokeDashoffset: circumference * (1 - ring.value),
    }));
    const ringStyle = useAnimatedStyle(() => ({
        opacity: ring.value > 0 ? 1 : 0,
    }));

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
    const turnOffAction = t("HOME_ORB_TURN_OFF_ACTION_I18N.string");
    // With a screen reader: TalkBack's double-tap and hold reaches us as the
    // long-press action (Android only); VoiceOver users pick the named
    // custom action. Without one (and on web): hold.
    const holdHint = !screenReader
        ? t("HOME_HOLD_TO_TURN_OFF_I18N.string")
        : Platform.OS === "android"
          ? t("HOME_ORB_DOUBLE_TAP_AND_HOLD_TO_TURN_OFF_I18N.string")
          : t("HOME_ORB_TURN_OFF_ACTION_HINT_I18N.string", {
                action: turnOffAction,
            });
    const hint = turnOn
        ? t("HOME_TURN_ON_ACCESSIBILITY_HINT_I18N.string")
        : holdEnabled
          ? holdHint
          : undefined;
    const holdAccessibility = holdEnabled
        ? {
              accessibilityActions: [
                  { name: "activate" },
                  // Android only: TalkBack's double-tap and hold.
                  ...(Platform.OS === "android" ? [{ name: "longpress" }] : []),
                  { name: "turnOff", label: turnOffAction },
              ],
              onAccessibilityAction: (event: AccessibilityActionEvent) => {
                  const action = event.nativeEvent.actionName;
                  if (action === "activate") {
                      activatedAt.current = Date.now();
                      tap(false);
                  } else if (
                      action === "turnOff" ||
                      (action === "longpress" && Platform.OS === "android")
                  ) {
                      activatedAt.current = Date.now();
                      turnOff();
                  }
              },
          }
        : null;

    return (
        <Animated.View
            pointerEvents="box-none"
            style={[
                { position: "absolute", left, top, width: size, height: size },
                floatStyle,
            ]}
        >
            {holdEnabled ? (
                <Animated.View
                    testID={`${testID}-hold-ring`}
                    pointerEvents="none"
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                    style={[
                        {
                            position: "absolute",
                            left: radius - ringSize / 2,
                            top: radius - ringSize / 2,
                            width: ringSize,
                            height: ringSize,
                        },
                        ringStyle,
                    ]}
                >
                    <Svg
                        width={ringSize}
                        height={ringSize}
                        viewBox={`0 0 ${ringSize} ${ringSize}`}
                    >
                        <Circle
                            cx={ringSize / 2}
                            cy={ringSize / 2}
                            r={ringRadius}
                            fill="none"
                            stroke={paint.focusRing}
                            strokeOpacity={0.3}
                            strokeWidth={HOME_ORB_HOLD_RING_WIDTH}
                        />
                        <AnimatedCircle
                            testID={`${testID}-hold-progress`}
                            cx={ringSize / 2}
                            cy={ringSize / 2}
                            r={ringRadius}
                            fill="none"
                            stroke={paint.focusRing}
                            strokeWidth={HOME_ORB_HOLD_RING_WIDTH}
                            strokeLinecap="round"
                            strokeDasharray={`${circumference} ${circumference}`}
                            // Starts at 12 o'clock and fills clockwise.
                            transform={`rotate(-90 ${ringSize / 2} ${ringSize / 2})`}
                            animatedProps={ringProps}
                        />
                    </Svg>
                </Animated.View>
            ) : null}
            {focus ? (
                <GestureDetector gesture={holdGesture}>
                    <Pressable
                        {...interaction}
                        ref={buttonRef}
                        testID={testID}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityHint={hint}
                        {...holdAccessibility}
                        // A new touch: whatever an earlier gesture's hold
                        // did, this one starts fresh (also while off).
                        onPressIn={() => {
                            holdCompleted.current = false;
                        }}
                        onPress={onPress}
                        {...(Platform.OS === "web" && holdEnabled
                            ? { onKeyDown: keyHold.onKeyDown }
                            : null)}
                        hitSlop={hitSlop}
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
                </GestureDetector>
            ) : (
                <View
                    testID={testID}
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
