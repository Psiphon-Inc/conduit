import { Platform, type ViewProps } from "react-native";

import type { AppSkinId } from "@/src/appearance/appSkins";

/** react-native-web maps `dataSet` to `data-*` attributes; RN's types omit it. */
export interface WebDataSetProps extends ViewProps {
    readonly dataSet?: Readonly<Record<string, string>>;
}

/**
 * Marks a card surface (`skin.home.cardSurface` fill) for the web APCA
 * verifiers: renders `data-glass-card="<skin id>"` on web, nothing on native.
 * Text whose nearest painted surface is a `current` glass card gets the
 * approved Lc 55 floor (`visual/lib.mjs`, `app-appearance.md`). Put it
 * only on the view that paints the card fill — never on modals, toasts, the
 * nav, the tour callout, buttons or inner tiles.
 */
export function glassCardMarker(skinId: AppSkinId): WebDataSetProps {
    if (Platform.OS !== "web") return {};
    return { dataSet: { glassCard: skinId } };
}

/**
 * Marks a translucent tint inside a glass card (`skin.home.tileSurface`: the
 * Home pool tiles, Station settings panel, pairing language list) as part
 * of the card for the web APCA verifiers: renders
 * `data-glass-card-tint="<skin id>"` on web. The verifiers look through a
 * `current` tint to the surface beneath it, so tile text inside a light glass
 * card gets the card floor while a tint anywhere else gets none. Never put it
 * on filled buttons, chips, tracks or anything opaque.
 */
export function glassCardTintMarker(skinId: AppSkinId): WebDataSetProps {
    if (Platform.OS !== "web") return {};
    return { dataSet: { glassCardTint: skinId } };
}

/**
 * Marks the floating nav's glass (pill and Ryve button) for the web APCA
 * verifiers: renders `data-nav-glass="<skin id>"` on web. Labels and icons
 * inside a `current` nav glass get the approved nav-label exception
 * (`visual/lib.mjs`, `app-appearance.md`): Figma's 40% fill cannot keep Lc
 * 75 over dark content scrolling beneath.
 */
export function navGlassMarker(skinId: AppSkinId): WebDataSetProps {
    if (Platform.OS !== "web") return {};
    return { dataSet: { navGlass: skinId } };
}
