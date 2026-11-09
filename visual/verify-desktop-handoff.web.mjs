import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";

import { writeEvidenceJson } from "./evidence-text-redaction.mjs";
import {
    BASE_URL,
    PROJECT_ROOT,
    READY_SELECTOR,
    assertServerReachable,
    ensureDir,
    labUrl,
    measureTextApca,
    parseArgs,
} from "./lib.mjs";
import {
    assertLoopbackBaseUrl,
    launchGuardedChromium,
} from "./verifier-network-guard.mjs";

// Desktop handoff (conduit-go hosted-conduit doc 13, W1/W2/W6, W3/W4) in a
// real browser, with no accounts and no network beyond loopback:
// - a fake HCB on 127.0.0.1:18181 (synthetic session, conduits and desktop
//   sign-in codes) and a fake desktop loopback listener on a random
//   127.0.0.1 port that answers like Conduit for desktop (302 to W2);
// - every request to a non-loopback host is aborted and fails the run;
// - screenshots never show the W6 code (masked) or any email/hint/token.
//
// The exports are the ones the web gate builds in its own run
// (visual/web-gate.mjs: `<scratch>/app/dist-plain` and
// `<scratch>/app/dist-synthetic-auth`, a .env-free git archive built
// against the fake HCB). The gate serves the plain one as CONDUIT_WEB_URL
// and passes the synthetic-auth one (synthetic auth SDK key, its loads
// refused) as CONDUIT_AUTH_WEB_URL, which the isolation and switch-account
// checks use to see whether the SDK mounts. Run alone, inside the OS
// sandbox only:
//   CONDUIT_WEB_URL=http://127.0.0.1:8191 CONDUIT_AUTH_WEB_URL=http://127.0.0.1:8192 \
//     node visual/verify-desktop-handoff.web.mjs
// Options: --sections=lab,flow,routes,corrective,isolation  --widths=320,390,1280  --out=<dir>
// (without CONDUIT_AUTH_WEB_URL, `isolation` uses CONDUIT_WEB_URL, which
// must then be the synthetic-auth export.)
const args = parseArgs(process.argv);
/** The synthetic-auth export (isolation and switch-account checks). */
const AUTH_BASE_URL = process.env.CONDUIT_AUTH_WEB_URL
    ? assertLoopbackBaseUrl(
          process.env.CONDUIT_AUTH_WEB_URL,
          "CONDUIT_AUTH_WEB_URL",
      ).href.replace(/\/$/, "")
    : BASE_URL;
const FAKE_HCB_PORT = 18181;
const FAKE_HCB_BASE_URL = `http://127.0.0.1:${FAKE_HCB_PORT}`;
const SECTIONS = new Set(
    String(args.sections ?? "lab,flow,routes,corrective,isolation").split(","),
);
const WIDTHS = String(args.widths ?? "320,390,1280")
    .split(",")
    .map(Number);
const SKINS = ["current", "classic-dark"];
const output = ensureDir(
    args.out ??
        join(
            process.env.CONDUIT_EVIDENCE_ROOT ??
                join(PROJECT_ROOT, "artifacts", "desktop-handoff", "web"),
            "desktop-handoff",
        ),
);
const report = { checks: [], screenshots: [], blocked: [], apca: [] };
/**
 * The synthetic auth SDK host the export is built with (publishable key
 * `pk_test_` + base64("clerk.example.invalid$")): requests to it are
 * blocked and only prove whether the auth SDK mounted.
 */
const SYNTHETIC_AUTH_HOST = "clerk.example.invalid";

// Synthetic values only: PKCE-shaped, never a real account or credential.
const CHALLENGE = "SyntheticChallenge_0123456789-abcdefghijklm";
const STATE = "synthetic-state-verify-0123456789";
const ACCOUNT_A = "acct_synthetic_desktop_a";
const ACCOUNT_B = "acct_synthetic_browser_b";

function check(name, ok, detail = "") {
    report.checks.push({ name, ok, detail });
    assert(ok, `${name}${detail ? `: ${detail}` : ""}`);
}

