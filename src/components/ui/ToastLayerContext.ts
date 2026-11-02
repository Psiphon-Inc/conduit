import React from "react";

/** Web modal boundary registers its DOM surface so toast actions remain inside the focus trap. */
export const ToastLayerContext = React.createContext<{
    readonly target: HTMLElement | null;
    readonly register: (target: HTMLElement) => () => void;
} | null>(null);
