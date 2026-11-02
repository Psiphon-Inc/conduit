import { act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS } from "@/src/appearance/appSkins";
import {
    TEXT_INPUT_SELECTION_ALPHA,
    type TextInputAccentProps,
    resolveTextInputAccent,
    useTextInputAccent,
} from "@/src/components/ui/textInputAccent";

describe("text input accent", () => {
    it("Android: opaque deep-purple cursor and handles, translucent highlight", () => {
        expect(resolveTextInputAccent("#4E3677", "android")).toEqual({
            cursorColor: "#4E3677",
            selectionHandleColor: "#4E3677",
            selectionColor: `rgba(78,54,119,${TEXT_INPUT_SELECTION_ALPHA})`,
        });
    });

    it("iOS and web: one opaque selectionColor (cursor, handles; highlight derived)", () => {
        for (const os of ["ios", "web"]) {
            expect(resolveTextInputAccent("#4E3677", os)).toEqual({
                selectionColor: "#4E3677",
            });
        }
    });

    it.each(["current", "classic-dark"] as const)(
        "%s skin uses home.outlineBorder (deep purple light, #9DBCCA dark)",
        async (skinId) => {
            let props: TextInputAccentProps | null = null;
            function Probe() {
                props = useTextInputAccent();
                return null;
            }
            let renderer!: ReturnType<typeof create>;
            await act(async () => {
                renderer = create(
                    <AppSkinPreview skinId={skinId}>
                        <Probe />
                    </AppSkinPreview>,
                );
            });
            expect(props).toEqual(
                resolveTextInputAccent(APP_SKINS[skinId].home.outlineBorder),
            );
            expect(APP_SKINS[skinId].home.outlineBorder).toBe(
                skinId === "current" ? "#4E3677" : "#9DBCCA",
            );
            await act(async () => renderer.unmount());
        },
    );
});
