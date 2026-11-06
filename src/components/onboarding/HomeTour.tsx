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
import { useTranslation } from "react-i18next";

import { useIsModalOpen } from "@/src/components/ModalStore";
import {
    GuidedFlow,
    type GuidedFlowEndReason,
    type GuidedFlowHandle,
    type GuidedFlowPersistence,
    type GuidedFlowStep,
} from "@/src/components/guidedFlow";
import {
    consumeHomeTourReplay,
    useHomeTourReplayRequested,
} from "@/src/components/onboarding/homeTourReplay";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import {
    consumeHomeTourAutoStart,
    homeTourAutoStartForSession,
    markHomeTourComplete,
} from "@/src/components/onboarding/onboardingState";

export const HOME_TOUR_FLOW_ID = "home-tour";

/** Step ids, in order (test IDs `home-tour-step-<id>`). */
export type HomeTourStepId = "orb" | "switch" | "this-device" | "nav";

/**
 * The steps (copy: the 2026-10-28 revision). The switch and
 * This Device steps need the local station, so they are left out where Home
 * has none (native iOS): there the tour is the orb and the nav. Web never
 * runs the tour for real (no automatic start, no Home tour row in Settings);
 * only the visual lab renders it there, with all four steps.
 *
 * Every step is interactive: the spotlit control works as usual and using
 * it moves the tour on (the last step's finishes it). Step 3 spotlights the
 * whole This Device card, open as the tour left it (Station settings
 * closed): its header toggle, “Tap to turn on” and the Station settings
 * disclosure each move the tour on. Home scrolls the card down to the
 * bottom of the screen for it (the nav is hidden on that step), so the
 * callout goes above it. Where both don't fit (320×568: the callout keeps
 * to the top margin and stops at the card's top edge) a longer callout may
 * reach over that edge, never over half the card or all but 44px of it
 * (`calculateGuidedFlowLayout`).
 */
export function homeTourSteps(
    t: (key: string) => string,
    includeLocalStation: boolean,
): GuidedFlowStep[] {
    const steps: (GuidedFlowStep & { id: HomeTourStepId })[] = [
        {
            id: "orb",
            targetId: HOME_TOUR_TARGET_IDS.orb,
            title: t("HOME_TOUR_ORB_TITLE_I18N.string"),
            body: t("HOME_TOUR_ORB_BODY_I18N.string"),
            placement: "below",
            // Figma `1532:9733`: a 220px ring around the 176px orb.
            spotlight: { shape: "circle", padding: 22 },
            interactive: true,
        },
        {
            id: "switch",
            targetId: HOME_TOUR_TARGET_IDS.stationSwitch,
            title: t("HOME_TOUR_SWITCH_TITLE_I18N.string"),
            body: t("HOME_TOUR_SWITCH_BODY_I18N.string"),
            placement: "below",
            spotlight: {
                shape: "rounded-rectangle",
                cornerRadius: 18,
                padding: 6,
            },
            interactive: true,
        },
        {
            id: "this-device",
            targetId: HOME_TOUR_TARGET_IDS.thisDevice,
            title: t("HOME_TOUR_THIS_DEVICE_TITLE_I18N.string"),
            body: t("HOME_TOUR_THIS_DEVICE_BODY_I18N.string"),
            placement: "above",
            spotlight: {
                shape: "rounded-rectangle",
                cornerRadius: 24,
                padding: 4,
            },
            interactive: true,
        },
        {
            id: "nav",
            targetId: HOME_TOUR_TARGET_IDS.nav,
            title: t("HOME_TOUR_NAV_TITLE_I18N.string"),
            body: t("HOME_TOUR_NAV_BODY_I18N.string"),
            placement: "above",
            spotlight: {
                shape: "rounded-rectangle",
                cornerRadius: 28,
                padding: 6,
            },
            interactive: true,
        },
    ];
    return includeLocalStation
        ? steps
        : steps.filter((step) => step.id === "orb" || step.id === "nav");
}

