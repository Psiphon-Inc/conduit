import { Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { holdNavigationLeave } from "@/src/components/quietHours/navigationLeaveGuard";
import {
    type QuietHoursStackState,
    planQuietHoursDiscard,
    planQuietHoursKeepEditing,
    useQuietHoursLeaveGuard,
} from "@/src/components/quietHours/quietHoursLeaveGuard";
import { ToastProvider } from "@/src/components/ui/Toast";
import i18nService from "@/src/i18n/i18n";

type PreventCallback = (options: {
    data: { action: { type: string; target?: string } };
}) => void;
const mockPrevent: { calls: [boolean, PreventCallback][] } = { calls: [] };
const mockNavigation: {
    state: QuietHoursStackState | undefined;
    getState: jest.Mock<QuietHoursStackState | undefined, []>;
    dispatch: jest.Mock;
} = {
    state: undefined,
    getState: jest.fn(() => mockNavigation.state),
    dispatch: jest.fn(),
};
const prevent = mockPrevent;
const navigation = mockNavigation;

jest.mock("expo-router", () => ({
    useNavigation: () => mockNavigation,
}));
jest.mock("expo-router/react-navigation", () => ({
    CommonActions: jest.requireActual("expo-router/react-navigation")
        .CommonActions,
    usePreventRemove: (value: boolean, callback: PreventCallback) => {
        mockPrevent.calls.push([value, callback]);
    },
    useRoute: () => ({ key: "qh" }),
}));

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    prevent.calls = [];
    navigation.state = undefined;
    navigation.getState.mockClear();
    navigation.dispatch.mockClear();
});

const route = (key: string, name = key) => ({ key, name });
const stack = (...keys: string[]): QuietHoursStackState => ({
    key: "app-stack",
    routes: keys.map((key) => route(key)),
});
const GO_BACK = { type: "GO_BACK" };
const POP_TO_TOP = { type: "POP_TO_TOP" };

describe("planners", () => {
    test("nothing above the page: Discard completes the prevented action; Keep editing does nothing", () => {
        const state = stack("index", "settings", "qh");
        expect(planQuietHoursDiscard(state, "qh", GO_BACK)).toBe(GO_BACK);
        expect(planQuietHoursDiscard(undefined, "qh", GO_BACK)).toBe(GO_BACK);
        expect(planQuietHoursKeepEditing(state, "qh")).toBeNull();
        expect(planQuietHoursKeepEditing(undefined, "qh")).toBeNull();
    });

    test("a tab switch pushed above the page: Discard finishes the switch, Keep editing returns to the page", () => {
        // dismissAll (POP_TO_TOP, prevented) then push hosted-dashboard.
        const state = stack("index", "settings", "qh", "hosted-dashboard");
        expect(planQuietHoursDiscard(state, "qh", POP_TO_TOP)).toEqual({
            type: "RESET",
            payload: {
                index: 1,
                routes: [route("index"), route("hosted-dashboard")],
            },
            target: "app-stack",
        });
        expect(planQuietHoursKeepEditing(state, "qh")).toEqual({
            type: "RESET",
            payload: {
                index: 2,
                routes: [route("index"), route("settings"), route("qh")],
            },
            target: "app-stack",
        });
        // Any other prevented pop keeps the routes below the page.
        expect(
            planQuietHoursDiscard(state, "qh", GO_BACK).payload,
        ).toMatchObject({
            routes: [
                route("index"),
                route("settings"),
                route("hosted-dashboard"),
            ],
        });
    });
});

function Guard({ staged }: { readonly staged: boolean }) {
    useQuietHoursLeaveGuard(staged);
    return null;
}

async function mount(staged: boolean) {
    let renderer: ReactTestRenderer | undefined;
    const tree = (value: boolean) => (
        <ToastProvider>
            <ModalProvider>
                <Guard staged={value} />
                <ModalHost />
            </ModalProvider>
        </ToastProvider>
    );
    await act(async () => {
        renderer = create(tree(staged));
    });
    if (!renderer) throw new Error("guard did not mount");
    const mounted = renderer;
    const find = (testID: string) =>
        mounted.root.findAll(
            (node) =>
                node.props.testID === testID &&
                typeof node.props.onPress === "function",
        )[0];
    return {
        renderer: mounted,
        rerender: (value: boolean) =>
            act(async () => mounted.update(tree(value))),
        latest: () => {
            const call = prevent.calls.at(-1);
            if (!call) throw new Error("usePreventRemove not called");
            return call;
        },
        dialogShown: () =>
            mounted.root.findAll(
                (node) => node.props.testID === "quiet-hours-discard-dialog",
            ).length > 0,
        texts: () =>
            mounted.root
                .findAllByType(Text)
                .map((node) => [node.props.children].flat().join("")),
        press: async (testID: string) => {
            await act(async () => find(testID)?.props.onPress());
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 400));
            });
        },
        unmount: () => act(async () => mounted.unmount()),
    };
}

