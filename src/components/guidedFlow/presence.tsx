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
}

type PublishPresence = (
    flowId: string,
    presence: { active: boolean; targetId: string | null },
) => void;

interface GuidedFlowPresenceValue extends GuidedFlowPresence {
    publish: PublishPresence;
}

const GuidedFlowPresenceContext =
    React.createContext<GuidedFlowPresenceValue | null>(null);

const INACTIVE: GuidedFlowPresence = {
    flowActive: false,
    activeTargetId: null,
};

export function GuidedFlowPresenceProvider({
    children,
}: React.PropsWithChildren) {
    const [activeFlows, setActiveFlows] = React.useState<
        ReadonlyMap<string, string | null>
    >(() => new Map());

    const publish = React.useCallback<PublishPresence>(
        (flowId, { active, targetId }) => {
            setActiveFlows((current) => {
                if (!active) {
                    if (!current.has(flowId)) {
                        return current;
                    }
                    const next = new Map(current);
                    next.delete(flowId);
                    return next;
                }
                if (current.has(flowId) && current.get(flowId) === targetId) {
                    return current;
                }
                const next = new Map(current);
                next.set(flowId, targetId);
                return next;
            });
        },
        [],
    );

    const value = React.useMemo<GuidedFlowPresenceValue>(() => {
        // At most one flow is realistically active; any entry wins.
        const first = activeFlows.values().next();
        return {
            flowActive: activeFlows.size > 0,
            activeTargetId: first.done ? null : first.value,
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
