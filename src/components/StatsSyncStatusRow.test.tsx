import { StyleSheet, Text, View } from "react-native";
import { act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS, type AppSkinId } from "@/src/appearance/appSkins";
import { StatsSyncStatusRow } from "@/src/components/StatsSyncStatusRow";
import i18nService from "@/src/i18n/i18n";

beforeAll(() => i18nService.initI18n());

// On the light skin's open sky no opaque text colour reaches APCA Lc 75, so
// the row carries the Home card glass behind the Home secondary text (;
// measured Lc 89–91 light / 79 dark on the composited lab sky).
test.each<AppSkinId>(["current", "classic-dark"])(
    "the sync row puts opaque Home secondary text on the Home card glass (%s)",
    async (skinId) => {
        const skin = APP_SKINS[skinId];
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(
                <AppSkinPreview skinId={skinId}>
                    <StatsSyncStatusRow
                        updatedAt="2026-10-27T13:28:00Z"
                        isSyncing={false}
                    />
                </AppSkinPreview>,
            );
        });
        if (!renderer) throw new Error("did not mount");
        const row = StyleSheet.flatten(
            renderer.root.findAllByType(View)[0].props.style,
        );
        expect(row.backgroundColor).toBe(skin.home.cardSurface);
        const updated = StyleSheet.flatten(
            renderer.root.findByType(Text).props.style,
        );
        expect(updated.color).toBe(skin.home.secondaryText);
        expect(updated.opacity).toBeUndefined();
        await act(async () => renderer?.unmount());
    },
);
