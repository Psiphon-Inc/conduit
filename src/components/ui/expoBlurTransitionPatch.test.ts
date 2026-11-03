import fs from "node:fs";
import path from "node:path";

// An outgoing screen's card blur target keeps painting through the Stack fade
// only with the expo-blur patch (see `CardBlurScope`). Expo links expo-blur
// as a prebuilt AAR unless it is built from source, and the AAR silently
// ignores the patched Kotlin. expo-blur 58 ships the fix: on upgrading, drop
// the patch, the `buildFromSource` entry and this test.
const root = path.resolve(__dirname, "../../..");

function readJson(file: string) {
    return JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
}

test("the expo-blur view transition patch targets the installed version and is built from source", () => {
    const { version } = readJson("node_modules/expo-blur/package.json");
    const patch = path.join(root, `patches/expo-blur+${version}.patch`);
    expect(fs.existsSync(patch)).toBe(true);
    expect(fs.readFileSync(patch, "utf8")).toContain(
        "override fun startViewTransition",
    );
    expect(
        readJson("package.json").expo.autolinking.android.buildFromSource,
    ).toContain("expo-blur");
});