/** In-memory fake HCB; records request shapes, never secret values in the report. */
function startFakeHcb() {
    const state = {
        requests: [],
        issuedCodes: [],
        createRequests: 0,
        rateLimitNext: false,
        refreshMode: "ok",
        entitlementByAccount: new Map(),
        unexpected: [],
    };
    const server = createServer((request, response) => {
        response.setHeader("access-control-allow-origin", "*");
        response.setHeader(
            "access-control-allow-headers",
            "authorization, content-type, idempotency-key",
        );
        response.setHeader(
            "access-control-allow-methods",
            "GET, POST, PATCH, DELETE, OPTIONS",
        );
        if (request.method === "OPTIONS") {
            response.writeHead(204).end();
            return;
        }
        const accountId = (request.headers.authorization ?? "").replace(
            /^Bearer access-/,
            "",
        );
        const json = (status, body) => {
            response.writeHead(status, { "content-type": "application/json" });
            response.end(JSON.stringify(body));
        };
        const url = new URL(request.url, FAKE_HCB_BASE_URL);
        state.requests.push(`${request.method} ${url.pathname}`);
        let body = "";
        request.on("data", (chunk) => (body += chunk));
        request.on("end", () => {
            if (url.pathname === "/v1/conduits" && request.method === "GET") {
                const status =
                    state.entitlementByAccount.get(accountId) ?? "inactive";
                json(200, {
                    entitlement: { status },
                    conduits:
                        status === "active"
                            ? [
                                  {
                                      conduit_id: "cond_synthetic_1",
                                      proxy_id: "proxy_synthetic_1",
                                      traffic_scope: "personal",
                                      status: "active",
                                  },
                              ]
                            : [],
                });
                return;
            }
            if (url.pathname === "/auth/refresh" && request.method === "POST") {
                if (state.refreshMode === "unavailable") {
                    json(503, {
                        error: { code: "unavailable", message: "unavailable" },
                    });
                    return;
                }
                const refreshed = String(
                    JSON.parse(body || "{}").refresh_token ?? "",
                ).replace(/^refresh-/, "");
                json(200, {
                    access_token: `access-${refreshed}`,
                    access_token_expires_in_seconds: 3600,
                });
                return;
            }
            if (url.pathname === "/v1/account/profile") {
                json(200, {
                    alias: "Synthetic station",
                    alias_is_default: false,
                    profile_version: 1,
                });
                return;
            }
            if (
                url.pathname === "/v1/account/desktop-sign-in-codes" &&
                request.method === "POST"
            ) {
                state.createRequests += 1;
                const parsed = JSON.parse(body || "{}");
                if (
                    parsed.code_challenge !== CHALLENGE ||
                    parsed.code_challenge_method !== "S256" ||
                    Object.keys(parsed).some(
                        (key) =>
                            ![
                                "code_challenge",
                                "code_challenge_method",
                                "display_email",
                            ].includes(key),
                    )
                ) {
                    json(400, {
                        error: {
                            code: "desktop_sign_in.invalid_challenge",
                            message: "invalid",
                        },
                    });
                    return;
                }
                if (state.rateLimitNext) {
                    state.rateLimitNext = false;
                    json(429, {
                        error: {
                            code: "rate_limited",
                            message: "Too many requests",
                        },
                        retry_after_seconds: 6,
                    });
                    return;
                }
                const code = randomBytes(32).toString("base64url");
                state.issuedCodes.push({ code, accountId });
                json(201, { code, expires_in_seconds: 60 });
                return;
            }
            state.unexpected.push(`${request.method} ${url.pathname}`);
            json(404, { error: { code: "not_found", message: "not found" } });
        });
    });
    return new Promise((resolve) =>
        server.listen(FAKE_HCB_PORT, "127.0.0.1", () =>
            resolve({ server, state }),
        ),
    );
}

/**
 * Fake Conduit for desktop loopback listener (`02` § Sequence step 6):
 * GET /callback only, answers 302 to W2 like the desktop does.
 */
function startFakeDesktopListener() {
    const state = { callbacks: [], finish: "done" };
    const server = createServer((request, response) => {
        const url = new URL(request.url, "http://127.0.0.1");
        if (request.method !== "GET" || url.pathname !== "/callback") {
            response.writeHead(404).end();
            return;
        }
        state.callbacks.push({
            host: request.headers.host,
            code: url.searchParams.get("code"),
            state: url.searchParams.get("state"),
            error: url.searchParams.get("error"),
            referer: request.headers.referer ?? null,
            keys: [...url.searchParams.keys()],
        });
        const target =
            url.searchParams.get("error") !== null
                ? "/desktop-sign-in/done?error=sign_in.denied"
                : state.finish === "pending"
                  ? "/desktop-sign-in/done?status=pending"
                  : "/desktop-sign-in/done";
        response.writeHead(302, {
            location: new URL(target, BASE_URL).toString(),
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
        });
        response.end();
    });
    return new Promise((resolve) =>
        server.listen(0, "127.0.0.1", () =>
            resolve({ server, state, port: server.address().port }),
        ),
    );
}

