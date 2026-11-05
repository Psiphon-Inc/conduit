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

/**
 * Lets app chrome react to guided flows without coupling to any screen —
 * the bottom nav fades out and stops taking input while the Home tour runs,
 * and stays visible (still inert) when a step spotlights the nav itself.
 */
export interface GuidedFlowPresence {
    /** True while any guided flow is active. */
    flowActive: boolean;
    /** The active step's target id (null when no flow is active). */
    activeTargetId: string | null;
    /**
     * The active step's target id while that target takes touches (an
     * interactive step, settled): chrome that blocks itself during flows
     * (the nav) lets input through then. Null otherwise.
     */
    interactiveTargetId: string | null;
}

type PublishPresence = (
    flowId: string,
    presence: {
        active: boolean;
        targetId: string | null;
        interactive?: boolean;
    },
) => void;

interface FlowPresence {
    readonly targetId: string | null;
    readonly interactive: boolean;
}

interface GuidedFlowPresenceValue extends GuidedFlowPresence {
    publish: PublishPresence;
}

const GuidedFlowPresenceContext =
    React.createContext<GuidedFlowPresenceValue | null>(null);

const INACTIVE: GuidedFlowPresence = {
    flowActive: false,
    activeTargetId: null,
    interactiveTargetId: null,
};

export function GuidedFlowPresenceProvider({
    children,
}: React.PropsWithChildren) {
    const [activeFlows, setActiveFlows] = React.useState<
        ReadonlyMap<string, FlowPresence>
    >(() => new Map());

    const publish = React.useCallback<PublishPresence>(
        (flowId, { active, targetId, interactive = false }) => {
            setActiveFlows((current) => {
                if (!active) {
                    if (!current.has(flowId)) {
                        return current;
                    }
                    const next = new Map(current);
                    next.delete(flowId);
                    return next;
                }
                const existing = current.get(flowId);
                if (
                    existing?.targetId === targetId &&
                    existing.interactive === interactive
                ) {
                    return current;
                }
                const next = new Map(current);
                next.set(flowId, { targetId, interactive });
                return next;
            });
        },
        [],
    );

    const value = React.useMemo<GuidedFlowPresenceValue>(() => {
        // At most one flow is realistically active; any entry wins.
        const first = activeFlows.values().next();
        const flow = first.done ? null : first.value;
        return {
            flowActive: activeFlows.size > 0,
            activeTargetId: flow?.targetId ?? null,
            interactiveTargetId: flow?.interactive
                ? (flow.targetId ?? null)
                : null,
            publish,
        };
    }, [activeFlows, publish]);

    return (
        <GuidedFlowPresenceContext.Provider value={value}>
            {children}
        </GuidedFlowPresenceContext.Provider>
    );
}

/** Safe anywhere: reports no active flow when the provider is absent. */
export function useGuidedFlowPresence(): GuidedFlowPresence {
    return React.useContext(GuidedFlowPresenceContext) ?? INACTIVE;
}

const noopPublish: PublishPresence = () => undefined;

/** Used by GuidedFlow itself; a no-op without the provider (e.g. tests). */
export function useGuidedFlowPresencePublisher(): PublishPresence {
    return React.useContext(GuidedFlowPresenceContext)?.publish ?? noopPublish;
}