describe("useQuietHoursLeaveGuard", () => {
    test("guards only while changes are staged", async () => {
        const h = await mount(false);
        try {
            expect(h.latest()[0]).toBe(false);
            await h.rerender(true);
            expect(h.latest()[0]).toBe(true);
        } finally {
            await h.unmount();
        }
    });

    test("a prevented leave asks “Discard changes?”; Keep editing stays, Discard completes the leave", async () => {
        navigation.state = stack("index", "settings", "qh");
        const h = await mount(true);
        try {
            await act(async () => h.latest()[1]({ data: { action: GO_BACK } }));
            expect(h.dialogShown()).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    "Discard changes?",
                    "Your Quiet hours changes haven’t been applied.",
                    "Discard",
                    "Keep editing",
                ]),
            );
            await h.press("quiet-hours-keep-editing");
            expect(h.dialogShown()).toBe(false);
            expect(navigation.dispatch).not.toHaveBeenCalled();
            expect(h.latest()[0]).toBe(true);

            let guardAtDispatch: boolean | undefined;
            navigation.dispatch.mockImplementationOnce(() => {
                guardAtDispatch = h.latest()[0];
            });
            await act(async () => h.latest()[1]({ data: { action: GO_BACK } }));
            await h.press("quiet-hours-discard");
            expect(navigation.dispatch).toHaveBeenCalledTimes(1);
            expect(navigation.dispatch).toHaveBeenCalledWith(GO_BACK);
            // The guard was lifted before the completing dispatch.
            expect(guardAtDispatch).toBe(false);
        } finally {
            await h.unmount();
        }
    });

    test("a tab switch that pushed above the page: Keep editing returns, Discard resets to the switch's target", async () => {
        navigation.state = stack("index", "qh", "hosted-dashboard");
        const h = await mount(true);
        try {
            await act(async () =>
                h.latest()[1]({ data: { action: POP_TO_TOP } }),
            );
            await h.press("quiet-hours-keep-editing");
            expect(navigation.dispatch).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    type: "RESET",
                    payload: {
                        index: 1,
                        routes: [route("index"), route("qh")],
                    },
                }),
            );
            await act(async () =>
                h.latest()[1]({ data: { action: POP_TO_TOP } }),
            );
            await h.press("quiet-hours-discard");
            expect(navigation.dispatch).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    type: "RESET",
                    payload: {
                        index: 1,
                        routes: [route("index"), route("hosted-dashboard")],
                    },
                }),
            );
        } finally {
            await h.unmount();
        }
    });

    test("tab taps are held through the registry while staged; Discard lifts both guards, then replays the tap", async () => {
        navigation.state = stack("index", "settings", "qh");
        const h = await mount(false);
        const proceed = jest.fn();
        try {
            // Nothing staged: tab taps are not held.
            expect(holdNavigationLeave(proceed)).toBe(false);
            await h.rerender(true);
            await act(async () => {
                expect(holdNavigationLeave(proceed)).toBe(true);
            });
            expect(h.dialogShown()).toBe(true);
            await h.press("quiet-hours-keep-editing");
            expect(proceed).not.toHaveBeenCalled();
            expect(navigation.dispatch).not.toHaveBeenCalled();

            let state: { prevent: boolean; held: boolean } | undefined;
            proceed.mockImplementationOnce(() => {
                state = {
                    prevent: h.latest()[0],
                    held: holdNavigationLeave(() => {}),
                };
            });
            await act(async () => {
                holdNavigationLeave(proceed);
            });
            await h.press("quiet-hours-discard");
            expect(proceed).toHaveBeenCalledTimes(1);
            expect(state).toEqual({ prevent: false, held: false });
            expect(navigation.dispatch).not.toHaveBeenCalled();
        } finally {
            await h.unmount();
        }
        // Unmounted: nothing holds tab taps any more.
        expect(holdNavigationLeave(proceed)).toBe(false);
    });
});
