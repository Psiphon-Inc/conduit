// Verifier network guard: the one way visual verifiers, the web acceptance
// sweep and their tests launch a browser, and the configuration that keeps
// that browser's traffic on literal loopback hosts (127.0.0.1, localhost,
// [::1]) unless a verifier fulfils a request with an explicit mock.
//
// This is defense in depth inside an OS sandbox, NOT a sandbox: it
// configures Playwright and Chromium, and code that runs in the same Node
// process could undo it. Running target-controlled code (app exports,
// browsers, builds) still needs an OS-enforced sandbox with no external
// network, read-only target and toolchain, an allowlisted environment and
// resource limits (see visual/README.md, "Running the gate").
//
// Layers:
// 1. Route guard: the first `context.route("**/*")` handler of every
//    context aborts non-loopback requests. Handlers a verifier registers
//    later run before it, so their `fulfill` mocks still work; `fallback()`
//    reaches this guard. Non-loopback WebSockets are closed.
// 2. Deny proxy: Chromium is launched with every request except to the
//    three literal loopback hosts sent to a local proxy
//    (`startNetworkDenyProxy`) that answers 403 / refuses CONNECT and
//    records scheme and host only. `<-loopback>` removes Chromium's
//    implicit loopback bypass, so `*.localhost` and other 127/8 addresses
//    are proxied (refused) too. This catches a later handler's
//    `route.continue()`, service worker fetches and WebSocket upgrades.
// 3. No name resolution: `--host-resolver-rules` maps every name except the
//    literal loopback hosts to NOTFOUND. WebRTC is forced through the proxy;
//    QUIC is off.
// 4. Narrow API surface: no launch options at all, an allowlist of context
//    options (no proxy, client certificates, recording, downloads), no
//    tracing, no browser CDP session, a context CDP session limited to
//    `NARROW_CDP_COMMANDS`, and no context/page `request` (Node-side HTTP
//    that bypasses the route guard). The preload
//    (`installChromiumLaunchGuard`) refuses every other member of the
//    pinned Playwright that starts, attaches to or connects a browser,
//    device or app (`PLAYWRIGHT_EGRESS_MEMBERS`, inventoried from the
//    package and pinned by a test) and the Node-side request API.
//
// Not closed (in-process code can always reach Playwright's protocol
// connection, `_channel`/`_connection`, or load another copy of it): that
// is what the OS sandbox is for.
//
// Deterministic online fixture (not a network layer): every document of a
// guarded context reads `navigator.onLine` as true
// (`installNavigatorOnLineFixture`), so verifiers' normal online cases do
// not depend on whether the sandbox's network interfaces make Chromium
// report offline (with no external network it does, and the app's
// expo-network state then shows its offline screens). It changes no
// network behaviour (every layer above still refuses the same traffic) and
// proves nothing about internet access or a live auth SDK. Offline UI is
// verified through the app's explicit offline fixtures (e.g. the visual
// lab's cloud-setup `setupStep=offline`), which do not read the browser's
// network state; `context.setOffline` is refused because the fixture would
// hide it.
//
// Node-side requests a verifier makes itself go through
// `fetchLoopbackUrl` (loopback only, no redirects). The coverage test in
// verifier-network-guard.test.mjs is a spelling-based scan of today's
// sources, not a prevention: only the OS sandbox stops future code.
import { createServer } from "node:http";
import { chromium } from "playwright";

import { installScreenshotPrivacyGuard } from "./screenshot-privacy.mjs";

/** The only hosts a guarded browser may reach: literal loopback names, no DNS. */
export const LOOPBACK_LITERAL_HOSTS = Object.freeze([
    "127.0.0.1",
    "localhost",
    "[::1]",
]);

/** URL schemes that never reach the network (handled inside the browser). */
const NON_NETWORK_SCHEMES = new Set(["about:", "blob:", "data:"]);

/** Thrown when a verifier asks for something the network guard forbids. */
export class VerifierNetworkGuardError extends Error {
    constructor(message) {
        super(message);
        this.name = "VerifierNetworkGuardError";
    }
}

