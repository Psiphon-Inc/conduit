import { createContext, useContext, useSyncExternalStore } from "react";

import type {
    InproxyRuntimeSettings,
    RuntimeSettingsSnapshot,
} from "@/src/inproxy/runtimeSettings";

/** Mounted once by the native InproxyProvider; no separate per-screen edit owners. */
export const RuntimeSettingsContext =
    createContext<InproxyRuntimeSettings | null>(null);

/** Shared staged edits and consent actions; byte rates are decimal bytes/s, times UTC HH:MM. */
export function useInproxyRuntimeSettings(): {
    owner: InproxyRuntimeSettings;
    state: RuntimeSettingsSnapshot;
} {
    const owner = useContext(RuntimeSettingsContext);
    if (!owner) throw new Error("Runtime settings require InproxyProvider");
    return {
        owner,
        state: useSyncExternalStore(
            owner.subscribe,
            owner.getSnapshot,
            owner.getSnapshot,
        ),
    };
}
