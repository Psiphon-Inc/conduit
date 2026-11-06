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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import React from "react";
import {
    AppState,
    BackHandler,
    Platform,
    StyleSheet,
    View,
    useWindowDimensions,
} from "react-native";
import {
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import { FadeView, WEB_FADE_IN } from "@/src/components/guidedFlow/FadeView";
import { GuidedCallout } from "@/src/components/guidedFlow/GuidedCallout";
import { SpotlightOverlay } from "@/src/components/guidedFlow/SpotlightOverlay";
import {
    GUIDED_FLOW_DEFAULT_CALLOUT_HEIGHT,
    GUIDED_FLOW_REDUCED_MOTION_MS,
    GUIDED_FLOW_TRANSITION_MS,
    type GuidedFlowLayout,
    calculateGuidedFlowLayout,
    guidedFlowBlockerSlabs,
} from "@/src/components/guidedFlow/geometry";
import { useGuidedFlowPresencePublisher } from "@/src/components/guidedFlow/presence";
import { useHighlightTargetRegistry } from "@/src/components/guidedFlow/targetRegistry";
import type {
    GuidedFlowActivation,
    GuidedFlowEndReason,
    GuidedFlowHandle,
    GuidedFlowPersistence,
    GuidedFlowStep,
} from "@/src/components/guidedFlow/types";
import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary";
import { useToastHold } from "@/src/components/ui/Toast";
import { webViewStyle } from "@/src/components/ui/webStyle";
import { useReducedMotionPreference } from "@/src/hooks";

/** Overlay fade when the flow ends (Reduce Motion: 150ms). */
const DISMISS_FADE_MS = 200;
const CALLOUT_HEIGHT_TOLERANCE = 1;

/**
 * How long a step's target may stay unregistered before the flow gives up.
 * Legitimate gaps (a measurement frame or two, a host scroll) are far
 * shorter; anything longer means the target id has no live view, and an
 * active flow must never sit invisibly over the screen.
 */
export const GUIDED_FLOW_PRESENT_TIMEOUT_MS = 4000;

/**
 * After an activation advanced the flow, targets measure again at once and
 * once more after this long: what the activation started (a card closing,
 * an orb's paint, a scroll) may move the next target without a layout event.
 */
export const GUIDED_FLOW_ACTIVATION_REMEASURE_MS = 300;

/**
 * A spotlight animation that hasn't reported its end this long after it
 * started (its report was lost, e.g. the app was in the background) is
 * snapped onto its target and treated as settled, so an interactive step's
 * hole can't stay closed.
 */
export const GUIDED_FLOW_SPOTLIGHT_SETTLE_TIMEOUT_MS =
    GUIDED_FLOW_TRANSITION_MS + 1000;

export interface GuidedFlowProps {
    flowId: string;
    steps: readonly GuidedFlowStep[];
    /** Absent: the flow presents whenever it is enabled (visual lab). */
    persistence?: GuidedFlowPersistence;
    /** The host screen is ready (focused, laid out). */
    enabled?: boolean;
    skipLabel: string;
    continueLabel: string;
    doneLabel: string;
    /** Step counter, e.g. “1 of 4”. */
    counterLabel: (current: number, total: number) => string;
    /**
     * Invoked synchronously each time the flow starts (first presentation or
     * `replay()`), before any target is measured: a host that must put its
     * screen in a known layout for the steps (close expanded cards, scroll
     * to the top) does it here, so the first measurement already sees it.
     */
    onWillStart?: () => void;
    /** Active while the flow runs, including while its targets measure. */
    onActiveChange?: (active: boolean) => void;
    /**
     * Invoked synchronously when the user advances, before the flow
     * re-renders with the incoming step: a host that must move the step's
     * target (scroll it into view) starts here and calls `remeasure()`.
     */
    onStepWillChange?: (step: GuidedFlowStep, index: number) => void;
    onStepChange?: (step: GuidedFlowStep, index: number) => void;
    /** Done (last step) or Skip / Back / Escape. Completion is persisted. */
    onEnd?: (reason: GuidedFlowEndReason) => void;
}

/**
 * Generic spotlight walkthrough, ported from Ryve's guided flow
 * (`client/src/guidedFlow`, see README there): steps spotlight views that
 * registered with `useHighlightTarget`; this component owns step navigation,
 * completion, replay, target readiness, input blocking and presentation.
 *
 * Conduit adaptations: paint from `skin.firstRun`; Skip on every
 * step but the last; Android Back and web Escape skip; Reduce Motion
 * replaces the iris with a 150ms crossfade; persistence failures never keep
 * the overlay up; presence reports the flow only while it is visible.
 *
 * Interactive steps (`GuidedFlowStep.interactive`): once the spotlight's
 * animation has ended (SpotlightOverlay reports it per generation; any
 * re-measure starts a new one) and the callout shows, blockers shaped to the
 * drawn hole replace the full-screen blocker (`guidedFlowBlockerSlabs`:
 * around the box, and stepped into its rounded corners), so touches and
 * clicks reach the target but never anything outside the visible hole (a
 * report that never comes is recovered by snapping the spotlight onto its
 * target, after `GUIDED_FLOW_SPOTLIGHT_SETTLE_TIMEOUT_MS` or on return to the
 * foreground). A
 * target reports its use (`useHighlightTargetActivation`); the first
 * activation per step advances the flow, or finishes it ("done") on the
 * last step, and later ones are ignored. While the hole moves or the flow
 * closes, everything is blocked again. Screen readers are unaffected: the
 * host stays hidden from them and the callout keeps focus.
 */
export const GuidedFlow = React.forwardRef<GuidedFlowHandle, GuidedFlowProps>(
    function GuidedFlow(
        {
            flowId,
            steps,
            persistence,
            enabled = true,
            skipLabel,
            continueLabel,
            doneLabel,
            counterLabel,
            onWillStart,
            onActiveChange,
            onStepWillChange,
            onStepChange,
            onEnd,
        },
        ref,
    ) {
        const window = useWindowDimensions();
        const insets = useSafeAreaInsets();
        const { skin } = useAppAppearance();
        const reducedMotion = useReducedMotionPreference();
        const {
            beginMeasurementSession,
            measurementSession: registryMeasurementSession,
            targets,
            remeasure,
            setActivationHandler,
        } = useHighlightTargetRegistry();
        const [stepIndex, setStepIndex] = React.useState(0);
        const [storageLoaded, setStorageLoaded] = React.useState(false);
        const [completed, setCompleted] = React.useState(true);
        const [closing, setClosing] = React.useState(false);
        const finishing = React.useRef(false);
        const [measurementSession, setMeasurementSession] = React.useState<
            number | null
        >(null);
        const step = steps[stepIndex];
        const calloutMeasurementKey = `${flowId}:${stepIndex}:${step?.id ?? ""}`;
        const [calloutMeasurement, setCalloutMeasurement] = React.useState({
            key: calloutMeasurementKey,
            height: GUIDED_FLOW_DEFAULT_CALLOUT_HEIGHT,
        });
        const calloutHeight =
            calloutMeasurement.key === calloutMeasurementKey
                ? calloutMeasurement.height
                : GUIDED_FLOW_DEFAULT_CALLOUT_HEIGHT;
        const currentCalloutMeasurementKey = React.useRef(
            calloutMeasurementKey,
        );
        currentCalloutMeasurementKey.current = calloutMeasurementKey;
        const loadGeneration = React.useRef(0);
        const lastLayoutRef = React.useRef<GuidedFlowLayout | null>(null);
        const active = enabled && storageLoaded && !completed && !!step;
        const log = React.useCallback(
            (message: string) => timedLog(`GuidedFlow:${flowId} ${message}`),
            [flowId],
        );

        React.useEffect(() => {
            if (!active) {
                lastLayoutRef.current = null;
            }
        }, [active]);

        React.useEffect(() => {
            const generation = loadGeneration.current + 1;
            loadGeneration.current = generation;
            setStorageLoaded(false);
            setCompleted(true);
            setClosing(false);
            finishing.current = false;
            setStepIndex(0);
            setMeasurementSession(null);

            if (!enabled) {
                setStorageLoaded(true);
                return;
            }

            const loadCompletion = persistence
                ? persistence.isComplete()
                : Promise.resolve(false);
            loadCompletion
                .then((isComplete) => {
                    if (loadGeneration.current === generation) {
                        setCompleted(isComplete);
                    }
                })
                .catch((error) => {
                    // Unreadable storage: stay out of the way (completed).
                    log(`completion read failed: ${toErrorString(error)}`);
                })
                .finally(() => {
                    if (loadGeneration.current === generation) {
                        setStorageLoaded(true);
                    }
                });
        }, [enabled, flowId, log, persistence]);

        // Counts starts, so an activation consumed in one run never blocks
        // the same step of the next.
        const run = React.useRef(0);
        React.useEffect(() => {
            if (active && measurementSession === null) {
                run.current += 1;
                // The host's layout reset renders in the same pass as the
                // new session; targets measure after it.
                onWillStart?.();
                setMeasurementSession(beginMeasurementSession());
            } else if (!active && measurementSession !== null) {
                setMeasurementSession(null);
            }
        }, [active, beginMeasurementSession, measurementSession, onWillStart]);

        React.useEffect(() => {
            onActiveChange?.(active);
        }, [active, onActiveChange]);

        React.useEffect(() => {
            return () => onActiveChange?.(false);
        }, [onActiveChange]);

        const replay = React.useCallback(() => {
            if (!enabled) return;
            loadGeneration.current += 1;
            finishing.current = false;
            setStepIndex(0);
            setMeasurementSession(null);
            setClosing(false);
            setCompleted(false);
            setStorageLoaded(true);
        }, [enabled]);

        React.useImperativeHandle(ref, () => ({ replay }), [replay]);

        const dismissMs = reducedMotion
            ? GUIDED_FLOW_REDUCED_MOTION_MS
            : DISMISS_FADE_MS;
        const finish = React.useCallback(
            (reason: GuidedFlowEndReason) => {
                if (finishing.current) {
                    return;
                }
                finishing.current = true;
                // Persist in the background: a storage failure must never
                // keep the overlay up (the flow would then offer itself
                // again next launch, which beats trapping the user now).
                persistence?.markComplete().catch((error) => {
                    log(`completion write failed: ${toErrorString(error)}`);
                });
                setClosing(true);
                onEnd?.(reason);
            },
            [log, onEnd, persistence],
        );

        // The overlay keeps blocking input while it fades out, then goes.
        React.useEffect(() => {
            if (!closing) return;
            const timer = setTimeout(() => {
                setCompleted(true);
                setClosing(false);
            }, dismissMs);
            return () => clearTimeout(timer);
        }, [closing, dismissMs]);

        const goToNextStep = React.useCallback(() => {
            if (finishing.current) return;
            const next = Math.min(stepIndex + 1, steps.length - 1);
            if (next !== stepIndex) {
                onStepWillChange?.(steps[next], next);
            }
            setStepIndex(next);
        }, [onStepWillChange, stepIndex, steps]);

        React.useEffect(() => {
            if (active && step) {
                onStepChange?.(step, stepIndex);
            }
        }, [active, onStepChange, step, stepIndex]);

        const registeredTarget = step ? targets.get(step.targetId) : undefined;
        const presented =
            active &&
            measurementSession !== null &&
            registryMeasurementSession === measurementSession &&
            registeredTarget !== undefined &&
            registeredTarget.measurementSession === measurementSession;

        // Watchdog: if the step's target never registers, stand down instead
        // of leaving an inert overlay over the screen. Completion is NOT
        // persisted, so the flow gets another chance later.
        const stepTargetId = step?.targetId;
        React.useEffect(() => {
            if (!active || presented || closing) {
                return;
            }
            const timer = setTimeout(() => {
                log(
                    `target "${stepTargetId}" not presented within ` +
                        `${GUIDED_FLOW_PRESENT_TIMEOUT_MS}ms; dismissing flow`,
                );
                setCompleted(true);
            }, GUIDED_FLOW_PRESENT_TIMEOUT_MS);
            return () => clearTimeout(timer);
        }, [active, closing, log, presented, stepTargetId]);

        // The hole animates after every retarget (step changes and target
        // re-measures alike). Hold the callout back until it settles so the
        // card's mount never competes with the iris for frame time.
        // Settledness is tracked as WHICH target settled and compared
        // synchronously, so on a retarget the card hides in the same render.
        // Quantized to 8px so micro-corrections glide the hole without
        // re-arming the timer.
        const targetKey = registeredTarget
            ? `${stepIndex}:` +
              [
                  registeredTarget.rectangle.x,
                  registeredTarget.rectangle.y,
                  registeredTarget.rectangle.width,
                  registeredTarget.rectangle.height,
              ]
                  .map((value) => Math.round(value / 8))
                  .join(",")
            : null;
        const [settledTargetKey, setSettledTargetKey] = React.useState<
            string | null
        >(null);
        const settleMs = reducedMotion ? 0 : GUIDED_FLOW_TRANSITION_MS;
        React.useEffect(() => {
            if (!presented || targetKey === null) {
                setSettledTargetKey(null);
                return;
            }
            const timer = setTimeout(
                () => setSettledTargetKey(targetKey),
                settleMs,
            );
            return () => clearTimeout(timer);
        }, [presented, settleMs, targetKey]);
        const irisSettled =
            targetKey !== null && settledTargetKey === targetKey;

        const viewport = {
            width: window.width,
            height: window.height,
            insetTop: insets.top,
            insetBottom: insets.bottom,
        };
        const layout =
            presented && registeredTarget && step
                ? calculateGuidedFlowLayout({
                      target: registeredTarget.rectangle,
                      spotlight: step.spotlight,
                      placement: step.placement,
                      calloutHeight,
                      viewport,
                      // A usable target is never covered by its callout.
                      keepTargetClear: step.interactive === true,
                  })
                : null;
        // While a step's target is (re-)registering mid-flow, hold the
        // spotlight on its previous hole instead of dropping the scrim, then
        // glide to the new target once it lands. The callout stays down and
        // the watchdog still covers targets that never come.
        if (layout) {
            lastLayoutRef.current = layout;
        }
        const displayLayout = active ? (layout ?? lastLayoutRef.current) : null;
        const visible = displayLayout !== null;

        // Every change of the drawn hole (exact geometry, or the overlay
        // appearing) is a new spotlight animation: counted here, during
        // render, so the hole closes for input in the same render that
        // starts the animation. SpotlightOverlay reports when the animation
        // of a generation has finished.
        const holeKey = displayLayout
            ? [
                  displayLayout.target.x,
                  displayLayout.target.y,
                  displayLayout.target.width,
                  displayLayout.target.height,
                  displayLayout.targetCornerRadius,
              ].join(",")
            : "hidden";
        const holeGeneration = React.useRef({ key: holeKey, value: 0 });
        if (holeGeneration.current.key !== holeKey)
            holeGeneration.current = {
                key: holeKey,
                value: holeGeneration.current.value + 1,
            };
        const spotlightGeneration = holeGeneration.current.value;
        const [settledGeneration, setSettledGeneration] = React.useState<
            number | null
        >(null);
        // Generations only grow: a late report of an older animation never
        // replaces a newer one's.
        const onSpotlightSettled = React.useCallback((generation: number) => {
            setSettledGeneration((current) =>
                current !== null && current >= generation
                    ? current
                    : generation,
            );
        }, []);
        const spotlightSettled = settledGeneration === spotlightGeneration;
        // Recovery: snap the spotlight onto its target when its report is
        // overdue, or when the app comes back to the foreground mid-animation.
        const [snapGeneration, setSnapGeneration] = React.useState<
            number | null
        >(null);
        React.useEffect(() => {
            if (!visible || spotlightSettled) return;
            const generation = spotlightGeneration;
            const timer = setTimeout(
                () => setSnapGeneration(generation),
                GUIDED_FLOW_SPOTLIGHT_SETTLE_TIMEOUT_MS,
            );
            const subscription = AppState.addEventListener(
                "change",
                (state) => {
                    if (state === "active") setSnapGeneration(generation);
                },
            );
            return () => {
                clearTimeout(timer);
                subscription.remove();
            };
        }, [spotlightGeneration, spotlightSettled, visible]);

        // The hole takes input once the spotlight has stopped moving on
        // this step's own target and the callout shows; never while it
        // moves (any re-measure restarts that) or the flow closes.
        const holeOpen =
            layout !== null &&
            spotlightSettled &&
            irisSettled &&
            !closing &&
            step?.interactive === true;

        // Activations from the spotlit target: the first per step advances
        // (or finishes on the last step). Read through a ref so the handler
        // always sees this render's step.
        const activationState = React.useRef({
            holeOpen,
            stepIndex,
            stepCount: steps.length,
            targetId: step?.targetId,
            run: run.current,
            goToNextStep,
            finish,
        });
        activationState.current = {
            holeOpen,
            stepIndex,
            stepCount: steps.length,
            targetId: step?.targetId,
            run: run.current,
            goToNextStep,
            finish,
        };
        const consumedActivation = React.useRef<string | null>(null);
        const remeasureTimer = React.useRef<ReturnType<
            typeof setTimeout
        > | null>(null);
        React.useEffect(() => {
            if (!active) return;
            setActivationHandler((id): GuidedFlowActivation => {
                const current = activationState.current;
                if (!current.holeOpen || id !== current.targetId)
                    return "ignored";
                const key = `${current.run}:${current.stepIndex}`;
                if (consumedActivation.current === key) return "ignored";
                consumedActivation.current = key;
                if (current.stepIndex >= current.stepCount - 1) {
                    current.finish("done");
                    return "finished";
                }
                current.goToNextStep();
                remeasure();
                if (remeasureTimer.current)
                    clearTimeout(remeasureTimer.current);
                remeasureTimer.current = setTimeout(() => {
                    remeasureTimer.current = null;
                    remeasure();
                }, GUIDED_FLOW_ACTIVATION_REMEASURE_MS);
                return "advanced";
            });
            return () => setActivationHandler(null);
        }, [active, remeasure, setActivationHandler]);
        React.useEffect(
            () => () => {
                if (remeasureTimer.current)
                    clearTimeout(remeasureTimer.current);
            },
            [],
        );

        // Nothing toasts over the tour (e.g. “Conduit Cloud is on”): toasts
        // requested meanwhile wait until it ends.
        useToastHold(visible);

        // Android Back (and the back gesture) skips the tour — only while it
        // is on screen. While its targets still measure nothing is visible:
        // Back keeps its normal meaning and no completion is written for a
        // tour the user never saw.
        React.useEffect(() => {
            if (!visible || Platform.OS !== "android") return;
            const subscription = BackHandler.addEventListener(
                "hardwareBackPress",
                () => {
                    finish("skip");
                    return true;
                },
            );
            return () => subscription.remove();
        }, [finish, visible]);

        // Tell app chrome (the bottom nav) that a flow is on screen and what
        // it spotlights. Only while visible: a flow still measuring (or one
        // the watchdog will stand down) never hides or blocks the nav.
        const publishPresence = useGuidedFlowPresencePublisher();
        React.useEffect(() => {
            publishPresence(flowId, {
                active: visible,
                targetId: visible ? (step?.targetId ?? null) : null,
                interactive: visible && holeOpen,
            });
        }, [flowId, holeOpen, publishPresence, step, visible]);
        React.useEffect(() => {
            return () =>
                publishPresence(flowId, { active: false, targetId: null });
        }, [flowId, publishPresence]);

        const opacity = useSharedValue(reducedMotion ? 0 : 1);
        React.useEffect(() => {
            if (!visible) {
                opacity.value = reducedMotion ? 0 : 1;
                return;
            }
            opacity.value = withTiming(closing ? 0 : 1, {
                duration: closing
                    ? dismissMs
                    : reducedMotion
                      ? GUIDED_FLOW_REDUCED_MOTION_MS
                      : 0,
            });
        }, [closing, dismissMs, opacity, reducedMotion, visible]);
        const overlayStyle = useAnimatedStyle(() => ({
            opacity: opacity.value,
        }));

        if (!active || !step) {
            return null;
        }

        const onCalloutHeight = (measuredHeight: number) => {
            setCalloutMeasurement((current) => {
                // An exiting card may report one last layout after the step
                // changes. Ignore it rather than applying stale geometry to
                // the newly mounted card.
                if (
                    currentCalloutMeasurementKey.current !==
                    calloutMeasurementKey
                ) {
                    return current;
                }
                const currentHeight =
                    current.key === calloutMeasurementKey
                        ? current.height
                        : GUIDED_FLOW_DEFAULT_CALLOUT_HEIGHT;
                if (
                    Math.abs(measuredHeight - currentHeight) <=
                    CALLOUT_HEIGHT_TOLERANCE
                ) {
                    return current;
                }
                return {
                    key: calloutMeasurementKey,
                    height: measuredHeight,
                };
            });
        };

        if (!displayLayout) {
            // Measuring: nothing visible, and nothing intercepts input.
            return (
                <View
                    testID={`${flowId}-preparing`}
                    pointerEvents="none"
                    style={styles.overlay}
                />
            );
        }

        return (
            <FadeView
                testID={`${flowId}-overlay`}
                pointerEvents="box-none"
                style={styles.overlay}
                webStyle={
                    closing
                        ? webViewStyle({
                              opacity: 0,
                              transitionProperty: "opacity",
                              transitionDuration: `${dismissMs}ms`,
                          })
                        : reducedMotion
                          ? WEB_FADE_IN?.ms150
                          : null
                }
                nativeStyle={overlayStyle}
            >
                <ModalFocusBoundary
                    pointerEvents="box-none"
                    onRequestClose={() => finish("skip")}
                >
                    {holeOpen ? (
                        // Interactive step: block around the hole only, so
                        // the spotlit target can be used.
                        guidedFlowBlockerSlabs(
                            displayLayout.target,
                            window,
                            displayLayout.targetCornerRadius,
                        ).map((slab, index) => (
                            <View
                                key={index}
                                testID={`${flowId}-blocker-slab`}
                                pointerEvents="auto"
                                accessible={false}
                                importantForAccessibility="no-hide-descendants"
                                accessibilityElementsHidden={true}
                                onStartShouldSetResponder={() => true}
                                style={{
                                    position: "absolute",
                                    left: slab.x,
                                    top: slab.y,
                                    width: slab.width,
                                    height: slab.height,
                                }}
                            />
                        ))
                    ) : (
                        // Blocks every touch on the host screen, the spotlit
                        // target included (a step that only explains it, or
                        // while the hole moves).
                        <View
                            testID={`${flowId}-blocker`}
                            pointerEvents="auto"
                            accessible={false}
                            importantForAccessibility="no-hide-descendants"
                            accessibilityElementsHidden={true}
                            onStartShouldSetResponder={() => true}
                            style={StyleSheet.absoluteFill}
                        />
                    )}
                    <SpotlightOverlay
                        layout={displayLayout}
                        generation={spotlightGeneration}
                        snapGeneration={snapGeneration}
                        onSettled={onSpotlightSettled}
                        width={window.width}
                        height={window.height}
                        reducedMotion={reducedMotion}
                        paint={{
                            scrim: skin.firstRun.tourScrim,
                            ring: skin.firstRun.tourRing,
                            ringGlow: skin.firstRun.tourRingGlow,
                        }}
                    />
                    {irisSettled && !closing ? (
                        // Keyed by step: each card fades in and takes focus.
                        <GuidedCallout
                            key={stepIndex}
                            flowId={flowId}
                            step={step}
                            stepIndex={stepIndex}
                            stepCount={steps.length}
                            layout={displayLayout}
                            counterLabel={counterLabel(
                                stepIndex + 1,
                                steps.length,
                            )}
                            skipLabel={skipLabel}
                            continueLabel={continueLabel}
                            doneLabel={doneLabel}
                            reducedMotion={reducedMotion}
                            onNaturalHeight={onCalloutHeight}
                            onSkip={() => finish("skip")}
                            onNext={goToNextStep}
                            onDone={() => finish("done")}
                        />
                    ) : null}
                </ModalFocusBoundary>
            </FadeView>
        );
    },
);

const styles = StyleSheet.create({
    overlay: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        elevation: 100,
        zIndex: 1000,
        // Web: pinned to the window. The hole is drawn in window coordinates
        // (measureInWindow, useWindowDimensions), so the overlay must start
        // at the window's origin whatever its host's offset (e.g. the 1px
        // Clerk captcha slot above the app), and fixed content never makes
        // the page taller than the window (or scrollable by a focus).
        ...(Platform.OS === "web" ? webViewStyle({ position: "fixed" }) : null),
    },
});
