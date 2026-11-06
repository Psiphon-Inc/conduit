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

/**
 * Onboarding, sign-in callbacks, the entire setup/payment flow and the
 * desktop sign-in page (web) hide navigation.
 */
export function isNavigationVisible(path: string): boolean {
    const normalized = path.replace(/^\/\(app\)/, "");
    return ![
        "/onboarding",
        "/sso-callback",
        "/hosted-setup",
        "/desktop-sign-in",
    ].some(
        (route) => normalized === route || normalized.startsWith(`${route}/`),
    );
}

/** One expo-router call of a tab switch, in order. */
export type TabNavigationStep =
    | { readonly type: "dismissAll" }
    | { readonly type: "replace"; readonly tab: NavigationTab }
    | { readonly type: "push"; readonly tab: NavigationTab }
    | { readonly type: "dismissTo"; readonly tab: NavigationTab };

/**
 * Familiar Android tab bars: switching tabs
 * clears the history beneath, leaving `[Home]` or `[Home, tab root]`, so
 * Back on Dashboard/Settings returns to Home and Back on Home exits —
 * screens pushed before the switch (e.g. `hosted-setup`) are never found
 * under a tab root again. `stack` is the app stack's route names bottom to
 * top (`index` = Home), or `null` when the navigation state is not readable
 * (then: pop to the nearest Home, else replace with it).
 */
export function planTabSwitch(
    stack: readonly string[] | null,
    target: NavigationTab,
): TabNavigationStep[] {
    const steps: TabNavigationStep[] = [];
    if (stack == null) {
        steps.push({ type: "dismissTo", tab: "home" });
    } else {
        if (stack.length > 1) steps.push({ type: "dismissAll" });
        if (stack[0] !== "index") steps.push({ type: "replace", tab: "home" });
    }
    if (target !== "home") steps.push({ type: "push", tab: target });
    return steps;
}

/** Route names of the `(app)` stack (bottom to top) in a root navigation state. */
export function appStackRouteNames(
    root:
        | {
              readonly routes?: readonly {
                  readonly name: string;
                  readonly state?: {
                      readonly routes?: readonly { readonly name: string }[];
                  };
              }[];
          }
        | undefined,
): readonly string[] | null {
    const routes = root?.routes?.find((route) => route.name === "(app)")?.state
        ?.routes;
    return routes && routes.length > 0
        ? routes.map((route) => route.name)
        : null;
}
