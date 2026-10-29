import { Platform, type ViewProps } from "react-native";

import type { AppSkinId } from "@/src/appearance/appSkins";

/**
 * Marks a card surface (`skin.home.cardSurface` fill) for the web APCA
 * verifiers: renders `data-glass-card="<skin id>"` on web, nothing on native.
 * Text whose nearest painted surface is a `current` glass card gets the
 * approved Lc 55 floor (`visual/lib.mjs`, `app-appearance.md`). Put it
 * only on the view that paints the card fill — never on modals, toasts, the
 * nav, the tour callout, buttons or inner tiles.
 */
export function glassCardMarker(skinId: AppSkinId): ViewProps {
    if (Platform.OS !== "web") return {};
    // react-native-web maps `dataSet` to `data-*`; RN's types omit it.
    return { dataSet: { glassCard: skinId } } as unknown as ViewProps;
}
