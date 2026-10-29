/*
 * Copyright (c) 2024, Psiphon Inc.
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
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRootNavigationState, useRouter } from "expo-router";
import React from "react";
import { Text, View, useWindowDimensions } from "react-native";
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useAuthContext } from "@/src/auth/context";
import { isE2EReducedMotion } from "@/src/common/e2e";
import { wrapError } from "@/src/common/errors";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { SkyBox } from "@/src/components/SkyBox";
import {
    CONDUIT_LOADER_ASPECT_RATIO,
    PsiphonConduitLoading,
    type PsiphonConduitLoadingVariant,
} from "@/src/components/canvas/PsiphonConduitLoading";
import {
    APP_MAX_CONTENT_WIDTH,
    ASYNCSTORAGE_HAS_ONBOARDED_KEY,
    CURRENT_STORAGE_VERSION,
} from "@/src/constants";
import { applyMigrations } from "@/src/migrations";

/**
 * Minimum time the startup loader stays up, measured from the wordmark
 * image's `onLoad` and run concurrently with startup work. The play-once
 * wordmark finishes typing at 1670 ms, so 2000 ms always shows the complete
 * "C Conduit" logo for at least ~330 ms.
 */
const LOADER_MIN_DISPLAY_MS = 2000;
/** Reduce Motion shows the static final frame, so only a short hold. */
const LOADER_REDUCED_MOTION_MIN_DISPLAY_MS = 800;
/**
 * If the wordmark never reports `onLoad` (decode failure), stop waiting for it
 * this long after the loader mounts so startup still proceeds.
 */
const LOADER_IMAGE_LOAD_TIMEOUT_MS = 2500;
/** Loader fade-out before handing over to the first app route. */
const LOADER_FADE_OUT_MS = 300;
/** : the wordmark spans the screen width minus 52 px each side. */
const LOADER_HORIZONTAL_MARGIN = 52;

type StartupRoute = "/(app)" | "/(app)/onboarding";

type LoaderTiming = {
    readonly variant: PsiphonConduitLoadingVariant;
    readonly minDisplayMs: number;
    readonly fadeOutMs: number;
};

/**
 * Set once the loader has handed over to the app. A later remount of this
 * route in the same JS process (a recreated activity, or `/orb-lab`'s
 * production redirect to `/`) must not replay the wordmark.
 */
let loaderCompletedThisProcess = false;

function resolveLoaderTiming(reducedMotion: boolean): LoaderTiming {
    if (loaderCompletedThisProcess || isE2EReducedMotion()) {
        // The mock E2E build keeps Maestro runs at their previous speed; the
        // real E2E build falls through and animates like a release build.
        return { variant: "static", minDisplayMs: 0, fadeOutMs: 0 };
    }
    if (reducedMotion) {
        return {
            variant: "static",
            minDisplayMs: LOADER_REDUCED_MOTION_MIN_DISPLAY_MS,
            fadeOutMs: 0,
        };
    }
    return {
        variant: "animated",
        minDisplayMs: LOADER_MIN_DISPLAY_MS,
        fadeOutMs: LOADER_FADE_OUT_MS,
    };
}

