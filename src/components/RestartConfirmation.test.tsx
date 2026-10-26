import { act, create } from "react-test-renderer";

import { RestartConfirmation } from "@/src/components/RestartConfirmation";
import i18nService from "@/src/i18n/i18n";

it("retains explicit confirm/cancel actions and disables both while pending", async () => {
    i18nService.initI18n();
    const actions: string[] = [];
    const props = {
        onConfirm: () => {
            actions.push("confirm");
        },
        onCancel: () => {
            actions.push("cancel");
        },
    };
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(<RestartConfirmation {...props} />);
    });
    if (!renderer) throw new Error("Restart confirmation test did not mount");
    const mounted = renderer;
    try {
        const buttons = () =>
            mounted.root.findAll(
                (node) =>
                    typeof node.props.onPress === "function" &&
                    node.props.testID?.startsWith("runtime-settings-"),
                { deep: false },
            );
        await act(async () => {
            buttons()[1].props.onPress();
            buttons()[0].props.onPress();
        });
        expect(actions).toEqual(["cancel", "confirm"]);
        await act(async () => {
            mounted.update(<RestartConfirmation {...props} pending />);
        });
        expect(
            buttons().every((button) => button.props.disabled === true),
        ).toBe(true);
    } finally {
        await act(async () => {
            mounted.unmount();
        });
    }
});
