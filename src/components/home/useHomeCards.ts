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
import { type ScrollView } from "react-native";

import { useSingleOpenStationCard } from "@/src/components/home/StationCard";
import { useStationCardFocus } from "@/src/components/home/useStationCardFocus";
import { useResetNavigationScroll } from "@/src/layout/NavigationScroll";

/**
 * Home's card state, shared by Home and its visual lab fixture: which
 * station card is open (one at a time, the first by default), whether This
 * Device's Station settings disclosure is open, and orb → card focus.
 *
 * Station settings close whenever This Device collapses and opens again.
 *
 * Home stays mounted while the user is on other tabs, so all of this
 * survives a trip to Settings. `resetForTour()` puts Home back in its
 * first-launch layout before the Home tour measures its first target: the
 * first card open (This Device where there is one), the others closed,
 * Station settings closed, no focus in progress, scrolled to the top.
 */
export function useHomeCards({
    ids,
    scrollRef,
    obscuredBottom,
    initialStationSettingsOpen = false,
}: {
    readonly ids: readonly string[];
    readonly scrollRef: React.RefObject<Pick<ScrollView, "scrollTo"> | null>;
    /** Height of the floating nav region over the scroll view. */
    readonly obscuredBottom: number;
    /** Visual lab fixtures only. */
    readonly initialStationSettingsOpen?: boolean;
}) {
    const cards = useSingleOpenStationCard(ids);
    const [stationSettingsOpen, setStationSettingsOpen] = React.useState(
        initialStationSettingsOpen,
    );
    // Station settings start closed each time This Device opens, as when
    // the card's body (and the disclosure's own state) remounted. While the
    // card collapses they stay as they were, so nothing moves inside it.
    const thisDeviceOpen = cards.openId === "this-device";
    const [wasThisDeviceOpen, setWasThisDeviceOpen] =
        React.useState(thisDeviceOpen);
    if (thisDeviceOpen !== wasThisDeviceOpen) {
        setWasThisDeviceOpen(thisDeviceOpen);
        if (thisDeviceOpen) setStationSettingsOpen(false);
    }
    const focus = useStationCardFocus({
        open: cards.open,
        scrollRef,
        obscuredBottom,
    });
    const resetScroll = useResetNavigationScroll(scrollRef);
    const resetCards = cards.reset;
    const cancelFocus = focus.cancel;
    const resetForTour = React.useCallback(() => {
        cancelFocus();
        resetCards();
        setStationSettingsOpen(false);
        resetScroll();
    }, [cancelFocus, resetCards, resetScroll]);
    return {
        cards,
        focus,
        stationSettingsOpen,
        setStationSettingsOpen,
        resetForTour,
    };
}