/**
 * Whether a request to `rawUrl` may leave the page: a literal loopback host
 * (http, https, ws, wss) or a non-network scheme. Malformed URLs, other
 * schemes (file:, chrome-extension:, …), `*.localhost`, other 127/8
 * addresses and names that merely contain "localhost" or "127.0.0.1" are
 * refused.
 */
export function isLoopbackLiteralUrl(rawUrl) {
    let url;
    try {
        url = new URL(rawUrl);
    } catch {
        return false;
    }
    if (NON_NETWORK_SCHEMES.has(url.protocol)) return true;
    if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol))
        return false;
    if (url.username || url.password) return false;
    return LOOPBACK_LITERAL_HOSTS.includes(url.hostname);
}

/**
 * The safe classification of a refused request for reports: scheme and
 * host only, never the path, query or fragment (they can carry tokens).
 */
export function classifyBlockedRequest(rawUrl) {
    try {
        const url = new URL(rawUrl);
        return { scheme: url.protocol.replace(/:$/, ""), host: url.host };
    } catch {
        return { scheme: "malformed", host: "malformed" };
    }
}

/** Refuses an app base URL that is not a literal loopback http(s) URL. */
export function assertLoopbackBaseUrl(rawUrl, label = "CONDUIT_WEB_URL") {
    let url;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new VerifierNetworkGuardError(
            `Verifier network guard: ${label} is not a valid URL`,
        );
    }
    if (
        !["http:", "https:"].includes(url.protocol) ||
        !isLoopbackLiteralUrl(url.href)
    )
        throw new VerifierNetworkGuardError(
            `Verifier network guard: ${label} must be a literal loopback http(s) URL (127.0.0.1, localhost or [::1]); got host ${classifyBlockedRequest(url.href).host}`,
        );
    return url;
}

/**
 * A local HTTP proxy that refuses everything sent to it: plain requests get
 * 403, CONNECT tunnels (https, wss) and upgrades are closed with 403. It
 * records each refusal as `{ via, scheme, host }` only.
 */
export async function startNetworkDenyProxy() {
    const denied = [];
    const record = (via, scheme, host) => denied.push({ via, scheme, host });
    const server = createServer((request, response) => {
        const target = classifyBlockedRequest(request.url ?? "");
        record("proxy-http", target.scheme, target.host);
        response.writeHead(403, {
            "content-type": "text/plain",
            connection: "close",
        });
        response.end("Refused by the verifier network guard\n");
    });
    server.on("connect", (request, socket) => {
        record("proxy-connect", "tunnel", String(request.url ?? ""));
        socket.on("error", () => {});
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    });
    server.on("upgrade", (request, socket) => {
        const target = classifyBlockedRequest(request.url ?? "");
        record("proxy-upgrade", target.scheme, target.host);
        socket.on("error", () => {});
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    });
    server.on("clientError", (_error, socket) => socket.destroy());
    // A failed listen (e.g. no loopback) rejects here instead of escaping
    // as an uncaught 'error' event.
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();
    return {
        url: `http://127.0.0.1:${port}`,
        denied,
        close: () =>
            new Promise((resolve) => {
                server.closeAllConnections?.();
                server.close(() => resolve());
            }),
    };
}

const GUARD_ARGS = [
    // No name resolution at all except the literal loopback hosts (the rule
    // also applies to IP literals, hence the explicit exclusions).
    "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1 , EXCLUDE [::1]",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-quic",
    "--disable-background-networking",
    "--dns-prefetch-disable",
    "--no-pings",
];

/**
 * The proxy bypass list: `<-loopback>` first removes Chromium's implicit
 * loopback bypass (Playwright only adds it itself when the list names no
 * loopback host, which this one does), then only the three literal hosts
 * go direct.
 */
export const GUARD_PROXY_BYPASS = [
    "<-loopback>",
    ...LOOPBACK_LITERAL_HOSTS,
].join(",");

