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

import { HostedAuthProvider } from "@/src/hosted/auth/provider";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import { HostedExperienceProvider } from "@/src/hosted/experience/context";
import { RevenueCatProvider } from "@/src/hosted/revenuecatContext";

/**
 * The providers a valid W1 link needs: the auth SDK (existing sign-in and
 * session continuity) and the hosted session. Mounted only after the link
 * validated. No RevenueCat keys are passed, so the page never configures or
 * logs in to the store; the RevenueCat provider exists only because the
 * hosted experience reads its context.
 */
export function DesktopSignInHostedProviders(props: React.PropsWithChildren) {
    const config = React.useMemo(readHostedRuntimeConfig, []);
    return (
        <HostedAuthProvider>
            <RevenueCatProvider>
                <HostedExperienceProvider baseUrl={config.baseUrl}>
                    {props.children}
                </HostedExperienceProvider>
            </RevenueCatProvider>
        </HostedAuthProvider>
    );
}