function sessionStorageKey() {
    return `hostedSession.${Buffer.from(FAKE_HCB_BASE_URL).toString("base64url")}`;
}

function storedSession(accountId, { accessExpired = false } = {}) {
    const far = Date.UTC(2099, 0, 1);
    return JSON.stringify({
        baseUrl: FAKE_HCB_BASE_URL,
        session: {
            accountId,
            accessToken: `access-${accountId}`,
            accessTokenExpiresAtMs: accessExpired ? 1 : far,
            refreshToken: `refresh-${accountId}`,
            refreshTokenExpiresAtMs: far,
            personalPairingWrapperBaseUrl: null,
            accountProfile: null,
        },
    });
}

/** A fresh browser context: skin, optional synthetic session, loopback-only network. */
async function openContext(
    browser,
    { width, skin, accountId = null, accessExpired = false },
) {
    const context = await browser.newContext({
        viewport: { width, height: width >= 1000 ? 800 : 844 },
        deviceScaleFactor: 1,
    });
    await context.addInitScript(
        ({ key, value, skinId }) => {
            window.localStorage.setItem("appSkin", skinId);
            if (value && !window.sessionStorage.getItem(key))
                window.sessionStorage.setItem(key, value);
        },
        {
            key: sessionStorageKey(),
            value: accountId
                ? storedSession(accountId, { accessExpired })
                : null,
            skinId: skin,
        },
    );
    const blocked = [];
    await context.route("**/*", (route) => {
        const host = new URL(route.request().url()).hostname;
        if (["localhost", "127.0.0.1"].includes(host)) return route.continue();
        blocked.push(host);
        report.blocked.push(host);
        return route.abort();
    });
    const page = await context.newPage();
    const consoleText = [];
    page.on("console", (message) => consoleText.push(message.text()));
    page.on("pageerror", (error) => consoleText.push(String(error)));
    return { context, page, consoleText, blocked };
}

async function shoot(page, name, options = {}) {
    const path = join(output, `${name}.png`);
    await page.screenshot({ path, ...options });
    report.screenshots.push(path.replace(`${PROJECT_ROOT}/`, ""));
}

function desktopSignInUrl(port, extra = "", base = BASE_URL) {
    return `${base}/desktop-sign-in?code_challenge=${CHALLENGE}&code_challenge_method=S256&state=${STATE}&port=${port}&next=done&client_version=verify-1${extra}`;
}

/** First 16 hex of SHA-256("conduit-desktop-account:" + account_id) (D26). */
function desktopAccountHint(accountId) {
    return createHash("sha256")
        .update(`conduit-desktop-account:${accountId}`)
        .digest("hex")
        .slice(0, 16);
}

const LAB_STEPS = [
    "sign-in",
    "confirm",
    "confirm-no-email",
    "issuing",
    "rate-limited",
    "account-changed",
    "session-unavailable",
    "sign-in-again",
    "switching",
    "switch-stuck",
    "returning",
    "stalled",
    "invalid-link",
    "code",
    "code-copied",
    "code-copy-failed",
    "code-expired",
    "done",
    "done-pending",
    "done-cancelled",
    "done-timed-out",
    "done-error",
    "handoff-invalid",
    "handoff-mismatch",
    "handoff-plan",
    "handoff-active",
    "handoff-setting-up",
    "handoff-renew-portal-open",
];