const appPersistence: GuidedFlowPersistence = {
    isComplete: async () => !(await homeTourAutoStartForSession()),
    markComplete: markHomeTourComplete,
};

/**
 * The four-step Home spotlight tour. It never calls a station owner
 * itself: while it shows, every touch on Home is blocked except on the
 * spotlit control, which works as usual (turning the station on, opening a
 * card, switching tabs) and moves the tour on. Done/Skip/Back leave Home as
 * it was.
 *
 * Every start (automatic or replay) first calls `onWillStart`, before any
 * target is measured: Home resets its layout there (`useHomeCards`), so the
 * steps always find the first-launch layout, whatever was left open.
 *
 * `app` mode starts by itself once after the first launch, or on an earlier
 * install's first launch of this version (`onboardingState.ts`, native
 * only), and replays from Settings › Support › Home tour on native
 * (`homeTourReplay.ts`). It waits while an app modal is open (an account's
 * pairing-link choice can open on launch), and a modal that opens mid-tour
 * ends this session's run like leaving Home does: the start was counted, so
 * it resumes once on a later launch. A pending replay waits for the modal
 * too. `lab` mode (visual lab) runs whenever enabled and persists nothing.
 */
export const HomeTour = React.forwardRef<
    GuidedFlowHandle,
    {
        readonly enabled: boolean;
        readonly includeLocalStation: boolean;
        readonly mode?: "app" | "lab";
        /** Each start, before the first measurement (`GuidedFlow`). */
        readonly onWillStart?: () => void;
        readonly onActiveChange?: (active: boolean) => void;
        readonly onStepWillChange?: (step: GuidedFlowStep) => void;
        readonly onEnd?: (reason: GuidedFlowEndReason) => void;
    }
>(function HomeTour(
    {
        enabled,
        includeLocalStation,
        mode = "app",
        onWillStart,
        onActiveChange,
        onStepWillChange,
        onEnd,
    },
    ref,
) {
    const { t } = useTranslation();
    const modalOpen = useIsModalOpen();
    const flowEnabled = enabled && !(mode === "app" && modalOpen);
    const flow = React.useRef<GuidedFlowHandle>(null);
    React.useImperativeHandle(ref, () => ({
        replay: () => flow.current?.replay(),
    }));
    const steps = React.useMemo(
        () => homeTourSteps(t, includeLocalStation),
        [includeLocalStation, t],
    );
    const replayRequested = useHomeTourReplayRequested();
    React.useEffect(() => {
        if (mode !== "app" || !flowEnabled || !replayRequested) return;
        consumeHomeTourReplay();
        flow.current?.replay();
    }, [flowEnabled, mode, replayRequested]);

    // Stable for GuidedFlow (it reports `false` again on a callback
    // change): the host's latest callback is read through a ref.
    const onActiveChangeRef = React.useRef(onActiveChange);
    onActiveChangeRef.current = onActiveChange;
    const wasActive = React.useRef(false);
    const handleActiveChange = React.useCallback(
        (active: boolean) => {
            if (wasActive.current === active) return;
            if (wasActive.current && mode === "app") consumeHomeTourAutoStart();
            wasActive.current = active;
            onActiveChangeRef.current?.(active);
        },
        [mode],
    );
    const counterLabel = React.useCallback(
        (current: number, total: number) =>
            t("HOME_TOUR_STEP_COUNTER_I18N.string", { current, total }),
        [t],
    );

    return (
        <GuidedFlow
            ref={flow}
            flowId={HOME_TOUR_FLOW_ID}
            steps={steps}
            persistence={mode === "app" ? appPersistence : undefined}
            enabled={flowEnabled}
            skipLabel={t("HOME_TOUR_SKIP_I18N.string")}
            continueLabel={t("HOME_TOUR_NEXT_I18N.string")}
            doneLabel={t("HOME_TOUR_DONE_I18N.string")}
            counterLabel={counterLabel}
            onWillStart={onWillStart}
            onActiveChange={handleActiveChange}
            onStepWillChange={onStepWillChange}
            onEnd={onEnd}
        />
    );
});
