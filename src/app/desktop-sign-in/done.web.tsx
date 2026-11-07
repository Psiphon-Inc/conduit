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
import React from "react";

import { DesktopSignInDoneScreen } from "@/src/components/desktopSignIn/DesktopSignInDoneScreen";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { readDesktopSignInPageQuery } from "@/src/hosted/desktop/desktopSignInPageQuery";

/**
 * W2 `/desktop-sign-in/done`: outside the `(app)` group on purpose, so no
 * auth SDK, hosted session, polling or sign-in restore mounts; the page is
 * static.
 */
export default function DesktopSignInDoneRoute() {
    const search = React.useMemo(readDesktopSignInPageQuery, []);
    return (
        <CardBlurScope style={{ flex: 1 }}>
            <ScreenGradient fill="window" />
            <DesktopSignInDoneScreen search={search} />
        </CardBlurScope>
    );
}
