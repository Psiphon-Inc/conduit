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
import { Image } from "expo-image";
import React from "react";
import { StyleSheet, View } from "react-native";

/**
 * Width / height of the startup wordmark assets. Both are cropped to the
 * wordmark's bounds (678×152 px of the original 750×750 GIF canvas), so the
 * caller's box width is the visible wordmark width.
 */
export const CONDUIT_LOADER_ASPECT_RATIO = 678 / 152;

/**
 * When the play-once GIF swaps to the static final frame, measured from its
 * `onLoad`. The GIF (`conduit-splash-once.gif`, frames 0–63 of
 * `conduit-splash.gif` with their original durations and no loop) finishes
 * typing at 1670 ms and holds the full logo until 2130 ms; 1900 ms is the
 * middle of that hold, so the pixel-identical swap is invisible even when the
 * decoder starts a little before or after `onLoad`, and a decoder that loops
 * anyway can never replay the typing.
 */
export const CONDUIT_LOADER_HOLD_SWAP_MS = 1900;

export type PsiphonConduitLoadingVariant = "animated" | "static";

const ANIMATED_SOURCE = require("@/assets/images/conduit-splash-once.gif");
const FINAL_FRAME_SOURCE = require("@/assets/images/conduit-splash-final.png");

/**
 * Startup wordmark. `animated` plays the "C" draw-in and "Conduit" typing
 * once and then holds the full logo; `static` shows only the full-logo final
 * frame (Reduce Motion, the mock E2E build, and loader re-entry). Fills its
 * parent; size the parent with {@link CONDUIT_LOADER_ASPECT_RATIO}.
 */
export function PsiphonConduitLoading({
    variant,
    onLoad,
}: {
    variant: PsiphonConduitLoadingVariant;
    /** Called once when the first displayed image has loaded. */
    onLoad?: () => void;
}) {
    const [holding, setHolding] = React.useState(variant === "static");
    const onLoadRef = React.useRef(onLoad);
    onLoadRef.current = onLoad;
    const loadedRef = React.useRef(false);
    const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
        null,
    );

    React.useEffect(
        () => () => {
            if (holdTimerRef.current !== null) {
                clearTimeout(holdTimerRef.current);
            }
        },
        [],
    );

    const notifyLoaded = React.useCallback(() => {
        if (loadedRef.current) return;
        loadedRef.current = true;
        onLoadRef.current?.();
    }, []);

    const handleAnimatedLoad = React.useCallback(() => {
        if (loadedRef.current) return;
        notifyLoaded();
        holdTimerRef.current = setTimeout(
            () => setHolding(true),
            CONDUIT_LOADER_HOLD_SWAP_MS,
        );
    }, [notifyLoaded]);

    // A GIF that fails to decode falls back to the final frame at once, and
    // counts as loaded so the caller's minimum-display clock starts instead of
    // waiting for its no-onLoad timeout over an empty box.
    const handleAnimatedError = React.useCallback(() => {
        if (holdTimerRef.current !== null) {
            clearTimeout(holdTimerRef.current);
            holdTimerRef.current = null;
        }
        setHolding(true);
        notifyLoaded();
    }, [notifyLoaded]);

    return (
        <View style={StyleSheet.absoluteFill}>
            {/* The final frame stays mounted (hidden) under the GIF so it is
            already decoded when the hold swaps to it. */}
            <Image
                testID="startup-loader-final-frame"
                source={FINAL_FRAME_SOURCE}
                style={[StyleSheet.absoluteFill, { opacity: holding ? 1 : 0 }]}
                contentFit="contain"
                onLoad={variant === "static" ? notifyLoaded : undefined}
            />
            {variant === "animated" && !holding ? (
                <Image
                    testID="startup-loader-animation"
                    source={ANIMATED_SOURCE}
                    style={StyleSheet.absoluteFill}
                    contentFit="contain"
                    onLoad={handleAnimatedLoad}
                    onError={handleAnimatedError}
                />
            ) : null}
        </View>
    );
}
