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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { useLocalSearchParams } from "expo-router";
import React from "react";

import { DesktopSignInScreen } from "@/src/components/desktopSignIn/DesktopSignInScreen";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { readDesktopSignInPageQuery } from "@/src/hosted/desktop/desktopSignInPageQuery";

/**
 * W1 `/desktop-sign-in`: Conduit for desktop's browser sign-in. Outside the
 * `(app)` group: nothing of the hosted app (auth SDK, session, HCB,
 * RevenueCat, navigation) mounts until the link validated. The raw query
 * (repeated parameters stay detectable) comes from memory, not the address
 * bar (see `readDesktopSignInPageQuery`), and is re-read when the route's
 * parameters change.
 */
export default function DesktopSignInRoute() {
    const params = useLocalSearchParams();
    const search = React.useMemo(
        () => (params ? readDesktopSignInPageQuery() : ""),
        [params],
    );
    return (
        <CardBlurScope style={{ flex: 1 }}>
            <ScreenGradient fill="window" />
            <DesktopSignInScreen search={search} />
        </CardBlurScope>
    );
}
