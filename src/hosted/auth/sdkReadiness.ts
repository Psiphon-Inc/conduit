import React from "react";
import { Platform } from "react-native";

import {
    type HostedAuthReadiness,
    HostedAuthServiceError,
} from "@/src/hosted/auth/types";

const HOSTED_AUTH_SDK_STARTUP_TIMEOUT_MS = 15000;

/** Bounds sign-in SDK loading; web retry reloads the failed script rather than merely restarting a spinner. */
export function useHostedAuthReadiness(loaded: boolean): HostedAuthReadiness {
    const [expired, setExpired] = React.useState(false);
    const [retryCount, setRetryCount] = React.useState(0);
    React.useEffect(() => {
        if (loaded) return;
        const timer = setTimeout(
            () => setExpired(true),
            HOSTED_AUTH_SDK_STARTUP_TIMEOUT_MS,
        );
        return () => clearTimeout(timer);
    }, [loaded, retryCount]);

    return React.useMemo(() => {
        if (loaded) return { status: "ready" };
        if (!expired) return { status: "loading" };
        return {
            status: "failed",
            error: new HostedAuthServiceError({
                code: "unavailable",
                message: `Hosted auth SDK startup timed out after ${HOSTED_AUTH_SDK_STARTUP_TIMEOUT_MS}ms`,
                userMessage:
                    "Sign-in could not load. Check your connection and try again.",
            }),
            retry: () => {
                if (Platform.OS === "web") {
                    window.location.reload();
                } else {
                    setExpired(false);
                    setRetryCount((count) => count + 1);
                }
            },
        };
    }, [loaded, expired]);
}
