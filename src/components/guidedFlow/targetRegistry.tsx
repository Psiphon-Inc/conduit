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
import { type LayoutChangeEvent, type View } from "react-native";

import type {
    GuidedFlowActivation,
    TargetRectangle,
} from "@/src/components/guidedFlow/types";

/** The running flow's answer to a target's activation. */
export type HighlightTargetActivationHandler = (
    id: string,
) => GuidedFlowActivation;

interface RegisteredTarget {
    owner: symbol;
    rectangle: TargetRectangle;
    measurementSession: number;
}

interface HighlightTargetRegistryValue {
    measurementSession: number;
    /** Bumped by `remeasure()`; every target measures again. */
    measureRequest: number;
    targets: ReadonlyMap<string, RegisteredTarget>;
    beginMeasurementSession: () => number;
    /**
     * Asks every registered target to measure again — e.g. after the host
     * scrolled, which moves a view without a layout event.
     */
    remeasure: () => void;
    registerTarget: (
        id: string,
        owner: symbol,
        rectangle: TargetRectangle,
        measurementSession: number,
    ) => void;
    unregisterTarget: (id: string, owner: symbol) => void;
    /** A target was used (`useHighlightTargetActivation`). */
    activateTarget: (id: string) => GuidedFlowActivation;
    /** The flow that answers activations; null clears it. */
    setActivationHandler: (
        handler: HighlightTargetActivationHandler | null,
    ) => void;
}

const HighlightTargetRegistryContext =
    React.createContext<HighlightTargetRegistryValue | null>(null);

function rectanglesEqual(
    left: TargetRectangle,
    right: TargetRectangle,
): boolean {
    return (
        left.x === right.x &&
        left.y === right.y &&
        left.width === right.width &&
        left.height === right.height
    );
}

/**
 * Holds the rectangles of views a guided flow can spotlight. A flow begins a
 * measurement session when it activates; registrations measured for an older
 * session are rejected, so a flow never presents on stale geometry.
 */
export function HighlightTargetProvider({ children }: React.PropsWithChildren) {
    const [targets, setTargets] = React.useState<
        ReadonlyMap<string, RegisteredTarget>
    >(() => new Map());
    const [measurementSession, setMeasurementSession] = React.useState(0);
    const [measureRequest, setMeasureRequest] = React.useState(0);
    const measurementSessionRef = React.useRef(0);
    const activationHandler =
        React.useRef<HighlightTargetActivationHandler | null>(null);
    const activateTarget = React.useCallback(
        (id: string): GuidedFlowActivation =>
            activationHandler.current?.(id) ?? "ignored",
        [],
    );
    const setActivationHandler = React.useCallback(
        (handler: HighlightTargetActivationHandler | null) => {
            activationHandler.current = handler;
        },
        [],
    );

    const beginMeasurementSession = React.useCallback(() => {
        const nextSession = measurementSessionRef.current + 1;
        measurementSessionRef.current = nextSession;
        setTargets(new Map());
        setMeasurementSession(nextSession);
        return nextSession;
    }, []);

    const remeasure = React.useCallback(() => {
        setMeasureRequest((current) => current + 1);
    }, []);

    const registerTarget = React.useCallback(
        (
            id: string,
            owner: symbol,
            rectangle: TargetRectangle,
            measuredSession: number,
        ) => {
            // Session 0 means no flow has run yet: nothing to present on, so
            // ordinary layout passes don't churn the registry.
            if (
                measuredSession === 0 ||
                measuredSession !== measurementSessionRef.current
            ) {
                return;
            }

            setTargets((current) => {
                const existing = current.get(id);
                if (
                    existing?.owner === owner &&
                    existing.measurementSession === measuredSession &&
                    rectanglesEqual(existing.rectangle, rectangle)
                ) {
                    return current;
                }

                const next = new Map(current);
                next.set(id, {
                    owner,
                    rectangle,
                    measurementSession: measuredSession,
                });
                return next;
            });
        },
        [],
    );

    const unregisterTarget = React.useCallback((id: string, owner: symbol) => {
        setTargets((current) => {
            if (current.get(id)?.owner !== owner) {
                return current;
            }

            const next = new Map(current);
            next.delete(id);
            return next;
        });
    }, []);

    const value = React.useMemo<HighlightTargetRegistryValue>(
        () => ({
            measurementSession,
            measureRequest,
            targets,
            beginMeasurementSession,
            remeasure,
            registerTarget,
            unregisterTarget,
            activateTarget,
            setActivationHandler,
        }),
        [
            activateTarget,
            beginMeasurementSession,
            measureRequest,
            measurementSession,
            registerTarget,
            remeasure,
            setActivationHandler,
            targets,
            unregisterTarget,
        ],
    );

    return (
        <HighlightTargetRegistryContext.Provider value={value}>
            {children}
        </HighlightTargetRegistryContext.Provider>
    );
}

