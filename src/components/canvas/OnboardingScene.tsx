/*
 * Copyright (c) 2024, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { View } from "react-native";
// The 2.5 onboarding animation. Views: 0 Welcome (orb pulsing in its
// chains), 1 explanation (chains break; a Psiphon user's connection light
// flies from a phone through the orb to the Psiphon network). 2.6 shows
// them in the first-launch pages' illustration panel
// (`src/app/(app)/onboarding.tsx`); views 2–4 are unused there.
import { SharedValue } from "react-native-reanimated";

import { Chains } from "@/src/components/canvas/Chains";
import { FlexibleOrb } from "@/src/components/canvas/FlexibleOrb";
import { Phone } from "@/src/components/canvas/Phone";

interface OnboardingSceneProps {
    currentView: SharedValue<number>;
    sceneWidth: number;
    sceneHeight: number;
    /** Reduce Motion: each view shows its final frame, nothing loops. */
    reducedMotion?: boolean;
}
export function OnboardingScene({
    currentView,
    sceneWidth,
    sceneHeight,
    reducedMotion = false,
}: OnboardingSceneProps) {
    const commonProps = {
        currentView,
        sceneWidth,
        sceneHeight,
        reducedMotion,
    };
    return (
        <View
            testID="onboarding-scene"
            pointerEvents="none"
            style={{ width: sceneWidth, height: sceneHeight }}
        >
            <FlexibleOrb {...commonProps} />
            <View
                style={{
                    position: "absolute",
                    left: 0,
                    top: sceneHeight / 2,
                    width: sceneWidth,
                    height: sceneHeight,
                    transform: [{ rotate: "0.03rad" }],
                }}
            >
                <Chains {...commonProps} size={sceneWidth / 3} />
            </View>
            <Phone {...commonProps} />
        </View>
    );
}