async function verifyLabStates(browser) {
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const { context, page, consoleText } = await openContext(browser, {
                width,
                skin,
            });
            try {
                for (const step of LAB_STEPS) {
                    await page.goto(
                        labUrl({
                            scenario: "desktop-handoff-states",
                            desktopStep: step,
                            skin,
                            chrome: "0",
                            viewport: "fit",
                        }),
                    );
                    await page.waitForSelector(READY_SELECTOR, {
                        timeout: 120_000,
                    });
                    const overflow = await page.evaluate(
                        () =>
                            document.documentElement.scrollWidth >
                            window.innerWidth + 1,
                    );
                    check(
                        `lab ${step} ${skin} ${width}: no horizontal overflow`,
                        !overflow,
                    );
                    if (width === 390) {
                        // Contrast of every text on its composited background
                        // (the shared floors and light-surface exceptions).
                        for (const entry of await measureTextApca(
                            page,
                            '[data-visualstage="native"]',
                        )) {
                            report.apca.push({ step, skin, ...entry });
                            check(
                                `lab ${step} ${skin}: APCA Lc ${entry.lc} ≥ ${entry.required} for “${entry.text}”`,
                                entry.alpha === 1 && entry.lc >= entry.required,
                            );
                        }
                    }
                    await shoot(page, `lab-${step}-${skin}-${width}`);
                }
                // W4 on Account (lab fixture): an observed change vs billing
                // management still open (no completion claim).
                for (const ending of ["1", "open"]) {
                    await page.goto(
                        labUrl({
                            scenario: "account-states",
                            accountDesktopReturn: ending,
                            skin,
                            chrome: "0",
                            viewport: "fit",
                        }),
                    );
                    await page.waitForSelector(READY_SELECTOR, {
                        timeout: 120_000,
                    });
                    await shoot(
                        page,
                        `lab-account-return-${ending === "1" ? "changed" : "management-open"}-${skin}-${width}`,
                    );
                }
                check(
                    `lab ${skin} ${width}: no page errors`,
                    !consoleText.some((text) =>
                        /Uncaught|pageerror/i.test(text),
                    ),
                );
            } finally {
                await context.close();
            }
        }
    }
}

function assertNoSecretsLogged(consoleText, secrets, label) {
    const joined = consoleText.join("\n");
    for (const secret of secrets.filter(Boolean)) {
        check(`${label}: secret never logged`, !joined.includes(secret));
    }
}