export default function Index() {
    const { signIn } = useAuthContext();
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    const router = useRouter();
    const rootNavigationState = useRootNavigationState();
    const reducedMotion = useReducedMotion();
    // Fixed for the lifetime of this mount: the loader never switches variant
    // or timing midway through.
    const [timing] = React.useState(() => resolveLoaderTiming(reducedMotion));
    const didStartLoadAppRef = React.useRef(false);
    const didNavigateRef = React.useRef(false);
    const navigateTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
        null,
    );
    const [imageLoaded, setImageLoaded] = React.useState(false);
    const [minDisplayElapsed, setMinDisplayElapsed] = React.useState(
        timing.minDisplayMs === 0,
    );
    const [startupRoute, setStartupRoute] = React.useState<StartupRoute | null>(
        null,
    );
    const [startupError, setStartupError] = React.useState<string | null>(null);
    const opacity = useSharedValue(1);
    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

    const loaderWidth =
        Math.min(win.width, APP_MAX_CONTENT_WIDTH) -
        2 * LOADER_HORIZONTAL_MARGIN;

    async function loadApp(): Promise<StartupRoute> {
        // Apply any storage migrations
        const appliedStorageVersion = await applyMigrations();
        if (appliedStorageVersion instanceof Error) {
            throw wrapError(
                appliedStorageVersion,
                "Could not apply migrations",
            );
        }
        if (appliedStorageVersion !== CURRENT_STORAGE_VERSION) {
            throw Error(
                `Storage version ${appliedStorageVersion} did not match expected value ${CURRENT_STORAGE_VERSION}`,
            );
        }

        // Prepare account material and route to main view
        const signInResult = await signIn();
        if (signInResult instanceof Error) {
            throw signInResult;
        }

        const hasOnboarded = await AsyncStorage.getItem(
            ASYNCSTORAGE_HAS_ONBOARDED_KEY,
        );
        return hasOnboarded !== null ? "/(app)" : "/(app)/onboarding";
    }

    // Startup work starts as soon as navigation is ready, concurrently with
    // the loader's minimum display time.
    React.useEffect(() => {
        if (!rootNavigationState?.key || didStartLoadAppRef.current) {
            return;
        }
        didStartLoadAppRef.current = true;

        loadApp().then(setStartupRoute, (error: unknown) => {
            setStartupError(String(error));
            console.error("App startup failed", error);
        });
    }, [rootNavigationState?.key]);

    // The minimum display clock starts when the wordmark is on screen.
    React.useEffect(() => {
        if (!imageLoaded || minDisplayElapsed) return;
        const timer = setTimeout(
            () => setMinDisplayElapsed(true),
            timing.minDisplayMs,
        );
        return () => clearTimeout(timer);
    }, [imageLoaded, minDisplayElapsed, timing.minDisplayMs]);

    // Safety net: a wordmark that never loads must not block startup.
    React.useEffect(() => {
        if (imageLoaded || minDisplayElapsed) return;
        const timer = setTimeout(
            () => setMinDisplayElapsed(true),
            LOADER_IMAGE_LOAD_TIMEOUT_MS,
        );
        return () => clearTimeout(timer);
    }, [imageLoaded, minDisplayElapsed]);

    // Hand over once startup and the minimum display have both finished. A
    // slower startup simply keeps the full logo held on screen.
    React.useEffect(() => {
        if (
            startupRoute === null ||
            !minDisplayElapsed ||
            didNavigateRef.current
        ) {
            return;
        }
        didNavigateRef.current = true;
        loaderCompletedThisProcess = true;
        if (timing.fadeOutMs === 0) {
            router.replace(startupRoute);
            return;
        }
        opacity.value = withTiming(0, { duration: timing.fadeOutMs });
        navigateTimerRef.current = setTimeout(
            () => router.replace(startupRoute),
            timing.fadeOutMs,
        );
        // `timing` (fixed per mount), `router` and `opacity` are stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startupRoute, minDisplayElapsed]);

    React.useEffect(
        () => () => {
            if (navigateTimerRef.current !== null) {
                clearTimeout(navigateTimerRef.current);
            }
        },
        [],
    );

    return (
        <SafeAreaView>
            <View
                testID="startup-loader"
                style={{
                    flex: 1,
                    justifyContent: "center",
                    alignItems: "center",
                }}
            >
                <SkyBox />
                <Animated.View style={[{ alignItems: "center" }, fadeStyle]}>
                    <View
                        style={{
                            width: loaderWidth,
                            aspectRatio: CONDUIT_LOADER_ASPECT_RATIO,
                        }}
                    >
                        <PsiphonConduitLoading
                            variant={timing.variant}
                            onLoad={() => setImageLoaded(true)}
                        />
                    </View>
                    {startupError ? (
                        <Text
                            testID="startup-error"
                            style={{
                                marginTop: 24,
                                marginHorizontal: 24,
                                color: skin.text,
                                textAlign: "center",
                            }}
                        >
                            {startupError}
                        </Text>
                    ) : null}
                </Animated.View>
            </View>
        </SafeAreaView>
    );
}
