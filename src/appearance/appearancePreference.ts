import { z } from "zod";

import { type AppSkinId } from "@/src/appearance/appSkins";

/** Stable raw-text appearance preferences; `current` remains Classic Light. */
export const AppAppearancePreferenceSchema = z.enum([
    "current",
    "classic-dark",
    "match-system",
]);

/** Stored intent, distinct from the two resolved paint skins. */
export type AppAppearancePreference = z.infer<
    typeof AppAppearancePreferenceSchema
>;

/** Missing, invalid and legacy serialized values retain the Classic Light fallback. */
export function parseAppAppearancePreference(
    value: unknown,
): AppAppearancePreference {
    const parsed = AppAppearancePreferenceSchema.safeParse(value);
    return parsed.success ? parsed.data : "current";
}

/** Unknown system schemes resolve to light; explicit choices ignore the system. */
export function resolveAppAppearanceSkin(
    preference: AppAppearancePreference,
    colorScheme: string | null | undefined,
): AppSkinId {
    return preference === "match-system"
        ? colorScheme === "dark"
            ? "classic-dark"
            : "current"
        : preference;
}

/** Localized names belong to preferences, not the currently resolved paint. */
export const APP_APPEARANCE_LABELS: Readonly<
    Record<AppAppearancePreference, string>
> = {
    current: "SKIN_CURRENT_I18N.string",
    "classic-dark": "SKIN_CLASSIC_DARK_I18N.string",
    "match-system": "SKIN_MATCH_SYSTEM_I18N.string",
};