async function verifyLoopbackFlow(browser, hcb, desktop) {
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const label = `flow ${skin} ${width}`;
            const { context, page, consoleText } = await openContext(browser, {
                width,
                skin,
                accountId: ACCOUNT_A,
            });
            try {
                desktop.state.callbacks.length = 0;
                desktop.state.finish = "done";
                const issuedBefore = hcb.state.issuedCodes.length;
                await page.goto(desktopSignInUrl(desktop.port));
                await page.getByTestId("desktop-sign-in-continue").waitFor();
                const meta = await page.evaluate(() => ({
                    robots: document
                        .querySelector('meta[name="robots"]')
                        ?.getAttribute("content"),
                    referrer: document
                        .querySelector('meta[name="referrer"]')
                        ?.getAttribute("content"),
                    nav: Boolean(
                        document.querySelector(
                            '[data-testid="app-bottom-nav"]',
                        ),
                    ),
                }));
                check(`${label}: noindex`, meta.robots === "noindex, nofollow");
                check(`${label}: no-referrer`, meta.referrer === "no-referrer");
                check(`${label}: no navigation shell`, !meta.nav);
                check(
                    `${label}: the link's query left the address bar`,
                    !page.url().includes("?"),
                );
                await shoot(page, `w1-confirm-${skin}-${width}`);
                const historyBefore = await page.evaluate(
                    () => window.history.length,
                );
                await page.getByTestId("desktop-sign-in-continue").click();
                await page.waitForURL(/\/desktop-sign-in\/done$/);
                await page.getByTestId("desktop-sign-in-done").waitFor();
                await shoot(page, `w2-done-${skin}-${width}`);
                const issued = hcb.state.issuedCodes.slice(issuedBefore);
                check(`${label}: one code created`, issued.length === 1);
                check(
                    `${label}: code created for the signed-in account`,
                    issued[0]?.accountId === ACCOUNT_A,
                );
                const [callback] = desktop.state.callbacks;
                check(
                    `${label}: one loopback callback`,
                    desktop.state.callbacks.length === 1,
                );
                check(
                    `${label}: callback on IPv4 loopback with the validated port`,
                    callback?.host === `127.0.0.1:${desktop.port}`,
                );
                check(
                    `${label}: callback carries exactly code and state`,
                    JSON.stringify(callback?.keys) ===
                        JSON.stringify(["code", "state"]),
                );
                check(
                    `${label}: callback code is the issued code`,
                    callback?.code === issued[0]?.code,
                );
                check(
                    `${label}: callback state echoes`,
                    callback?.state === STATE,
                );
                check(
                    `${label}: no referrer to loopback`,
                    callback?.referer === null,
                );
                assertNoSecretsLogged(
                    consoleText,
                    [issued[0]?.code, STATE, CHALLENGE],
                    label,
                );
                const historyAfter = await page.evaluate(
                    () => window.history.length,
                );
                check(
                    `${label}: credential URL replaces the page in history`,
                    historyAfter === historyBefore,
                    `${historyBefore} → ${historyAfter}`,
                );
            } finally {
                await context.close();
            }
        }
    }

    // Pending W2, Cancel, stalled (blocked navigation), 429, W6, invalid link.
    const { context, page, consoleText } = await openContext(browser, {
        width: 390,
        skin: "current",
        accountId: ACCOUNT_A,
    });
    try {
        desktop.state.callbacks.length = 0;
        desktop.state.finish = "pending";
        await page.goto(desktopSignInUrl(desktop.port));
        await page.getByTestId("desktop-sign-in-continue").click();
        await page.getByTestId("desktop-sign-in-pending").waitFor();
        const pendingText = await page.textContent("body");
        check(
            "pending: no success claim",
            !pendingText.includes("You're signed in"),
        );
        check("pending: no plans step", !/choose a plan/i.test(pendingText));

        desktop.state.callbacks.length = 0;
        await page.goto(desktopSignInUrl(desktop.port));
        await page.getByTestId("desktop-sign-in-cancel").click();
        await page.getByTestId("desktop-sign-in-failed").waitFor();
        check(
            "cancel: access_denied with state, no code",
            desktop.state.callbacks.length === 1 &&
                desktop.state.callbacks[0].error === "access_denied" &&
                desktop.state.callbacks[0].state === STATE &&
                desktop.state.callbacks[0].code === null,
        );

        // A blocked loopback navigation (204 keeps the page): stalled after ~10 s.
        await page.route(`http://127.0.0.1:${desktop.port}/**`, (route) =>
            route.fulfill({ status: 204 }),
        );
        await page.goto(desktopSignInUrl(desktop.port));
        await page.getByTestId("desktop-sign-in-continue").click();
        await page.getByTestId("desktop-sign-in-stalled").waitFor({
            timeout: 20_000,
        });
        await shoot(page, "w1-stalled-current-390");
        await page.unroute(`http://127.0.0.1:${desktop.port}/**`);

        hcb.state.rateLimitNext = true;
        await page.goto(desktopSignInUrl(desktop.port));
        await page.getByTestId("desktop-sign-in-continue").click();
        await page.getByTestId("desktop-sign-in-error").waitFor();
        check(
            "429: rate-limit message",
            (
                await page.getByTestId("desktop-sign-in-error").textContent()
            ).includes("Too many sign-in attempts"),
        );
        await shoot(page, "w1-rate-limited-current-390");

        const issuedBefore = hcb.state.issuedCodes.length;
        desktop.state.callbacks.length = 0;
        await page.goto(desktopSignInUrl(desktop.port, "&mode=code"));
        await page.getByTestId("desktop-sign-in-continue").click();
        const codeNode = page.getByTestId("desktop-sign-in-code");
        await codeNode.waitFor();
        const issued = hcb.state.issuedCodes[issuedBefore];
        check(
            "W6: shows the issued code",
            (await codeNode.textContent()) === issued?.code,
        );
        check("W6: never redirects", desktop.state.callbacks.length === 0);
        // Never capture the credential: mask the code in the screenshot.
        await shoot(page, "w6-code-masked-current-390", { mask: [codeNode] });
        assertNoSecretsLogged(
            consoleText,
            [issued?.code, STATE, CHALLENGE],
            "W6",
        );

        const createsBefore = hcb.state.createRequests;
        await page.goto(`${BASE_URL}/desktop-sign-in?port=1`);
        await page.getByTestId("desktop-sign-in-invalid").waitFor();
        check(
            "invalid link: no code request",
            hcb.state.createRequests === createsBefore,
        );
        await shoot(page, "w1-invalid-current-390");
    } finally {
        await context.close();
    }
}

/**
 * Corrective review states, on the real routes: W2 results survive a
 * reload (canonical query), look-alike paths are canonicalized or scrubbed
 * before anything loads, and a session refresh failure leaves Try again.
 */
