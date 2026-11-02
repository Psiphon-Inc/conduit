/*
 * Copyright (c) 2025, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import React from "react";
import { BackHandler, Modal, Platform, StyleSheet, View } from "react-native";

import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary";
import { useReducedMotionPreference } from "@/src/hooks";

/**
 * Nondismissible entries ignore ordinary close/pop/open requests; completion
 * must be explicit. `onRequestClose` handles Android hardware Back and web
 * Escape for a dismissible top entry. Content may instead register its own
 * handler with `useModalRequestClose`, which applies to any entry because
 * the content decides (it registers none while work is pending); without
 * either, both stay ignored. Panels default their own dismissibility from
 * the entry (`useModalEntryDismissible`), so content inside a
 * `dismissible: false` entry registers no handler unless it explicitly
 * opts in.
 */
export interface ModalOptions {
    readonly dismissible?: boolean;
    readonly initialFocusTestID?: string;
    readonly onRequestClose?: () => void;
}

interface ModalEntry {
    readonly view: React.ReactNode;
    readonly options: ModalOptions;
    readonly id: number;
    readonly restoreFocus: () => void;
    /** Content-registered Back/Escape handler; takes precedence over options. */
    readonly requestClose: { current: (() => void) | null };
}

interface ModalActions {
    /** Replace the current modal; entries from the topmost nondismissible one down are kept. */
    openModal: (view: React.ReactNode, options?: ModalOptions) => void;
    /** Close dismissible entries down to the topmost nondismissible one (or all). */
    closeModal: () => void;
    /** Explicit operation completion releases even a nondismissible modal. */
    completeModal: () => void;
    /** Push a new view on top of the current one; popModal returns to it. */
    pushModal: (view: React.ReactNode, options?: ModalOptions) => void;
    /** Pop back to the previous view, or close if the stack is empty. */
    popModal: () => void;
    isOpen: boolean;
}

interface ModalInternalContext extends ModalActions {
    stack: ModalEntry[];
}

const ModalContext = React.createContext<ModalInternalContext | null>(null);
const ModalEntryContext = React.createContext<ModalEntry | null>(null);

/** Entries from the bottom through the topmost nondismissible entry. */
function retainPending(stack: readonly ModalEntry[]): ModalEntry[] {
    for (let index = stack.length - 1; index >= 0; index--) {
        if (stack[index].options.dismissible === false)
            return stack.slice(0, index + 1);
    }
    return [];
}

/**
 * Back/Escape go to the content-registered handler when there is one: the
 * content owns that decision and registers none while work is pending (e.g.
 * an idle Sign out confirm cancels). Otherwise `options.onRequestClose`, which
 * nondismissible entries ignore; without either, Back/Escape are ignored.
 */
function requestEntryClose(entry: ModalEntry | null): void {
    if (!entry) return;
    if (entry.requestClose.current) {
        entry.requestClose.current();
        return;
    }
    if (entry.options.dismissible !== false) entry.options.onRequestClose?.();
}

/**
 * Registers the calling modal content's Back/Escape handler with its
 * ModalStore entry (replacing next-tick BackHandler ordering); pass null while
 * Back/Escape must be ignored (pending work). Returns false outside a
 * ModalStore entry so isolated content can handle input itself.
 */
export function useModalRequestClose(handler: (() => void) | null): boolean {
    const slot = React.useContext(ModalEntryContext)?.requestClose ?? null;
    React.useEffect(() => {
        if (!slot) return;
        slot.current = handler;
        return () => {
            if (slot.current === handler) slot.current = null;
        };
    }, [handler, slot]);
    return slot !== null;
}

/**
 * The enclosing ModalStore entry's dismissibility (`dismissible` option,
 * default true), or null outside an entry. Panels use it as their default so
 * a pending (`dismissible: false`) entry offers no scrim/Escape/Back
 * dismissal unless the panel explicitly overrides it.
 */
export function useModalEntryDismissible(): boolean | null {
    const entry = React.useContext(ModalEntryContext);
    return entry ? entry.options.dismissible !== false : null;
}

/**
 * Whether an app modal is open; false outside a ModalProvider. For UI that
 * must wait for modals without needing the actions (the Home tour).
 */
export function useIsModalOpen(): boolean {
    return React.useContext(ModalContext)?.isOpen ?? false;
}

/** Shared modal actions; completeModal releases a pending destructive modal. */
export function useModal(): ModalActions {
    const ctx = React.useContext(ModalContext);
    if (!ctx) {
        throw new Error("useModal must be used within a ModalProvider");
    }
    return ctx;
}

/**
 * Provides modal open/close/push/pop actions. Does NOT render the modal
 * itself — place a <ModalHost /> deeper in the tree where all app contexts
 * are available so modal content can access them.
 */
