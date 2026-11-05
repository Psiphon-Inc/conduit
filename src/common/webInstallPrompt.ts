export function isWebAppStandalone(): boolean {
    if (typeof window === "undefined") {
        return false;
    }

    return (
        window.matchMedia("(display-mode: standalone)").matches ||
        window.matchMedia("(display-mode: fullscreen)").matches ||
        ("standalone" in window.navigator &&
            Boolean(
                (window.navigator as Navigator & { standalone?: boolean })
                    .standalone,
            ))
    );
}

export function isIOSWebDevice(): boolean {
    if (typeof navigator === "undefined") {
        return false;
    }

    const platform = navigator.platform || "";
    const userAgent = navigator.userAgent || "";
    return (
        /iPad|iPhone|iPod/.test(platform) ||
        /iPad|iPhone|iPod/.test(userAgent) ||
        (platform === "MacIntel" && navigator.maxTouchPoints > 1)
    );
}

/**
 * A phone or tablet browser, where a mobile app (such as Ryve) can be
 * installed: an iOS/iPadOS or Android user agent, a client hint that says
 * mobile, or (for a "desktop site" request) a touch-only primary pointer.
 */
export function isMobileWebDevice(): boolean {
    if (typeof navigator === "undefined") {
        return false;
    }

    const hints = (
        navigator as Navigator & { userAgentData?: { mobile?: boolean } }
    ).userAgentData;
    if (
        isIOSWebDevice() ||
        /Android/i.test(navigator.userAgent || "") ||
        hints?.mobile === true
    ) {
        return true;
    }
    return (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(pointer: coarse) and (hover: none)").matches
    );
}