async function verifyCorrectiveStates(browser, hcb, desktop) {
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const label = `corrective ${skin} ${width}`;
            const { context, page, consoleText } = await openContext(browser, {
                width,
                skin,
                accountId: ACCOUNT_A,
                accessExpired: true,
            });
            // HCB can't refresh the (expired) session in this context until
            // the refresh-failure check below has run.
            hcb.state.refreshMode = "unavailable";
            try {
                // W2: reload keeps the same (canonical) result.
                for (const [query, testID, canonical, name] of [
                    [
                        `?status=pending&state=${STATE}`,
                        "desktop-sign-in-pending",
                        "?status=pending",
                        "pending",
                    ],
                    [
                        `?error=sign_in.denied&state=${STATE}`,
                        "desktop-sign-in-failed",
                        "?error=sign_in.denied",
                        "denied",
                    ],
                    [
                        `?state=${STATE}`,
                        "desktop-sign-in-failed",
                        "?error=generic",
                        "unknown-only",
                    ],
                ]) {
                    await page.goto(`${BASE_URL}/desktop-sign-in/done${query}`);
                    await page.getByTestId(testID).waitFor();
                    check(
                        `${label}: W2 ${name} keeps only its canonical query`,
                        new URL(page.url()).search === canonical,
                        new URL(page.url()).search,
                    );
                    await page.reload();
                    await page.getByTestId(testID).waitFor();
                    const text = await page.textContent("body");
                    check(
                        `${label}: W2 ${name} after reload is still not a success`,
                        !text.includes("You're signed in"),
                    );
                    if (name !== "unknown-only") {
                        await shoot(
                            page,
                            `after-w2-reload-${name}-${skin}-${width}`,
                        );
                    }
                }

                // Look-alike paths before anything loads.
                await page.goto(
                    `${BASE_URL}/%64esktop-sign-in?code_challenge=${CHALLENGE}&code_challenge_method=S256&state=${STATE}&port=${desktop.port}&next=done&client_version=verify-1`,
                );
                await page.getByTestId("desktop-sign-in-confirm").waitFor();
                check(
                    `${label}: encoded W1 path becomes the route, without its query`,
                    new URL(page.url()).pathname === "/desktop-sign-in" &&
                        new URL(page.url()).search === "",
                    page.url(),
                );
                await page.goto(`${BASE_URL}/Desktop-Sign-In?state=${STATE}`);
                await page.waitForTimeout(500);
                check(
                    `${label}: a look-alike path loses its query`,
                    !page.url().includes(STATE),
                    page.url(),
                );

                // A refresh failure (HCB 503): nothing minted, Try again.
                const createsBefore = hcb.state.createRequests;
                desktop.state.callbacks.length = 0;
                desktop.state.finish = "done";
                await page.goto(desktopSignInUrl(desktop.port));
                await page.getByTestId("desktop-sign-in-continue").click();
                const error = page.getByTestId("desktop-sign-in-error");
                await error.waitFor();
                check(
                    `${label}: refresh failure says try again`,
                    (await error.textContent()).includes(
                        "couldn't reach your Conduit account",
                    ),
                );
                check(
                    `${label}: refresh failure mints nothing`,
                    hcb.state.createRequests === createsBefore,
                );
                check(
                    `${label}: Try again is enabled`,
                    await page
                        .getByTestId("desktop-sign-in-continue")
                        .isEnabled(),
                );
                await shoot(
                    page,
                    `after-w1-refresh-unavailable-${skin}-${width}`,
                );
                hcb.state.refreshMode = "ok";
                await page.getByTestId("desktop-sign-in-continue").click();
                await page.getByTestId("desktop-sign-in-done").waitFor();
                check(
                    `${label}: Try again signs in for A`,
                    hcb.state.issuedCodes.at(-1)?.accountId === ACCOUNT_A &&
                        desktop.state.callbacks.length === 1,
                );
                assertNoSecretsLogged(
                    consoleText,
                    [STATE, CHALLENGE, hcb.state.issuedCodes.at(-1)?.code],
                    label,
                );
            } finally {
                hcb.state.refreshMode = "ok";
                await context.close();
            }
        }
    }
}

/**
 * “Use a different account” when the auth SDK cannot finish signing out
 * (its script is blocked here, as when it fails to load): after the bound
 * the page offers Try again / Cancel and never claims a sign-out.
 */
