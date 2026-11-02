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
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";

/**
 * The onboarding pages' illustration (Figma S1 `1450:5769` is a marked
 * placeholder: an orb in a glass panel). Drawn as the Home orb's radial —
 * white centre to the skin's orb ring colour — so it follows the theme.
 */
export function OnboardingOrb({ size }: { readonly size: number }) {
    const { skin } = useAppAppearance();
    const id = React.useId().replace(/[^a-zA-Z0-9]/g, "");
    return (
        <Svg width={size} height={size} viewBox="0 0 100 100">
            <Defs>
                <RadialGradient id={`orb${id}`} cx="50%" cy="50%" r="50%">
                    <Stop offset="0" stopColor="#FFFFFF" stopOpacity={1} />
                    <Stop
                        offset="1"
                        stopColor={skin.home.orb.ring}
                        stopOpacity={1}
                    />
                </RadialGradient>
            </Defs>
            <Circle cx={50} cy={50} r={50} fill={`url(#orb${id})`} />
        </Svg>
    );
}
