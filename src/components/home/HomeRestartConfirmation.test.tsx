import { type ReactTestInstance, act, create } from "react-test-renderer";

import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { HomeRestartConfirmation } from "@/src/components/home/HomeRestartConfirmation";
import i18nService from "@/src/i18n/i18n";
import { InproxyRuntimeSettings } from "@/src/inproxy/runtimeSettings";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";

jest.mock("expo-haptics", () => ({
    impactAsync: jest.fn(),
    ImpactFeedbackStyle: { Medium: "medium" },
}));

beforeAll(() => i18nService.initI18n());

function within(ancestor: ReactTestInstance, testID: string) {
    return ancestor.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
        { deep: false },
    );
}

test("restart consent renders Cancel/Confirm in the pinned actions, unchanged in behaviour", async () => {
    let release: (() => void) | undefined;
    const owner = new InproxyRuntimeSettings(getDefaultInproxyParameters(), {
        async select(_next, guard) {
            const permission = guard.check();
            if (permission !== "current") return permission;
            guard.persisted();
            guard.dispatching();
            await new Promise<void>((resolve) => (release = resolve));
            return "dispatched";
        },
    });
    owner.replaceBaseline(getDefaultInproxyParameters(), { persisted: true });
    owner.observe("RUNNING", null);
    owner.stage({ maxClients: 9 });
    expect(owner.release()).toBe("confirmation-required");

    let modal: ReturnType<typeof useModal> | undefined;
    function Probe() {
        modal = useModal();
        return null;
    }
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(
            <ModalProvider>
                <Probe />
                <ModalHost />
            </ModalProvider>,
        );
    });
    const root = renderer!.root;
    try {
        await act(async () =>
            modal?.openModal(<HomeRestartConfirmation owner={owner} />, {
                dismissible: false,
                initialFocusTestID: "runtime-settings-cancel",
            }),
        );
        const actions = root.find(
            (node) => node.props.testID === "home-restart-confirmation-actions",
        );
        const content = root.find(
            (node) => node.props.testID === "home-restart-confirmation-content",
        );
        for (const id of [
            "runtime-settings-cancel",
            "runtime-settings-confirm",
        ])
            expect(within(actions, id)).toHaveLength(1);
        expect(within(content, "runtime-settings-confirm")).toHaveLength(0);

        await act(async () =>
            within(actions, "runtime-settings-confirm")[0].props.onPress(),
        );
        expect(owner.getSnapshot().phase).toBe("applying");
        const pendingActions = root.find(
            (node) => node.props.testID === "home-restart-confirmation-actions",
        );
        for (const id of [
            "runtime-settings-cancel",
            "runtime-settings-confirm",
        ])
            expect(
                within(pendingActions, id).map(
                    (node) => node.props.disabled || node.props.loading,
                ),
            ).toEqual([true]);
        await act(async () => release?.());
    } finally {
        await act(async () => renderer?.unmount());
        owner.dispose();
    }
});
