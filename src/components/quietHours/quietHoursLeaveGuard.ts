import { useNavigation } from "expo-router";
import {
    CommonActions,
    type NavigationAction,
    usePreventRemove,
    useRoute,
} from "expo-router/react-navigation";
import React from "react";

import { useQuietHoursDiscardConfirmation } from "@/src/components/quietHours/QuietHoursDiscardConfirm";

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
 * prevented action itself (Back row, Android Back, a tab tap that only pops).
 * A tab switch to another tab is `dismissAll` (prevented) followed by a push
 * that still lands above this page (`AppBottomNav`/`planTabSwitch`), so
 * when routes sit above the page the stack is reset to what the switch
 * meant: the prevented pop applied beneath (`POP_TO_TOP` → the first route;
 * anything else → the routes below this page) plus the routes pushed since.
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

/**
 * While `staged`, leaving the Quiet hours route (back row, Android Back, a
 * tab tap — anything that removes it) asks “Discard changes?” first
 * (`usePreventRemove`). Discard lifts the guard, then completes the leave
 * (`planQuietHoursDiscard`); Keep editing stays (`planQuietHoursKeepEditing`).
 * Unstaged pages leave normally.
 */
export function useQuietHoursLeaveGuard(staged: boolean): void {
    const navigation = useNavigation();
    const { key: routeKey } = useRoute();
    const { confirmDiscard } = useQuietHoursDiscardConfirmation();
    const [leaving, setLeaving] = React.useState<NavigationAction | null>(null);
    const stackState = () =>
        navigation.getState() as QuietHoursStackState | undefined;
    usePreventRemove(staged && leaving === null, ({ data }) => {
        confirmDiscard({
            onDiscard: () => setLeaving(data.action),
            onKeepEditing: () => {
                const back = planQuietHoursKeepEditing(stackState(), routeKey);
                if (back) navigation.dispatch(back);
            },
        });
    });
    // Dispatch once the guard is lifted (usePreventRemove reads the latest
    // render), so the completing action is not prevented again.
    React.useEffect(() => {
        if (leaving === null) return;
        navigation.dispatch(
            planQuietHoursDiscard(stackState(), routeKey, leaving),
        );
        // Removed: this unmounts. Still in the stack (a stale action): re-arm.
        if (stackState()?.routes.some((route) => route.key === routeKey))
            setLeaving(null);
    }, [leaving]);
}
