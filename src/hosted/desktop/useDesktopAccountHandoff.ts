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

import {
    type DesktopAccountHandoff,
    type DesktopAccountHint,
    DesktopAccountMismatchError,
    desktopHandoffRouteParams,
    isDesktopAccountHintMatch,
    parseDesktopAccountHandoff,
} from "@/src/hosted/desktop/desktopAccountHandoff";
import {
    useHostedExperienceActions,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";

/**
 * Where a page stands in a desktop handoff (W3): `none` for ordinary web
 * visits, `invalid` link, `signed_out` (sign in first, keeping the link),
 * `mismatch` (pause the handoff) or `match` (continue).
 */
export type DesktopAccountHandoffStatus =
    | "none"
    | "invalid"
    | "signed_out"
    | "mismatch"
    | "match";

/** A page's desktop handoff guard; see `useDesktopAccountHandoff`. */
export interface DesktopAccountHandoffGate {
    readonly status: DesktopAccountHandoffStatus;
    /** `from` and `desktop_account` to keep on in-app links; null without a valid handoff. */
    readonly routeParams: ReturnType<typeof desktopHandoffRouteParams> | null;
    /** `desktop_return=account`: after sign-in on setup, go back to Account. */
    readonly returnToAccount: boolean;
    /**
     * Rechecks the account immediately before a consequential action (buy,
     * manage, renew, restore, delete). Throws `DesktopAccountMismatchError`
     * and pauses the handoff when the browser's account no longer matches.
     * A no-op for ordinary visits.
     */
    readonly assertAccountForAction: () => Promise<void>;
    /** Switch account: signs the browser out in place, keeping the link. */
    readonly switchAccount: () => Promise<void>;
}

/**
 * Desktop handoff guard for `/hosted-setup` and `/account` (W3, D26): reads
 * `from=desktop&desktop_account=<hint>` and compares the hint with the
 * browser's signed-in account. A UX mismatch guard, not authorization.
 */
export function useDesktopAccountHandoff(): DesktopAccountHandoffGate {
    const params = useLocalSearchParams();
    const handoff: DesktopAccountHandoff = React.useMemo(
        () => parseDesktopAccountHandoff(params),
        [params],
    );
    const state = useHostedExperienceState();
    const actions = useHostedExperienceActions();
    const accountId =
        state.authPhase === "authenticated"
            ? (state.session?.accountId ?? null)
            : null;
    const hint: DesktopAccountHint | null =
        handoff.kind === "desktop" ? handoff.accountHint : null;
    // A mismatch found at action time pauses the handoff for this account
    // even before experience state catches up.
    const [mismatchAccountId, setMismatchAccountId] = React.useState<
        string | null
    >(null);
    const status: DesktopAccountHandoffStatus =
        handoff.kind === "none"
            ? "none"
            : handoff.kind === "invalid"
              ? "invalid"
              : !accountId
                ? "signed_out"
                : mismatchAccountId === accountId ||
                    !isDesktopAccountHintMatch(handoff.accountHint, accountId)
                  ? "mismatch"
                  : "match";
    const returnToAccount =
        hint !== null && params.desktop_return === "account";

    const assertAccountForAction = React.useCallback(async () => {
        if (!hint) return;
        const session = await actions.refreshSessionIfNeeded();
        if (!isDesktopAccountHintMatch(hint, session.accountId)) {
            setMismatchAccountId(accountId);
            throw new DesktopAccountMismatchError();
        }
    }, [accountId, actions, hint]);

    const switchAccount = React.useCallback(async () => {
        setMismatchAccountId(null);
        await actions.signOut({ stayOnPage: true });
    }, [actions]);

    return {
        status,
        routeParams: hint ? desktopHandoffRouteParams(hint) : null,
        returnToAccount,
        assertAccountForAction,
        switchAccount,
    };
}
