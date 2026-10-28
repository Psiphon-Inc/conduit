/** Navigation tabs own sub-pages; flow routes deliberately have no navigation shell. */
export type NavigationTab = "home" | "dashboard" | "settings";

/** Normalized pathname policy shared by the shell and retention owner. */
export function navigationTabForPath(path: string): NavigationTab {
    const normalized = path.replace(/^\/\(app\)/, "");
    if (normalized.startsWith("/hosted-dashboard")) return "dashboard";
    if (normalized === "" || normalized === "/") return "home";
    return "settings";
}

/**
 * True at a tab's root (`/`, `/hosted-dashboard`, `/settings`); false on a
 * sub-page the tab owns (Account, Appearance, Personal Pairing, …).
 */
export function isNavigationTabRoot(path: string): boolean {
    const normalized = path.replace(/^\/\(app\)/, "").replace(/\/$/, "");
    return ["", "/hosted-dashboard", "/settings"].includes(normalized);
}

/** Onboarding, sign-in callbacks and the entire setup/payment flow hide navigation. */
export function isNavigationVisible(path: string): boolean {
    const normalized = path.replace(/^\/\(app\)/, "");
    return !["/onboarding", "/sso-callback", "/hosted-setup"].some(
        (route) => normalized === route || normalized.startsWith(`${route}/`),
    );
}
