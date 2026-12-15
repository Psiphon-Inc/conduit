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
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { PersonalPairingScreen } from "@/src/components/pairing/PersonalPairingScreen";

/** Route adapter: the same acknowledged link and reset owner as the Home modal. */
export function PersonalPairingPage() {
    const {
        personalCompartmentId,
        personalPairingWrapperBaseUrl,
        personalPairingNeedsReshare,
        acknowledgePersonalPairingReshareNotice,
        canResetPersonalPairingLink,
        personalPairingResetScope,
        resetPersonalPairingLink,
    } = useConduitActions();
    return (
        <PersonalPairingScreen
            personalCompartmentId={personalCompartmentId}
            wrapperBaseUrl={personalPairingWrapperBaseUrl}
            linkChanged={personalPairingNeedsReshare}
            onAcknowledgeLinkChanged={acknowledgePersonalPairingReshareNotice}
            canReset={canResetPersonalPairingLink}
            resetScope={personalPairingResetScope}
            reset={resetPersonalPairingLink}
        />
    );
}