export interface HighlightTargetRegistration {
    ref: React.RefObject<View | null>;
    onLayout: (event: LayoutChangeEvent) => void;
    measure: () => void;
}

/**
 * Registers an existing native/Animated view as a highlight target without
 * inserting a wrapper into its layout or gesture hierarchy. Without a
 * `HighlightTargetProvider` (tests, visual lab stills) it does nothing.
 */
export function useHighlightTarget(
    id: string | null | undefined,
): HighlightTargetRegistration {
    const registry = React.useContext(HighlightTargetRegistryContext);
    const ref = React.useRef<View>(null);
    const owner = React.useRef(Symbol(id ?? "inactive-highlight-target"));
    const measurementSession = registry?.measurementSession ?? 0;
    const measureRequest = registry?.measureRequest ?? 0;
    const registerTarget = registry?.registerTarget;
    const unregisterTarget = registry?.unregisterTarget;

    const measure = React.useCallback(() => {
        if (!id || !registerTarget) {
            return;
        }

        const measuredSession = measurementSession;
        requestAnimationFrame(() => {
            ref.current?.measureInWindow((x, y, width, height) => {
                if (!(width > 0) || !(height > 0)) {
                    return;
                }

                // measureInWindow reports full-screen window coordinates on
                // both platforms since RN 0.86 (older Android edge-to-edge
                // reported app-window coordinates and needed a safe-area-top
                // shift), so measurements pass through untouched.
                registerTarget(
                    id,
                    owner.current,
                    { x, y, width, height },
                    measuredSession,
                );
            });
        });
        // measureRequest: a host remeasure() re-creates measure, and the
        // effect below runs it again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, measurementSession, measureRequest, registerTarget]);

    const onLayout = React.useCallback(
        (_event: LayoutChangeEvent) => {
            measure();
        },
        [measure],
    );

    React.useEffect(() => {
        measure();
    }, [measure]);

    React.useEffect(() => {
        if (!id || !unregisterTarget) {
            return;
        }

        const targetOwner = owner.current;
        return () => unregisterTarget(id, targetOwner);
    }, [id, unregisterTarget]);

    return React.useMemo(
        () => ({ ref, onLayout, measure }),
        [measure, onLayout],
    );
}

export function useHighlightTargetRegistry(): HighlightTargetRegistryValue {
    const registry = React.useContext(HighlightTargetRegistryContext);
    if (!registry) {
        throw new Error(
            "GuidedFlow must be rendered inside HighlightTargetProvider",
        );
    }
    return registry;
}

/**
 * For a control that is (or sits inside) a highlight target: call the
 * returned function each time the control is used — once per activation,
 * after (or, to read the outcome, before) doing what it does. While a flow's
 * interactive step spotlights `id` this advances the flow or finishes it on
 * the last step; otherwise it does nothing and returns "ignored". A control
 * that would take the user away (e.g. a navigation tab) can skip that when
 * the flow only "advanced", so the user stays for the next step.
 */
export function useHighlightTargetActivation(
    id: string | null | undefined,
): () => GuidedFlowActivation {
    const activateTarget = React.useContext(
        HighlightTargetRegistryContext,
    )?.activateTarget;
    return React.useCallback(
        () => (id && activateTarget ? activateTarget(id) : "ignored"),
        [activateTarget, id],
    );
}

/** `remeasure` when a provider is mounted, otherwise a no-op. */
export function useRemeasureHighlightTargets(): () => void {
    return React.useContext(HighlightTargetRegistryContext)?.remeasure ?? noop;
}

function noop(): void {}
