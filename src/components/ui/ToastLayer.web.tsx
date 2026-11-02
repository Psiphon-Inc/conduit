import React from "react";

import { ToastLayerContext } from "@/src/components/ui/ToastLayerContext";

// React DOM ships without declarations in this project; constrain the package interop here.
const {
    createPortal,
}: {
    createPortal: (
        children: React.ReactNode,
        target: Element,
    ) => React.ReactPortal;
} = require("react-dom");

/** Render above modal content inside its portal, preserving focus trapping for toast actions. */
export function ToastLayer({
    children,
}: {
    readonly children: React.ReactNode;
}) {
    const layer = React.useContext(ToastLayerContext);
    return layer?.target ? createPortal(children, layer.target) : children;
}
