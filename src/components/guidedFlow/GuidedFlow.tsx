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
    BackHandler,
    type LayoutChangeEvent,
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
} from "@/src/components/guidedFlow/geometry";
import { useGuidedFlowPresencePublisher } from "@/src/components/guidedFlow/presence";
import { useHighlightTargetRegistry } from "@/src/components/guidedFlow/targetRegistry";
import type {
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

        React.useEffect(() => {
            if (active && measurementSession === null) {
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
            });
        }, [flowId, publishPresence, step, visible]);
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

        const onCalloutLayout = (event: LayoutChangeEvent) => {
            const measuredHeight = event.nativeEvent.layout.height;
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
                <ModalFocusBoundary onRequestClose={() => finish("skip")}>
                    {/* Blocks every touch on the host screen — including the
                        spotlit target, which is explained, never operated. */}
                    <View
                        testID={`${flowId}-blocker`}
                        accessible={false}
                        importantForAccessibility="no-hide-descendants"
                        accessibilityElementsHidden={true}
                        onStartShouldSetResponder={() => true}
                        style={StyleSheet.absoluteFill}
                    />
                    <SpotlightOverlay
                        layout={displayLayout}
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
                            onLayout={onCalloutLayout}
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
    },
});
