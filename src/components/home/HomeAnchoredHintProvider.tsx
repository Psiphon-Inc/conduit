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

import { useGuidedFlowPresence } from "@/src/components/guidedFlow";
import { AnchoredHintProvider } from "@/src/components/ui/AnchoredHint";

/**
 * Home's anchored hints (“Hold to turn off” beside the switch and above the
 * orb), shared by Home and its visual lab fixture. None while a guided flow
 * (the Home tour) is showing: a tap that only asks for a hold shows nothing
 * then, and a hint open or still measuring when the tour appears is dropped.
 */
export function HomeAnchoredHintProvider({
    children,
}: {
    readonly children: React.ReactNode;
}) {
    const tourVisible = useGuidedFlowPresence().flowActive;
    return (
        <AnchoredHintProvider suppressed={tourVisible}>
            {children}
        </AnchoredHintProvider>
    );
}