export function ModalProvider({ children }: { children: React.ReactNode }) {
    const [stack, setStack] = React.useState<ModalEntry[]>([]);
    const sequence = React.useRef(0);
    const makeEntry = React.useCallback(
        (view: React.ReactNode, options: ModalOptions): ModalEntry => {
            const trigger =
                Platform.OS === "web" && typeof document !== "undefined"
                    ? document.activeElement
                    : null;
            return {
                view,
                options,
                id: ++sequence.current,
                requestClose: { current: null },
                restoreFocus: () => {
                    if (
                        typeof HTMLElement !== "undefined" &&
                        trigger instanceof HTMLElement &&
                        trigger.isConnected
                    )
                        trigger.focus();
                },
            };
        },
        [],
    );

    const openModal = React.useCallback(
        (view: React.ReactNode, options: ModalOptions = {}) => {
            const entry = makeEntry(view, options);
            setStack((previous) => [...retainPending(previous), entry]);
        },
        [makeEntry],
    );

    // Stack guard: a dismissible entry above a pending (nondismissible) one
    // closes back to it; the pending entry is only released by completeModal.
    const closeModal = React.useCallback(() => {
        setStack((previous) => {
            const retained = retainPending(previous);
            return retained.length === previous.length ? previous : retained;
        });
    }, []);
    const completeModal = React.useCallback(() => setStack([]), []);

    const pushModal = React.useCallback(
        (view: React.ReactNode, options: ModalOptions = {}) => {
            const entry = makeEntry(view, options);
            setStack((prev) => [...prev, entry]);
        },
        [makeEntry],
    );

    const popModal = React.useCallback(() => {
        setStack((prev) => {
            if (prev[prev.length - 1]?.options.dismissible === false)
                return prev;
            if (prev.length <= 1) {
                return [];
            }
            return prev.slice(0, -1);
        });
    }, []);

    const isOpen = stack.length > 0;

    const value = React.useMemo<ModalInternalContext>(
        () => ({
            openModal,
            closeModal,
            completeModal,
            pushModal,
            popModal,
            isOpen,
            stack,
        }),
        [
            openModal,
            closeModal,
            completeModal,
            pushModal,
            popModal,
            isOpen,
            stack,
        ],
    );

    return (
        <ModalContext.Provider value={value}>{children}</ModalContext.Provider>
    );
}

/**
 * Renders the actual modal. Place this inside the innermost provider
 * so modal content inherits all app contexts (ConduitActions, etc.).
 */
export function ModalHost() {
    const reducedMotion = useReducedMotionPreference();
    const ctx = React.useContext(ModalContext);
    const isOpen = (ctx?.stack.length ?? 0) > 0;
    const entry =
        ctx && ctx.stack.length > 0 ? ctx.stack[ctx.stack.length - 1] : null;
    const topEntry = React.useRef(entry);
    topEntry.current = entry;

    // One host-level Back handler: always consumed while a modal is open and
    // routed to the top entry's policy (`requestEntryClose`).
    React.useEffect(() => {
        if (Platform.OS !== "android" || !isOpen) {
            return;
        }

        const subscription = BackHandler.addEventListener(
            "hardwareBackPress",
            () => {
                requestEntryClose(topEntry.current);
                return true;
            },
        );
        return () => subscription.remove();
    }, [isOpen]);

    const requestTopClose = React.useCallback(
        () => requestEntryClose(topEntry.current),
        [],
    );

    if (!ctx) {
        return null;
    }

    // Every entry stays mounted in one keyed list: pushing a view keeps the
    // one below alive (inert and hidden from assistive technology) and
    // popping returns to the same instance, so it neither replays its open
    // animation nor re-reads its data. Only the top entry is interactive and
    // owns focus, Escape and the toast layer.
    const layers = ctx.stack.map((layer) => {
        const top = layer === entry;
        return (
            <ModalEntryContext.Provider key={layer.id} value={layer}>
                <View
                    pointerEvents={top ? "auto" : "none"}
                    aria-hidden={top ? undefined : true}
                    accessibilityElementsHidden={!top}
                    importantForAccessibility={
                        top ? "auto" : "no-hide-descendants"
                    }
                    style={StyleSheet.absoluteFill}
                >
                    <ModalFocusBoundary
                        active={top}
                        initialFocusTestID={layer.options.initialFocusTestID}
                        restoreFocus={layer.restoreFocus}
                        onRequestClose={requestTopClose}
                    >
                        {layer.view}
                    </ModalFocusBoundary>
                </View>
            </ModalEntryContext.Provider>
        );
    });

    if (Platform.OS === "android") {
        return isOpen ? (
            <View role="dialog" style={styles.androidOverlay}>
                {layers}
            </View>
        ) : null;
    }

    // RN Web can retain its invisible portal if Reduce Motion cancels a closing
    // animation. Unmount closed web modals so they cannot intercept later clicks.
    if (Platform.OS === "web" && !isOpen) return null;

    return (
        <Modal
            animationType={reducedMotion ? "none" : "fade"}
            visible={isOpen}
            transparent={true}
            onRequestClose={() => {}}
        >
            <View style={{ flex: 1, backgroundColor: "transparent" }}>
                {layers}
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    androidOverlay: {
        ...StyleSheet.absoluteFill,
        backgroundColor: "transparent",
        elevation: 1000,
        zIndex: 1000,
    },
});