/**
 * Context options a verifier may set; anything else (proxy, client
 * certificates, HTTP credentials, video/HAR recording, downloads, …) is
 * refused. Downloads are always off.
 */
export const ALLOWED_CONTEXT_OPTIONS = Object.freeze([
    "viewport",
    "screen",
    "deviceScaleFactor",
    "isMobile",
    "hasTouch",
    "userAgent",
    "locale",
    "timezoneId",
    "colorScheme",
    "reducedMotion",
    "forcedColors",
    "serviceWorkers",
    "permissions",
]);

/** The only Chrome DevTools Protocol commands a context CDP session may send. */
export const NARROW_CDP_COMMANDS = Object.freeze([
    // verify-onboarding: a touch drag (no Playwright equivalent). The
    // synthesized gesture is kept for its touch-probe comparison; the
    // dispatched touch events are the drag section 6 uses (the command
    // `page.touchscreen.tap` already sends; input to the page only).
    "Input.synthesizeScrollGesture",
    "Input.dispatchTouchEvent",
]);

const originalLaunch = chromium.launch.bind(chromium);
const guardStates = new WeakMap();

const refuse = (what) => async () => {
    throw new VerifierNetworkGuardError(
        `Verifier network guard: ${what} is not allowed`,
    );
};

/** Throws unless every option key is in `ALLOWED_CONTEXT_OPTIONS`. */
export function assertContextOptionsAllowed(options = {}) {
    for (const key of Object.keys(options))
        if (!ALLOWED_CONTEXT_OPTIONS.includes(key))
            throw new VerifierNetworkGuardError(
                `Verifier network guard: context option "${key}" is not allowed`,
            );
}

/**
 * Launches the Playwright-managed headless Chromium behind the network
 * guard (see the file comment). Takes no options: every launch option,
 * including `args` and `ignoreDefaultArgs`, could change where traffic
 * goes. Every context and page it creates is guarded, popups included.
 * `browser.close()` also stops the deny proxy.
 */
export async function launchGuardedChromium(...unsupported) {
    if (
        unsupported.length > 1 ||
        (unsupported[0] !== undefined &&
            (typeof unsupported[0] !== "object" ||
                unsupported[0] === null ||
                Object.keys(unsupported[0]).length > 0))
    )
        throw new VerifierNetworkGuardError(
            "Verifier network guard: launch options are not supported",
        );
    const proxy = await startNetworkDenyProxy();
    let browser;
    try {
        browser = await originalLaunch({
            args: GUARD_ARGS,
            proxy: { server: proxy.url, bypass: GUARD_PROXY_BYPASS },
        });
    } catch (error) {
        await proxy.close();
        throw error;
    }
    const state = { proxy, routeBlocked: [], webSocketBlocked: [] };
    guardStates.set(browser, state);

    // `newContext` and `_newContextForReuse` both go through
    // `_innerNewContext`; only the guarded `newContext` may reach it.
    const innerNewContext = browser._innerNewContext.bind(browser);
    browser._innerNewContext = refuse("browser._innerNewContext");
    browser._newContextForReuse = refuse("browser._newContextForReuse");
    browser.newContext = async (contextOptions = {}) => {
        assertContextOptionsAllowed(contextOptions);
        const context = await innerNewContext(
            { ...contextOptions, acceptDownloads: false },
            false,
        );
        await installContextNetworkGuard(context, state);
        return context;
    };
    browser.newPage = async (pageOptions = {}) => {
        const context = await browser.newContext(pageOptions);
        const page = await context.newPage();
        page.once("close", () => context.close().catch(() => {}));
        return page;
    };
    for (const member of PLAYWRIGHT_BROWSER_MEMBERS.refused)
        if (!["_innerNewContext", "_newContextForReuse"].includes(member))
            browser[member] = refuse(`browser.${member}`);
    const close = browser.close.bind(browser);
    browser.close = async (closeOptions) => {
        try {
            await close(closeOptions);
        } finally {
            await proxy.close();
        }
    };
    return browser;
}

