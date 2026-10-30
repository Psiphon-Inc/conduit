import { APP_SKINS } from "@/src/appearance/appSkins";

// Expo config plugin (CommonJS, runs at prebuild); required for its pure
// resource helpers and colours.
const accentPlugin = require("../../plugins/withConduitAndroidAccent");

describe("Android native accent (plugins/withConduitAndroidAccent.js)", () => {
    it("is the skins' deep purple by day and Classic Dark's accent at night", () => {
        expect(accentPlugin.CONDUIT_ANDROID_ACCENT).toEqual({
            light: APP_SKINS.current.home.actionPrimary,
            dark: APP_SKINS["classic-dark"].accent.toUpperCase(),
        });
        expect(accentPlugin.CONDUIT_ANDROID_ACCENT.light).toBe(
            APP_SKINS.current.home.outlineBorder,
        );
        expect(accentPlugin.CONDUIT_ANDROID_ACCENT.dark).toBe(
            APP_SKINS["classic-dark"].home.outlineBorder,
        );
    });

    it("writes conduitAccent into colors.xml", () => {
        const colors = accentPlugin.applyConduitAccentColor(
            { resources: {} },
            "#4E3677",
        );
        expect(colors.resources.color).toEqual([
            { $: { name: "conduitAccent" }, _: "#4E3677" },
        ]);
    });

    it("points AppTheme's accent and activated-control colours at it", () => {
        const styles = accentPlugin.applyConduitAccentTheme({
            resources: {
                style: [
                    {
                        $: { name: "AppTheme", parent: "Theme.EdgeToEdge" },
                        item: [],
                    },
                ],
            },
        });
        const appTheme = styles.resources.style.find(
            (style: { $: { name: string } }) => style.$.name === "AppTheme",
        );
        expect(
            Object.fromEntries(
                appTheme.item.map(
                    (item: { $: { name: string }; _: string }) => [
                        item.$.name,
                        item._,
                    ],
                ),
            ),
        ).toEqual({
            colorAccent: "@color/conduitAccent",
            colorControlActivated: "@color/conduitAccent",
            "android:colorAccent": "@color/conduitAccent",
            "android:colorControlActivated": "@color/conduitAccent",
        });
        // Idempotent on a second prebuild pass.
        expect(accentPlugin.applyConduitAccentTheme(styles)).toEqual(styles);
    });
});
