import { useNavigation } from "expo-router";
import {
    CommonActions,
    type NavigationAction,
    usePreventRemove,
    useRoute,
} from "expo-router/react-navigation";
import React from "react";

import { useQuietHoursDiscardConfirmation } from "@/src/components/quietHours/QuietHoursDiscardConfirm";
import { registerNavigationLeaveGuard } from "@/src/components/quietHours/navigationLeaveGuard";

/** The parts of the app stack's navigation state the leave planners read. */
export interface QuietHoursStackState {
    readonly key: string;
    readonly routes: readonly {
        readonly key: string;
        readonly name: string;
        readonly params?: object;
    }[];
}

function stackReset(
    state: QuietHoursStackState,
    routes: QuietHoursStackState["routes"],
): NavigationAction {
    return {
        ...CommonActions.reset({
            index: routes.length - 1,
            routes: [...routes],
        }),
        target: state.key,
    };
}

/**
 * Discard chosen: the action that completes the prevented leave. Usually the
 * prevented action itself (Back row, Android Back). Fallback for multi-step
 * navigation that is not held first (bottom-nav tab taps are, through
 * `holdNavigationLeave`): a pop (prevented) followed by a push that still
 * lands above this page, e.g. `planTabSwitch`'s `dismissAll` + push. When
 * routes sit above the page the stack is reset to what was meant: the
 * prevented pop applied beneath (`POP_TO_TOP` → the first route; anything
 * else → the routes below this page) plus the routes pushed since.
 */
export function planQuietHoursDiscard(
    state: QuietHoursStackState | undefined,
    routeKey: string,
    action: NavigationAction,
): NavigationAction {
    const at = state?.routes.findIndex((route) => route.key === routeKey) ?? -1;
    if (!state || at < 0 || at === state.routes.length - 1) return action;
    const below =
        action.type === "POP_TO_TOP"
            ? state.routes.slice(0, Math.min(1, at))
            : state.routes.slice(0, at);
    return stackReset(state, [...below, ...state.routes.slice(at + 1)]);
}

/**
 * Keep editing chosen: return to the page if a tab switch pushed something
 * above it meanwhile (see `planQuietHoursDiscard`); otherwise nothing.
 */
export function planQuietHoursKeepEditing(
    state: QuietHoursStackState | undefined,
    routeKey: string,
): NavigationAction | null {
    const at = state?.routes.findIndex((route) => route.key === routeKey) ?? -1;
    if (!state || at < 0 || at === state.routes.length - 1) return null;
    return stackReset(state, state.routes.slice(0, at + 1));
}

/** After a completed leave, how long until a page still in the stack re-arms. */
export const QUIET_HOURS_LEAVE_REARM_MS = 1000;

/**
 * While `staged`, leaving the Quiet hours route asks “Discard changes?”
 * first: route removals (back row, Android Back) through `usePreventRemove`,
 * and bottom-navigation tab taps through `registerNavigationLeaveGuard`
 * before the tab switch touches the stack. Discard lifts both guards, then
 * completes the leave (the prevented action, `planQuietHoursDiscard`, or the
 * held tab switch); Keep editing stays (`planQuietHoursKeepEditing` returns
 * to the page if something was pushed above it). Unstaged pages leave
 * normally. If the page is still in the stack shortly after a Discard (the
 * leave did not happen), the guard re-arms.
 */
export function useQuietHoursLeaveGuard(staged: boolean): void {
    const navigation = useNavigation();
    const { key: routeKey } = useRoute();
    const { confirmDiscard } = useQuietHoursDiscardConfirmation();
    const [leaving, setLeaving] = React.useState<{
        readonly run: () => void;
    } | null>(null);
    const guarded = staged && leaving === null;
    const stackState = (): QuietHoursStackState | undefined =>
        navigation.getState();
    usePreventRemove(guarded, ({ data }) => {
        confirmDiscard({
            onDiscard: () =>
                setLeaving({
                    run: () =>
                        navigation.dispatch(
                            planQuietHoursDiscard(
                                stackState(),
                                routeKey,
                                data.action,
                            ),
                        ),
                }),
            onKeepEditing: () => {
                const back = planQuietHoursKeepEditing(stackState(), routeKey);
                if (back) navigation.dispatch(back);
            },
        });
    });
    React.useEffect(() => {
        if (!guarded) return;
        return registerNavigationLeaveGuard((proceed) =>
            confirmDiscard({
                onDiscard: () => setLeaving({ run: proceed }),
                onKeepEditing: () => {},
            }),
        );
    }, [confirmDiscard, guarded]);
    // Run once both guards are lifted (this render's effects unregistered
    // the tab guard; usePreventRemove reads the latest render), so the
    // completing navigation is not held again.
    React.useEffect(() => {
        if (leaving === null) return;
        leaving.run();
        const rearm = setTimeout(() => {
            if (stackState()?.routes.some((route) => route.key === routeKey))
                setLeaving(null);
        }, QUIET_HOURS_LEAVE_REARM_MS);
        return () => clearTimeout(rearm);
    }, [leaving]);
}
