import { act, create } from "react-test-renderer";

import {
    RestartConfirmation,
    RestartConfirmationDialogActions,
} from "@/src/components/RestartConfirmation";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";

it("dialog actions confirm/cancel, and pending blocks both", async () => {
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
        renderer = create(
            <>
                <RestartConfirmation layout="dialog" />
                <RestartConfirmationDialogActions {...props} />
            </>,
        );
    });
    if (!renderer) throw new Error("Restart confirmation test did not mount");
    const mounted = renderer;
    try {
        expect(JSON.stringify(mounted.toJSON())).toContain(
            translation.CONFIRM_CHANGES_I18N.string,
        );
        const button = (testID: string) =>
            mounted.root.findAll(
                (node) =>
                    node.props?.testID === testID &&
                    typeof node.props.onPress === "function" &&
                    node.props.accessibilityRole === "button",
            )[0];
        await act(async () => {
            button("runtime-settings-cancel").props.onPress();
            button("runtime-settings-confirm").props.onPress();
        });
        expect(actions).toEqual(["cancel", "confirm"]);
        await act(async () => {
            mounted.update(
                <RestartConfirmationDialogActions {...props} pending />,
            );
        });
        for (const testID of [
            "runtime-settings-cancel",
            "runtime-settings-confirm",
        ])
            expect(button(testID).props.disabled).toBe(true);
    } finally {
        await act(async () => {
            mounted.unmount();
        });
    }
});
