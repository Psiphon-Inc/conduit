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

/** Nondismissible entries ignore ordinary close/pop requests; completion must be explicit. */
export interface ModalOptions {
    readonly dismissible?: boolean;
    readonly initialFocusTestID?: string;
}

interface ModalEntry {
    readonly view: React.ReactNode;
    readonly options: ModalOptions;
    readonly id: number;
    readonly restoreFocus: () => void;
}

interface ModalActions {
    /** Replace the current modal (clears stack). */
    openModal: (view: React.ReactNode, options?: ModalOptions) => void;
    /** Close the entire modal (clears stack). */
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
            setStack([entry]);
        },
        [makeEntry],
    );

    const closeModal = React.useCallback(() => {
        setStack((previous) =>
            previous[previous.length - 1]?.options.dismissible === false
                ? previous
                : [],
        );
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

    React.useEffect(() => {
        if (Platform.OS !== "android" || !isOpen) {
            return;
        }

        const subscription = BackHandler.addEventListener(
            "hardwareBackPress",
            () => true,
        );
        return () => subscription.remove();
    }, [isOpen]);

    if (!ctx) {
        return null;
    }

    const entry = ctx.stack.length > 0 ? ctx.stack[ctx.stack.length - 1] : null;
    const topView = entry ? (
        <ModalFocusBoundary
            key={entry.id}
            initialFocusTestID={entry.options.initialFocusTestID}
            restoreFocus={entry.restoreFocus}
        >
            {entry.view}
        </ModalFocusBoundary>
    ) : null;

    if (Platform.OS === "android") {
        return isOpen ? (
            <View role="dialog" style={styles.androidOverlay}>
                {topView}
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
                {topView}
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