async function verifySwitchAccountBound(browser, desktop) {
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const label = `switch ${skin} ${width}`;
            const { context, page } = await openContext(browser, {
                width,
                skin,
                accountId: ACCOUNT_A,
            });
            try {
                desktop.state.callbacks.length = 0;
                await page.goto(
                    desktopSignInUrl(desktop.port, "", AUTH_BASE_URL),
                );
                await page
                    .getByTestId("desktop-sign-in-use-different-account")
                    .click();
                check(
                    `${label}: switching keeps Close`,
                    await page.getByTestId("hosted-setup-close").isVisible(),
                );
                await shoot(page, `after-w1-switching-${skin}-${width}`);
                await page
                    .getByTestId("desktop-sign-in-switch-stuck")
                    .waitFor({ timeout: 20_000 });
                check(
                    `${label}: no Continue while the sign-out is unresolved`,
                    (await page
                        .getByTestId("desktop-sign-in-continue")
                        .count()) === 0,
                );
                check(
                    `${label}: never claims it signed out`,
                    !(await page.textContent("body")).includes("signed out"),
                );
                await shoot(page, `after-w1-switch-stuck-${skin}-${width}`);
                await page.getByTestId("desktop-sign-in-cancel").click();
                await page.getByTestId("desktop-sign-in-failed").waitFor();
                check(
                    `${label}: Cancel reports access_denied`,
                    desktop.state.callbacks.length === 1 &&
                        desktop.state.callbacks[0].error === "access_denied",
                );
            } finally {
                await context.close();
            }
        }
    }
}

/**
 * W1/W2 isolation with a saved session and a configured (synthetic) auth
 * SDK: an invalid W1 link and the W2 result page mount no auth SDK and make
 * no HCB request at all; a valid W1 link does both (proving the setup).
 */
async function verifyIsolation(browser, hcb) {
    const cases = [
        ["w1-invalid", `${AUTH_BASE_URL}/desktop-sign-in?port=1`, false],
        [
            "w2-pending",
            `${AUTH_BASE_URL}/desktop-sign-in/done?status=pending`,
            false,
        ],
        ["w2-error", `${AUTH_BASE_URL}/desktop-sign-in/done?error=x`, false],
        ["w1-valid", desktopSignInUrl(49152, "", AUTH_BASE_URL), true],
    ];
    for (const [name, url, expectsProviders] of cases) {
        const opened = await openContext(browser, {
            width: 390,
            skin: "current",
            accountId: ACCOUNT_A,
        });
        try {
            const before = hcb.state.requests.length;
            await opened.page.goto(url);
            await opened.page.waitForTimeout(3000);
            const hcbRequests = hcb.state.requests.slice(before);
            const authAttempts = opened.blocked.filter(
                (host) => host === SYNTHETIC_AUTH_HOST,
            );
            if (expectsProviders) {
                check(
                    `${name}: restores its session (HCB used)`,
                    hcbRequests.length > 0,
                );
                check(`${name}: auth SDK mounts`, authAttempts.length > 0);
            } else {
                check(
                    `${name}: no HCB request (incl. profile/conduits)`,
                    hcbRequests.length === 0,
                    hcbRequests.join(", "),
                );
                check(
                    `${name}: auth SDK never mounts`,
                    authAttempts.length === 0,
                );
                check(
                    `${name}: no non-loopback request at all`,
                    opened.blocked.length === 0,
                    opened.blocked.join(", "),
                );
            }
        } finally {
            await opened.context.close();
        }
    }
}

