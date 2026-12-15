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

/**
 * Shared state for the post-migration "your old pairing link no longer works"
 * notice in the pairing modal and Personal Pairing page. Latches `linkChanged`
 * while open so clearing the persisted flag on Copy/Share/QR keeps the notice
 * readable until dismissal, and acknowledges at most once — only when a
 * replacement `personalCompartmentId` is actually ready to share.
 */
export function useLinkChangedNotice({
    linkChanged,
    personalCompartmentId,
    onAcknowledgeLinkChanged,
    acknowledgeOnUnmount = false,
}: {
    readonly linkChanged: boolean;
    readonly personalCompartmentId: string | null;
    readonly onAcknowledgeLinkChanged?: () => void;
    readonly acknowledgeOnUnmount?: boolean;
}): {
    readonly showLinkChanged: boolean;
    readonly acknowledge: () => void;
} {
    const [showLinkChanged, setShowLinkChanged] = React.useState(linkChanged);
    const acknowledgedRef = React.useRef(false);
    React.useEffect(() => {
        if (linkChanged) setShowLinkChanged(true);
    }, [linkChanged]);
    const latest = React.useRef({
        showLinkChanged,
        personalCompartmentId,
        onAcknowledgeLinkChanged,
    });
    React.useLayoutEffect(() => {
        latest.current = {
            showLinkChanged,
            personalCompartmentId,
            onAcknowledgeLinkChanged,
        };
    });
    const acknowledge = React.useCallback(() => {
        const current = latest.current;
        if (
            current.showLinkChanged &&
            current.personalCompartmentId != null &&
            !acknowledgedRef.current
        ) {
            acknowledgedRef.current = true;
            current.onAcknowledgeLinkChanged?.();
        }
    }, []);
    React.useEffect(() => {
        if (!acknowledgeOnUnmount) return;
        return () => acknowledge();
    }, [acknowledge, acknowledgeOnUnmount]);
    return { showLinkChanged, acknowledge };
}
