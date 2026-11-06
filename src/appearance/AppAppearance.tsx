import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import React from "react";
import { Appearance } from "react-native";

import {
    APP_SKINS,
    type AppSkinId,
    type AppSkinTokens,
} from "@/src/appearance/appSkins";
import {
    type AppAppearancePreference,
    DEFAULT_APP_APPEARANCE_PREFERENCE,
    resolveAppAppearanceSkin,
} from "@/src/appearance/appearancePreference";
import { notifyAppearanceCommitted } from "@/src/appearance/appearanceTransition";
import {
    type SkinPreferenceStorage,
    loadAppSkinPreference,
    saveAppSkinPreference,
} from "@/src/appearance/skinPreference";
import { QUERYKEY_APP_SKIN } from "@/src/constants";
import { sharedStyles } from "@/src/styles";

const skinQueryKey = [QUERYKEY_APP_SKIN];

/** OS appearance subscription capability; React Native Web uses live matchMedia events. */
export interface SystemAppearance {
    readonly getColorScheme: () => string | null | undefined;
    readonly addChangeListener: (listener: () => void) => {
        remove: () => void;
    };
}

interface AppAppearanceValue {
    readonly preference: AppAppearancePreference;
    readonly selectPreference: (preference: AppAppearancePreference) => void;
    readonly skin: AppSkinTokens;
    /** Startup may reveal the app after the persisted skin has resolved or failed. */
    readonly hydrated: boolean;
    readonly persistence: "idle" | "saving" | "saved" | "unavailable";
    readonly selectSkin: (skinId: AppSkinId) => void;
}

// Static consumers/tests outside the app shell retain the original appearance.
const AppAppearanceContext = React.createContext<AppAppearanceValue>({
    preference: "current",
    selectPreference: () => {},
    skin: APP_SKINS.current,
    hydrated: true,
    persistence: "idle",
    selectSkin: () => {},
});

/** Owns preference hydration and ordered writes inside the app query provider. */
export function AppAppearanceProvider({
    children,
    storage = AsyncStorage,
    systemAppearance = Appearance,
}: {
    children: React.ReactNode;
    storage?: SkinPreferenceStorage;
    systemAppearance?: SystemAppearance;
}) {
    const subscribe = React.useCallback(
        (listener: () => void) => {
            const subscription = systemAppearance.addChangeListener(listener);
            return () => subscription.remove();
        },
        [systemAppearance],
    );
    const colorScheme = React.useSyncExternalStore(
        subscribe,
        systemAppearance.getColorScheme,
        () => null,
    );
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: skinQueryKey,
        queryFn: async () => (await loadAppSkinPreference(storage)).skinId,
        staleTime: Infinity,
        gcTime: Infinity,
        // This is local storage, not a network request. Offline startup must read it.
        networkMode: "always",
    });
    const [persistence, setPersistence] =
        React.useState<AppAppearanceValue["persistence"]>("idle");
    const writes = React.useRef(Promise.resolve());
    const selectionVersion = React.useRef(0);
    const selectPreference = React.useCallback(
        (skinId: AppAppearancePreference) => {
            // Cancel hydration before publishing so a late read cannot undo a tap.
            void queryClient.cancelQueries({ queryKey: skinQueryKey });
            queryClient.setQueryData(skinQueryKey, skinId);
            setPersistence("saving");
            const version = ++selectionVersion.current;
            writes.current = writes.current.then(async () => {
                const result = await saveAppSkinPreference(skinId, storage);
                if (selectionVersion.current === version) {
                    setPersistence(result.status);
                }
            });
        },
        [queryClient, storage],
    );
    // Until the stored choice loads (or when none exists), follow the system.
    const preference = query.data ?? DEFAULT_APP_APPEARANCE_PREFERENCE;
    const value = React.useMemo<AppAppearanceValue>(
        () => ({
            preference,
            selectPreference,
            skin: APP_SKINS[resolveAppAppearanceSkin(preference, colorScheme)],
            hydrated: !query.isPending,
            persistence,
            selectSkin: selectPreference,
        }),
        [
            preference,
            query.isPending,
            persistence,
            selectPreference,
            colorScheme,
        ],
    );
    // Lets a snapshot crossfade (web View Transitions) wait for the new paint.
    React.useLayoutEffect(() => {
        notifyAppearanceCommitted();
    }, [value.preference, value.skin]);
    return (
        <AppAppearanceContext.Provider value={value}>
            {children}
        </AppAppearanceContext.Provider>
    );
}

/** Supplies active skin paint and the immediate, persisted selection action. */
export function useAppAppearance(): AppAppearanceValue {
    return React.useContext(AppAppearanceContext);
}

/** Overrides visual lab paint without reading or writing the saved preference. */
export function AppSkinPreview({
    skinId,
    children,
}: {
    skinId: AppSkinId;
    children: React.ReactNode;
}) {
    const value = React.useMemo<AppAppearanceValue>(
        () => ({
            preference: skinId,
            selectPreference: () => {},
            skin: APP_SKINS[skinId],
            hydrated: true,
            persistence: "idle",
            selectSkin: () => {},
        }),
        [skinId],
    );
    return (
        <AppAppearanceContext.Provider value={value}>
            {children}
        </AppAppearanceContext.Provider>
    );
}

/** Preserves shared layout styles while making their text/surface roles skin-aware. */
export function useAppearanceStyles(): typeof sharedStyles {
    const { skin } = useAppAppearance();
    return React.useMemo(
        () => ({
            ...sharedStyles,
            blackText: { color: skin.text },
            greyText: { color: skin.mutedText },
            purpleText: { color: skin.accent },
            whiteBg: { backgroundColor: skin.sharedSurface },
            greyBorderBottom: {
                ...sharedStyles.greyBorderBottom,
                borderColor: skin.border,
            },
            greyBorderTop: {
                ...sharedStyles.greyBorderTop,
                borderColor: skin.border,
            },
            purpleBorder: {
                ...sharedStyles.purpleBorder,
                borderColor: skin.accent,
            },
        }),
        [skin],
    );
}
