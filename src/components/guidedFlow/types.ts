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
/** A registered target's rectangle in window coordinates. */
export interface TargetRectangle {
    x: number;
    y: number;
    width: number;
    height: number;
}

export type GuidedFlowPlacement = "above" | "below";

export type GuidedFlowSpotlight =
    | {
          shape: "circle";
          padding?: number;
      }
    | {
          shape: "rounded-rectangle";
          cornerRadius: number;
          padding?: number;
      };

/** One step: spotlights a registered target and explains it. */
export interface GuidedFlowStep {
    id: string;
    targetId: string;
    title: string;
    body: string;
    /** Preferred side for the callout; it flips when that side lacks room. */
    placement: GuidedFlowPlacement;
    spotlight: GuidedFlowSpotlight;
    /**
     * The spotlit target stays usable by touch and pointer: the hole takes
     * input (only the scrim around it blocks), and using the target (it
     * reports itself with `useHighlightTargetActivation`) advances the flow,
     * or finishes it on the last step. Screen readers keep the step's own
     * buttons only. Without it, every touch is blocked.
     */
    interactive?: boolean;
}

/**
 * What a target's activation did to the flow: moved it to the next step,
 * finished it (last step), or nothing (the target isn't the active,
 * interactive step's, or the step already moved on).
 */
export type GuidedFlowActivation = "advanced" | "finished" | "ignored";

/**
 * Whether the flow should present on its own. Completion is written on Done
 * and Skip only; a watchdog stand-down never persists anything.
 */
export interface GuidedFlowPersistence {
    isComplete: () => Promise<boolean>;
    markComplete: () => Promise<void>;
}

export type GuidedFlowEndReason = "done" | "skip";

export interface GuidedFlowHandle {
    /**
     * Runs the flow again from its first step, whatever the persisted state.
     * Persisted completion is left as it is (and written again on finish).
     */
    replay: () => void;
}
