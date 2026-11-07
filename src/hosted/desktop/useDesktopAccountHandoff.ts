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
    type TaggedResult,
    errResult,
    okResult,
} from "@/src/common/taggedResult";
import {
    type DesktopAccountHandoff,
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
    /**
     * Identifies the handoff link for account operation ownership: an
     * operation started under one link ends when the link changes.
     */
    readonly scopeKey: string;
    /** `from` and `desktop_account` to keep on in-app links; null without a valid handoff. */
    readonly routeParams: ReturnType<typeof desktopHandoffRouteParams> | null;
    /** `desktop_return=account`: after sign-in on setup, go back to Account. */
    readonly returnToAccount: boolean;
    /**
     * UX check when a consequential action starts (buy, manage, renew,
     * restore, delete) for the operation's captured account: a mismatch
     * pauses the handoff. Not authorization — the action itself is bound
     * to the captured account (`HostedAccountScopedOptions`). Always ok for
     * ordinary visits.
     */
    readonly checkAccountForAction: (
        accountId: string,
    ) => TaggedResult<void, DesktopAccountMismatchError>;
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
    // A mismatch found when an action starts pauses the handoff for that
    // account even before experience state catches up.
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
        handoff.kind === "desktop" && params.desktop_return === "account";

    const checkAccountForAction = React.useCallback(
        (
            actionAccountId: string,
        ): TaggedResult<void, DesktopAccountMismatchError> => {
            if (handoff.kind === "none") return okResult(undefined);
            if (
                handoff.kind === "desktop" &&
                isDesktopAccountHintMatch(handoff.accountHint, actionAccountId)
            ) {
                return okResult(undefined);
            }
            setMismatchAccountId(actionAccountId);
            return errResult(new DesktopAccountMismatchError());
        },
        [handoff],
    );

    const switchAccount = React.useCallback(async () => {
        setMismatchAccountId(null);
        await actions.signOut({ stayOnPage: true });
    }, [actions]);

    return {
        status,
        scopeKey:
            handoff.kind === "desktop"
                ? `desktop:${handoff.accountHint}`
                : handoff.kind,
        routeParams:
            handoff.kind === "desktop"
                ? desktopHandoffRouteParams(handoff.accountHint)
                : null,
        returnToAccount,
        checkAccountForAction,
        switchAccount,
    };
}
