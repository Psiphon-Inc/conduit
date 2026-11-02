import { Text } from "react-native";
import { act, create } from "react-test-renderer";

import { RuntimeSettingsErrorBanner } from "@/src/components/RuntimeSettingsErrorBanner";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";

beforeAll(() => i18nService.initI18n());

test("a storage read failure says settings could not be loaded and Try again reloads", async () => {
    const reloads: string[] = [];
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(
            <RuntimeSettingsErrorBanner
                error="load-failed"
                onReload={() => reloads.push("reload")}
            />,
        );
    });
    if (!renderer) throw new Error("did not mount");
    expect(
        renderer.root.findAllByType(Text).map((node) => node.props.children),
    ).toContain(translation.RUNTIME_SETTINGS_LOAD_FAILED_I18N.string);
    const retry = renderer.root.findAll(
        (node) =>
            node.props.testID === "settings-runtime-reload" &&
            typeof node.props.onPress === "function",
    )[0];
    await act(async () => retry?.props.onPress());
    expect(reloads).toEqual(["reload"]);
    await act(async () => {
        renderer?.update(
            <RuntimeSettingsErrorBanner
                error="selection-failed"
                onReload={() => {}}
            />,
        );
    });
    expect(
        renderer.root.findAll(
            (node) => node.props.testID === "settings-runtime-reload",
        ),
    ).toHaveLength(0);
    expect(
        renderer.root.findAllByType(Text).map((node) => node.props.children),
    ).toContain(translation.RUNTIME_SETTINGS_FAILED_I18N.string);
    await act(async () => {
        renderer?.update(
            <RuntimeSettingsErrorBanner error={null} onReload={() => {}} />,
        );
    });
    expect(renderer.toJSON()).toBeNull();
    await act(async () => renderer?.unmount());
});