/** W3/W4 on the real /hosted-setup and /account routes (synthetic sessions). */
async function verifyHandoffRoutes(browser, hcb) {
    hcb.state.entitlementByAccount.set(ACCOUNT_A, "active");
    hcb.state.entitlementByAccount.set(ACCOUNT_B, "active");
    const hintA = desktopAccountHint(ACCOUNT_A);
    const handoff = `from=desktop&desktop_account=${hintA}`;
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            const label = `routes ${skin} ${width}`;
            // Match + active: the status step, never Home.
            let opened = await openContext(browser, {
                width,
                skin,
                accountId: ACCOUNT_A,
            });
            try {
                await opened.page.goto(`${BASE_URL}/hosted-setup?${handoff}`);
                await opened.page
                    .getByTestId("desktop-handoff-active")
                    .waitFor();
                check(
                    `${label}: active handoff stays on setup`,
                    new URL(opened.page.url()).pathname === "/hosted-setup",
                );
                await shoot(opened.page, `w3-setup-active-${skin}-${width}`);
                await opened.page.getByTestId("desktop-handoff-manage").click();
                await opened.page.getByTestId("account-signed-in").waitFor();
                const url = new URL(opened.page.url());
                check(
                    `${label}: Manage keeps the handoff on Account`,
                    url.pathname === "/account" &&
                        url.searchParams.get("from") === "desktop" &&
                        url.searchParams.get("desktop_account") === hintA,
                );
                check(
                    `${label}: no account ID in the URL`,
                    !opened.page.url().includes(ACCOUNT_A),
                );
                await shoot(opened.page, `w3-account-match-${skin}-${width}`);
            } finally {
                await opened.context.close();
            }

            // Browser signed in to B, desktop A: pause, then Switch account.
            opened = await openContext(browser, {
                width,
                skin,
                accountId: ACCOUNT_B,
            });
            try {
                for (const route of ["hosted-setup", "account"]) {
                    await opened.page.goto(`${BASE_URL}/${route}?${handoff}`);
                    await opened.page
                        .getByTestId("desktop-handoff-mismatch")
                        .waitFor();
                    check(
                        `${label}: ${route} mismatch never shows purchase/manage`,
                        (await opened.page
                            .getByTestId("hosted-purchase")
                            .count()) === 0 &&
                            (await opened.page
                                .getByTestId("account-signed-in")
                                .count()) === 0,
                    );
                    await shoot(
                        opened.page,
                        `w3-${route}-mismatch-${skin}-${width}`,
                    );
                }
                await opened.page
                    .getByTestId("desktop-handoff-switch-account")
                    .click();
                await opened.page.getByTestId("account-signed-out").waitFor();
                check(
                    `${label}: Switch account keeps the handoff link`,
                    new URL(opened.page.url()).searchParams.get(
                        "desktop_account",
                    ) === hintA,
                );
            } finally {
                await opened.context.close();
            }

            // Malformed hint: invalid handoff; ordinary visit: unchanged.
            opened = await openContext(browser, {
                width,
                skin,
                accountId: ACCOUNT_B,
            });
            try {
                await opened.page.goto(
                    `${BASE_URL}/hosted-setup?from=desktop&desktop_account=zz`,
                );
                await opened.page
                    .getByTestId("desktop-handoff-invalid")
                    .waitFor();
                await shoot(opened.page, `w3-invalid-${skin}-${width}`);
                await opened.page.goto(
                    `${BASE_URL}/account?desktop_account=${hintA}`,
                );
                await opened.page.getByTestId("account-signed-in").waitFor();
                check(
                    `${label}: ordinary Account ignores a hint without from=desktop`,
                    (await opened.page
                        .getByTestId("desktop-handoff-mismatch")
                        .count()) === 0,
                );
            } finally {
                await opened.context.close();
            }
        }
    }
}

await assertServerReachable();
const hcb = await startFakeHcb();
const desktop = await startFakeDesktopListener();
const browser = await launchGuardedChromium();
const startedAt = Date.now();
try {
    if (SECTIONS.has("lab")) await verifyLabStates(browser);
    if (SECTIONS.has("flow")) await verifyLoopbackFlow(browser, hcb, desktop);
    if (SECTIONS.has("routes")) await verifyHandoffRoutes(browser, hcb);
    if (SECTIONS.has("corrective"))
        await verifyCorrectiveStates(browser, hcb, desktop);
    if (SECTIONS.has("isolation")) {
        await verifyIsolation(browser, hcb);
        await verifySwitchAccountBound(browser, desktop);
    }
    // Every non-loopback attempt was aborted; the only allowed target is
    // the synthetic auth host (no real auth, store or font service).
    check(
        "nothing left loopback except blocked synthetic auth SDK loads",
        report.blocked.every((host) => host === SYNTHETIC_AUTH_HOST),
        [...new Set(report.blocked)].join(", "),
    );
} finally {
    report.durationMs = Date.now() - startedAt;
    report.unexpectedHcb = hcb.state.unexpected;
    writeEvidenceJson(join(output, "report.json"), report);
    await browser.close();
    hcb.server.close();
    desktop.server.close();
}
console.log(
    `desktop handoff: ${report.checks.length} checks passed, ${report.screenshots.length} screenshots in ${output} (${report.durationMs} ms)`,
);