/**
 * Page-side (serialized into an init script, so it may not close over
 * anything): `navigator.onLine` becomes a read-only getter on
 * `Navigator.prototype` that returns true, with the native property's
 * enumerability and configurability. Init scripts run in every frame and
 * popup of the context before the document's own scripts; workers keep the
 * browser's own value.
 */
function navigatorOnLineFixture() {
    const native = Object.getOwnPropertyDescriptor(
        Navigator.prototype,
        "onLine",
    );
    Object.defineProperty(Navigator.prototype, "onLine", {
        configurable: native?.configurable ?? true,
        enumerable: native?.enumerable ?? true,
        get() {
            return true;
        },
    });
}

/**
 * The deterministic online fixture (see the file comment): an init script,
 * so it must be installed before the context's first page. Refuses
 * `context.setOffline`, whose offline emulation the fixture would hide.
 */
async function installNavigatorOnLineFixture(context) {
    await context.addInitScript(navigatorOnLineFixture);
    context.setOffline = refuse(
        "context.setOffline (guarded contexts read navigator.onLine as online; use the app's explicit offline fixtures)",
    );
}

/**
 * Installs the route guard, WebSocket guard, the narrow CDP session, the
 * tracing refusal, the deterministic online fixture and the screenshot
 * privacy guard on a new context, before any page exists.
 */
async function installContextNetworkGuard(context, state) {
    await context.route("**/*", (route) => {
        const url = route.request().url();
        if (isLoopbackLiteralUrl(url)) return route.fallback();
        state.routeBlocked.push(classifyBlockedRequest(url));
        return route.abort("blockedbyclient");
    });
    await context.routeWebSocket(
        (url) => !isLoopbackLiteralUrl(url.href),
        (socket) => {
            state.webSocketBlocked.push(classifyBlockedRequest(socket.url()));
            socket.close({ code: 1008, reason: "verifier network guard" });
        },
    );
    // Node-side HTTP from the Playwright driver (`context.request`, and
    // `page.request`, which pages copy from their context when created)
    // bypasses the route guard: every member refuses except `dispose`,
    // which `context.close()` calls (it sends no request).
    const request = context.request;
    context.request = new Proxy(
        {},
        {
            get: (_target, member) => {
                if (member === "dispose") return request.dispose.bind(request);
                if (member === "then") return undefined;
                return refuse(`context.request.${String(member)}`);
            },
        },
    );
    context.tracing.start = refuse("tracing (it persists page content)");
    context.tracing.startChunk = refuse("tracing (it persists page content)");
    const newCDPSession = context.newCDPSession.bind(context);
    context.newCDPSession = async (target) => {
        const session = await newCDPSession(target);
        return {
            /** Sends one of `NARROW_CDP_COMMANDS`; anything else is refused. */
            send: async (method, params) => {
                if (!NARROW_CDP_COMMANDS.includes(method))
                    throw new VerifierNetworkGuardError(
                        "Verifier network guard: this CDP command is not allowed",
                    );
                return session.send(method, params);
            },
            detach: () => session.detach(),
        };
    };
    await installNavigatorOnLineFixture(context);
    await installScreenshotPrivacyGuard(context);
}

/**
 * What the guard refused so far for `browser`: route aborts, closed
 * WebSockets and proxy refusals, as scheme/host classifications only.
 */
export function networkGuardReport(browser) {
    const state = guardStates.get(browser);
    if (!state)
        throw new VerifierNetworkGuardError(
            "Verifier network guard: this browser was not launched by launchGuardedChromium",
        );
    return {
        routeBlocked: [...state.routeBlocked],
        webSocketBlocked: [...state.webSocketBlocked],
        proxyDenied: [...state.proxy.denied],
    };
}

/**
 * The methods of the pinned Playwright's (1.62.1) client Browser class:
 * `refused` on every guarded browser (`bind` starts a Playwright server on
 * a host/port or pipe for remote clients; a CDP session, tracing and the
 * unguarded context paths), `wrapped` by the guard (`newContext`,
 * `newPage`, `close`), and `allowed` (no egress, no persistence). The
 * inventory test reads the class from the package and fails when it
 * changes. The class is not exported, so the browser-level refusal itself
 * needs a browser run to observe.
 */
