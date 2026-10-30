// Conduit's accent for Android system widgets, re-applied on every
// `expo prebuild` (android/ is generated, see withConduitAndroid.js).
//
// The app theme (`AppTheme` → react-native-edge-to-edge `Theme.EdgeToEdge`
// → `Theme.AppCompat.DayNight.NoActionBar`) never set `colorAccent`, so
// AppCompat's default applied: `@color/accent_material_light` #009688 (teal)
// in day and `accent_material_dark` #80CBC4 at night. That accent is what
// the system time picker dialog (header selection, clock hand and selector,
// OK/Cancel) and EditText cursors, selection handles and highlights fell
// back to — the "Android greenish" colour.
//
// Setting `colorAccent`/`colorControlActivated` (and their `android:`
// framework twins, which the framework TimePickerDialog and AlertDialog
// buttons read) on AppTheme recolours all of them. Night values live in
// values-night because the dialog follows the system night mode (the app's
// skin does not drive `Appearance.setColorScheme`; app.json is
// `userInterfaceStyle: "automatic"`).
const {
    AndroidConfig,
    withAndroidColors,
    withAndroidColorsNight,
    withAndroidStyles,
} = require("expo/config-plugins");

/**
 * Day: Classic Light's deep purple (`appSkins.ts` `home.actionPrimary` /
 * `home.outlineBorder` / `accent` = `palette.purple`, Figma `#4E3677`):
 * 9.9:1 against the white dialog and under white header/selected text.
 * Night: Classic Dark's `accent` (#9DBCCA): 5.0:1 on AppCompat's dark dialog
 * (#424242), where the deep purple measures 1.0:1 and Conduit's lighter
 * purple (#9C81C9) 3.1:1 — too low for the OK/Cancel text.
 * `src/appearance/nativeAccent.test.ts` pins both to the skin tokens.
 */
const CONDUIT_ANDROID_ACCENT = { light: "#4E3677", dark: "#9DBCCA" };
const ACCENT_COLOR_NAME = "conduitAccent";

const THEME_ITEMS = [
    "colorAccent",
    "colorControlActivated",
    "android:colorAccent",
    "android:colorControlActivated",
];

function applyConduitAccentColor(colors, value) {
    return AndroidConfig.Colors.assignColorValue(colors, {
        name: ACCENT_COLOR_NAME,
        value,
    });
}

function applyConduitAccentTheme(styles) {
    for (const name of THEME_ITEMS) {
        styles = AndroidConfig.Styles.assignStylesValue(styles, {
            add: true,
            parent: AndroidConfig.Styles.getAppThemeGroup(),
            name,
            value: `@color/${ACCENT_COLOR_NAME}`,
        });
    }
    return styles;
}

function withConduitAndroidAccent(config) {
    config = withAndroidColors(config, (config) => {
        config.modResults = applyConduitAccentColor(
            config.modResults,
            CONDUIT_ANDROID_ACCENT.light,
        );
        return config;
    });
    config = withAndroidColorsNight(config, (config) => {
        config.modResults = applyConduitAccentColor(
            config.modResults,
            CONDUIT_ANDROID_ACCENT.dark,
        );
        return config;
    });
    config = withAndroidStyles(config, (config) => {
        config.modResults = applyConduitAccentTheme(config.modResults);
        return config;
    });
    return config;
}

module.exports = withConduitAndroidAccent;
module.exports.CONDUIT_ANDROID_ACCENT = CONDUIT_ANDROID_ACCENT;
module.exports.applyConduitAccentColor = applyConduitAccentColor;
module.exports.applyConduitAccentTheme = applyConduitAccentTheme;