export const PLAYWRIGHT_BROWSER_MEMBERS = Object.freeze({
    refused: Object.freeze([
        "bind",
        "newBrowserCDPSession",
        "startTracing",
        "stopTracing",
        "_innerNewContext",
        "_newContextForReuse",
    ]),
    wrapped: Object.freeze(["newContext", "newPage", "close"]),
    allowed: Object.freeze([
        "browserType",
        "contexts",
        "version",
        "unbind",
        "isConnected",
        "_disconnectFromReusedContext",
        "_connectToBrowserType",
        "_didCreateContext",
        "_setupBrowserContext",
        "_didClose",
    ]),
});

/**
 * Every member of the pinned Playwright (1.62.1) that starts, attaches to
 * or connects a browser, device or app, by owner: `browserType` on
 * chromium, firefox and webkit; `android` (`_android`: devices over adb,
 * remote devices, a device server); `electron` (`_electron`, a local app);
 * `request` (Node-side HTTP). Inventoried from the package's prototypes;
 * verifier-network-guard.test.mjs fails when they change. Members that do
 * not exist are never invented: a missing one is an inventory error.
 */
export const PLAYWRIGHT_EGRESS_MEMBERS = Object.freeze({
    browserType: Object.freeze([
        "launch",
        "launchPersistentContext",
        "launchServer",
        "connect",
        "connectOverCDP",
        "_connect",
        "_connectToWorker",
    ]),
    android: Object.freeze(["devices", "connect", "launchServer"]),
    electron: Object.freeze(["launch"]),
    request: Object.freeze(["newContext"]),
});

function refuseMembers(owner, label, members) {
    for (const member of members) {
        if (typeof owner?.[member] !== "function")
            throw new VerifierNetworkGuardError(
                `Verifier network guard: Playwright has no ${label}.${member}; re-inventory PLAYWRIGHT_EGRESS_MEMBERS`,
            );
        owner[member] = refuse(`${label}.${member}`);
    }
    // The server launcher behind `launchServer`, reachable directly.
    if (owner && "_serverLauncher" in owner)
        owner._serverLauncher = {
            launchServer: refuse(`${label}._serverLauncher`),
        };
}

/**
 * Makes `chromium.launch()` (without options) launch a guarded browser and
 * refuses every other member in `PLAYWRIGHT_EGRESS_MEMBERS` (all engines,
 * Android, Electron, the Node-side request API) for the rest of this
 * process. Throws if the installed Playwright lacks one (fail closed).
 * Loaded by `verifier-network-guard-preload.mjs` (`node --import`) for
 * every child verifier the gate starts.
 */
export async function installChromiumLaunchGuard() {
    const playwright = await import("playwright");
    for (const engine of [
        playwright.chromium,
        playwright.firefox,
        playwright.webkit,
    ])
        refuseMembers(
            engine,
            engine.name(),
            PLAYWRIGHT_EGRESS_MEMBERS.browserType,
        );
    playwright.chromium.launch = (...options) =>
        launchGuardedChromium(...options);
    refuseMembers(
        playwright._android,
        "_android",
        PLAYWRIGHT_EGRESS_MEMBERS.android,
    );
    refuseMembers(
        playwright._electron,
        "_electron",
        PLAYWRIGHT_EGRESS_MEMBERS.electron,
    );
    refuseMembers(
        playwright.request,
        "request",
        PLAYWRIGHT_EGRESS_MEMBERS.request,
    );
}

/**
 * Node-side fetch for verifier tooling: loopback-literal http(s) URLs only,
 * redirects never followed (a redirect would be a new, unchecked URL).
 */
export async function fetchLoopbackUrl(rawUrl, init = {}) {
    const url = assertLoopbackBaseUrl(rawUrl, "fetch URL");
    return fetch(url, { ...init, redirect: "manual" });
}
