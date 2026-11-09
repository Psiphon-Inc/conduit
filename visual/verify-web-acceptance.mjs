import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import {
    classifyEvidenceError,
    describeVerifierSummary,
    redactEvidenceText,
} from "./evidence-text-redaction.mjs";
import {
    BASE_URL,
    PROJECT_ROOT,
    READY_SELECTOR,
    ensureDir,
    labUrl,
    measureTextApca,
    packageEvidenceRoot,
    parseArgs,
    summarizeApca,
} from "./lib.mjs";
import {
    assertLoopbackBaseUrl,
    fetchLoopbackUrl,
    launchGuardedChromium,
} from "./verifier-network-guard.mjs";
import {
    runNodeScript,
    runPool,
    scheduleLongestFirst,
    verifierChildEnvironment,
} from "./verifier-pool.mjs";
import {
    WEB_ACCEPTANCE_SECTIONS,
    classifyWebAcceptanceRun,
    planWebAcceptanceUnits,
} from "./web-acceptance-coverage.mjs";
import { writeAcceptanceReport } from "./web-acceptance-report.mjs";

// Conduit 2.6 integrated web acceptance. One sweep across the
// integrated web app — every real route plus the visual-lab states that web
// cannot reach (Android local station, Cloud owned) — at 320/390/1280/1440
// in both skins, recording one result row per check instead of stopping at
// the first failure:
//
//   load/deep link · bottom nav (every width, no sidebar) · 600 clamp ·
//   horizontal overflow · touch targets ≥ 44 · scroll clearance (nothing
//   stays under the floating nav at the end of a page; Home cards are in
//   the scroll flow in 2.6)
//   · APCA (foreground vs composited background over the whole scroll
//   height; 75 body / 45 titles 24+ / 30 disabled; no text opacity; primary
//   text token #1A0F30 light, #F1F8FC dark) · keyboard Tab order, visible
//   2px accent focus ring (Home orbs: their `home.orb.focusRing` token, an
//   accepted exception), focus not hidden under the nav · no focus ring or
//   pressed paint left after a mouse click / touch tap (the ring is for
//   keyboard focus only) · hover paint and the OAT tooltip · Escape on
//   dismissible vs nondismissible modals and focus restore · Reduce Motion ·
//   resize · tab/back/forward/reload history.
//
// Usage (server: `npx expo start --port 8117`, CONDUIT_WEB_URL to override):
//   node visual/verify-web-acceptance.mjs                 sweep only
//   node visual/verify-web-acceptance.mjs --verifiers     sweep, then every
//       other visual/verify-*.mjs as a child process (exit codes recorded);
//       verify-hosted-auth.web.mjs runs against --auth-url (the
//       synthetic-auth export, default http://localhost:8118); when that is
//       not reachable it does not run, which fails the run.
//   --verifier-concurrency=<n>  verifiers run at once (default 4), slowest
//       first by the last report's timings, alongside the sweep; 1 runs
//       the sweep and then the verifiers one after another
//   --only=<screen,...>   limit the per-screen audits to some screen ids
//   --sections=<list>     subset of screens,hover,pointer-focus,motion,modals,
//                         resize,history
//   --only-verifiers=<script,...>  with --verifiers: run some verifiers only
//   --accept-unverified=verify-hosted-auth.web.mjs  with --verifiers: waive
//       an EXECUTED hosted-auth exit 3 (still PARTIAL coverage)
// Coverage (`web-acceptance-coverage.mjs`) is decided from planned vs
// COMPLETED units before any report is written: "full" only when every
// unit of the full sweep completed and every verifier executed with exit 0;
// any scope, incomplete unit, skipped verifier or waiver is "partial", and
// an incomplete unit fails the run. There is no replay mode.
// Evidence: CONDUIT_EVIDENCE_ROOT (default artifacts/conduit-2.6/web-acceptance/web);
// the sweep writes acceptance/{report.json,matrix.md,*.png}. Exit 1 when any
// check fails, any verifier exits non-zero, or the checkout changed during
// the run (the dev server serves it live; the report names `<sha>+dirty`
// when it started with uncommitted changes).

// Outermost boundary: anything uncaught is reported as a coded class only
// (an error message or stack can quote page text, URLs or codes) and the
// run fails; nothing is reported as passing.
/** An argument refusal: a fixed, tool-authored message, printed as is. */
class SweepRefusal extends Error {
    constructor(message) {
        super(message);
        this.name = "SweepRefusal";
    }
}
for (const event of ["uncaughtException", "unhandledRejection"])
    process.on(event, (error) => {
        console.error(
            error instanceof SweepRefusal
                ? `FAIL: ${error.message}`
                : `FAIL: ${event} ${classifyEvidenceError(error)}`,
        );
        process.exit(1);
    });

const args = parseArgs(process.argv);
const KNOWN_OPTIONS = [
    "verifiers",
    "auth-url",
    "only",
    "sections",
    "only-verifiers",
    "accept-unverified",
    "verifier-concurrency",
];
for (const name of Object.keys(args))
    if (!KNOWN_OPTIONS.includes(name))
        throw new SweepRefusal(
            `unsupported option (known: ${KNOWN_OPTIONS.join(", ")})`,
        );
const evidenceRoot = packageEvidenceRoot("web-acceptance");
// Under the gate the evidence folder is fresh and exclusive to this run: an
// existing acceptance folder (an earlier report) refuses the run.
const output = process.env.CONDUIT_GATE_RUN
    ? (() => {
          ensureDir(evidenceRoot);
          const folder = join(evidenceRoot, "acceptance");
          mkdirSync(folder);
          return folder;
      })()
    : ensureDir(join(evidenceRoot, "acceptance"));
const WIDTHS = [320, 390, 1280, 1440];
const SKINS = ["current", "classic-dark"];
const HEIGHT = { 320: 640, 390: 844, 1280: 800, 1440: 900 };
const PRIMARY_TEXT = {
    current: "rgb(26, 15, 48)", // #1A0F30
    "classic-dark": "rgb(241, 248, 252)", // #F1F8FC
};
// Nav item paint (`appSkins.ts` `bottomNav.active` / `idle`); no pill.
const NAV_ACTIVE = {
    current: "rgb(78, 54, 119)", // #4E3677
    "classic-dark": "rgb(192, 233, 255)", // #C0E9FF
};
const NAV_IDLE = {
    current: "rgb(69, 67, 74)", // #45434A
    "classic-dark": "rgb(212, 212, 212)", // #D4D4D4
};
// Skin accent (`appSkins.ts` `accent`): the 2px web focus ring colour.
const SKIN_ACCENT = {
    current: "rgb(78, 54, 119)", // palette.purple #4E3677
    "classic-dark": "rgb(157, 188, 202)", // #9dbcca
};
// Approved exception: the Home orbs draw their ring
// in `appSkins.ts` `home.orb.focusRing` (white on the sky), not the accent.
// Accepted only for these focused elements, and still only as a ≥ 2px solid
// ring that focus changes.
const ORB_FOCUS_RING = {
    current: "rgb(255, 255, 255)", // #FFFFFF
    "classic-dark": "rgb(241, 248, 252)", // #F1F8FC
};
const ORB_RING_IDS = ["orb-primary", "home-orb-left", "home-orb-pool"];
const NAV = '[data-testid="floating-bottom-nav"]';
// Only the nav floats over content (Home cards scroll in flow in 2.6, so they are measured as content, not skipped as overlays).
const OCCLUDERS = [NAV];
const INTERACTIVE = [
    "button",
    "a[href]",
    "input:not([type=hidden])",
    "select",
    "textarea",
    '[role="button"]',
    '[role="link"]',
    '[role="switch"]',
    '[role="tab"]',
    '[role="radio"]',
    '[role="checkbox"]',
    '[role="slider"]',
].join(", ");

/**
 * Screens. `route` screens are the real web app; `lab` screens render the
 * same production components against fixtures for states web cannot reach.
 * `tab` is the bottom-nav tab expected selected; `nav: false` marks flow
 * routes that hide the nav. `apca` marks the PRD open item 4 Home/Settings
 * family whose primary text token is asserted.
 */
const SCREENS = [
    {
        id: "home",
        route: "/",
        ready: "home-cards",
        root: "home-screen",
        tab: "nav-home",
        apca: "home",
    },
    {
        id: "home-lab-off",
        lab: { scenario: "home-states", viewport: "fit" },
        // Inside the feed's scroll view, so tagScreen finds Home's scroll
        // owner (the header switch sits outside it; This Device now starts
        // open below the Home card, so the feed overflows at 320×640).
        ready: "home-card-this-device",
        root: "home-lab",
        apca: "home",
        note: "Android local station OFF (fixture)",
    },
    {
        id: "home-lab-on-cloud",
        lab: {
            scenario: "home-states",
            viewport: "fit",
            homeStation: "on",
            homeCloud: "owned",
            homeExpanded: "none",
        },
        ready: "home-card-cloud",
        root: "home-lab",
        apca: "home",
        note: "local LIVE + Cloud owned, cards collapsed (fixture)",
    },
    {
        id: "home-lab-cloud-settings",
        lab: {
            scenario: "home-states",
            viewport: "fit",
            homeStation: "on",
            homeCloud: "owned",
            homeSettings: "1",
        },
        ready: "home-card-cloud",
        root: "home-lab",
        apca: "home",
        note: "tall: Cloud owned + This Device Station settings open (fixture)",
    },
    {
        id: "dashboard",
        route: "/hosted-dashboard",
        ready: "dashboard-content",
        root: "dashboard-content",
        tab: "nav-dashboard",
    },
    {
        id: "settings",
        route: "/settings",
        ready: "settings-title",
        root: "clamp",
        tab: "nav-settings",
        apca: "settings",
    },
    {
        id: "settings-lab-android",
        lab: {
            scenario: "settings-states",
            settingsStation: "on",
            settingsPeers: "0",
        },
        ready: "settings-lab",
        root: "settings-lab",
        nav: false,
        apca: "settings",
        note: "Android Settings composition incl. This Device (fixture, no nav in lab)",
    },
    {
        id: "appearance",
        route: "/appearance",
        ready: "appearance-options",
        root: "appearance-page",
        tab: "nav-settings",
        apca: "settings",
    },
    {
        id: "station-name",
        route: "/station-name",
        ready: "station-name-input",
        root: "station-name-page",
        tab: "nav-settings",
        apca: "settings",
    },
    {
        id: "account",
        route: "/account",
        ready: "account-signed-out",
        root: "clamp",
        tab: "nav-settings",
        apca: "settings",
    },
    {
        id: "personal-pairing",
        route: "/personal-pairing",
        ready: "pairing-page",
        root: "pairing-page",
        tab: "nav-settings",
        apca: "settings",
    },
    {
        id: "quiet-hours-redirect",
        route: "/quiet-hours",
        expectPath: "/settings",
        ready: "settings-title",
        root: "clamp",
        tab: "nav-settings",
        note: "web has no local station: redirects to Settings",
    },
    {
        id: "hosted-setup",
        route: "/hosted-setup",
        ready: "hosted-setup-ready",
        root: "body",
        nav: false,
        note: "flow route: nav hidden",
    },
];

const rows = [];
/** The unit `runUnit` is running; every check row records it (`row.unit`). */
const unitInProgress = { current: null };
const apcaTable = [];
const findings = [];

function record(row) {
    rows.push(row);
    const mark = row.result === "PASS" ? "ok " : "FAIL";
    console.log(
        `${mark} ${row.check} ${row.screen} ${row.width ?? "-"} ${row.skin ?? "-"}${
            row.result === "PASS" ? "" : ` — ${row.detail}`
        }`,
    );
}

/**
 * Records one check. `detail` is free text from the check (it can quote UI
 * text), so it goes through `redactEvidenceText` before it is printed or
 * written; errors are passed as `classifyEvidenceError(error)`.
 */
function check(base, name, ok, detail, extra = {}) {
    record({
        unit: unitInProgress.current,
        ...base,
        check: name,
        result: ok ? "PASS" : "FAIL",
        detail: redactEvidenceText(detail ?? ""),
        ...extra,
    });
    return ok;
}

async function newContext(browser, { width, height, skin, reduced = true }) {
    const context = await browser.newContext({
        viewport: { width, height: height ?? HEIGHT[width] },
        reducedMotion: reduced ? "reduce" : "no-preference",
        serviceWorkers: "block",
    });
    await context.addInitScript((value) => {
        if (!sessionStorage.getItem("web-acceptance-seeded")) {
            localStorage.setItem("appSkin", value);
            sessionStorage.setItem("web-acceptance-seeded", "1");
        }
    }, skin);
    // Never contact external stores/sites from a click.
    await context.route(/^https:\/\/(ryve\.app|play\.google\.com)\//, (route) =>
        route.fulfill({ status: 200, contentType: "text/html", body: "" }),
    );
    return context;
}

function screenUrl(screen, skin) {
    if (screen.lab) return labUrl({ chrome: "0", skin, ...screen.lab });
    return new URL(screen.route, BASE_URL).toString();
}

async function openScreen(context, screen, skin) {
    const page = await context.newPage();
    const errors = [];
    // Coded only: an app error message can quote page data.
    page.on("pageerror", (error) => errors.push(classifyEvidenceError(error)));
    await page.goto(screenUrl(screen, skin));
    if (screen.lab) await page.waitForSelector(READY_SELECTOR);
    await page
        .locator(`[data-testid="${screen.ready}"]:visible`)
        .first()
        .waitFor({ timeout: 120000 });
    await page.waitForTimeout(400);
    return { page, errors };
}

/**
 * Tags the screen's root (`data-acceptance-root`) and its scroll owner
 * (`data-acceptance-scroll`) on the visible instance of the ready element; retained
 * stack screens stay hidden and are ignored.
 */
async function tagScreen(page, screen) {
    return page.evaluate(
        ({ ready, root }) => {
            for (const node of document.querySelectorAll(
                "[data-acceptance-root], [data-acceptance-scroll], [data-acceptance-clamp]",
            )) {
                delete node.dataset.acceptanceRoot;
                delete node.dataset.acceptanceScroll;
                delete node.dataset.acceptanceClamp;
            }
            const anchor = [
                ...document.querySelectorAll(`[data-testid="${ready}"]`),
            ].find((node) => node.checkVisibility());
            if (!anchor) return { ok: false };
            let clamp = null;
            let scroll = null;
            for (let node = anchor; node; node = node.parentElement) {
                const style = getComputedStyle(node);
                if (!clamp && style.maxWidth === "600px") clamp = node;
                if (
                    !scroll &&
                    ["auto", "scroll"].includes(style.overflowY) &&
                    node.scrollHeight > node.clientHeight + 1
                )
                    scroll = node;
            }
            let rootNode;
            if (root === "body") rootNode = document.body;
            else if (root === "clamp") rootNode = clamp ?? anchor;
            else
                rootNode = [
                    ...document.querySelectorAll(`[data-testid="${root}"]`),
                ].find((node) => node.checkVisibility());
            if (rootNode) rootNode.dataset.acceptanceRoot = "1";
            if (scroll) scroll.dataset.acceptanceScroll = "1";
            if (clamp) clamp.dataset.acceptanceClamp = "1";
            const box = clamp?.getBoundingClientRect();
            return {
                ok: Boolean(rootNode),
                clamp: box ? { x: box.x, width: box.width } : null,
                scrollable: Boolean(scroll),
            };
        },
        { ready: screen.ready, root: screen.root },
    );
}

async function navBox(page) {
    const nav = page.locator(`${NAV}:visible`).first();
    return (await nav.count()) ? nav.boundingBox() : null;
}

async function scrollTo(page, position) {
    return page.evaluate((target) => {
        const node = document.querySelector("[data-acceptance-scroll]");
        if (!node) return { top: 0, max: 0 };
        const max = node.scrollHeight - node.clientHeight;
        node.scrollTop = target === "end" ? max : Math.min(max, target);
        return { top: node.scrollTop, max, client: node.clientHeight };
    }, position);
}

/** Interactive targets under the root and the nav; hidden native inputs measure their label. */
async function measureTargets(page) {
    return page.evaluate(
        ({ selector, nav }) => {
            const scope = [
                document.querySelector("[data-acceptance-root]"),
                document.querySelector(nav),
            ].filter(Boolean);
            const seen = new Set();
            const out = [];
            for (const root of scope)
                for (const element of root.querySelectorAll(selector)) {
                    if (seen.has(element) || !element.checkVisibility())
                        continue;
                    seen.add(element);
                    if (element.closest('[aria-hidden="true"]')) continue;
                    const style = getComputedStyle(element);
                    let target = element;
                    // A visually hidden radio/checkbox and its label share
                    // the pointer target: use whichever is larger (web
                    // segmented inputs extend beyond their visual label).
                    const label =
                        element.tagName === "INPUT" &&
                        Number(style.opacity) === 0 &&
                        element.closest("label");
                    if (label) {
                        const own = element.getBoundingClientRect();
                        const outer = label.getBoundingClientRect();
                        if (
                            Math.min(outer.width, outer.height) >
                            Math.min(own.width, own.height)
                        )
                            target = label;
                    }
                    const rect = target.getBoundingClientRect();
                    if (rect.width === 0 && rect.height === 0) continue;
                    const inline =
                        getComputedStyle(target).display === "inline";
                    out.push({
                        id:
                            element.dataset.testid ??
                            element.getAttribute("aria-label") ??
                            element.textContent.trim().slice(0, 30),
                        role: element.getAttribute("role") ?? element.tagName,
                        width: Math.round(rect.width * 10) / 10,
                        height: Math.round(rect.height * 10) / 10,
                        inline,
                        disabled:
                            element.getAttribute("aria-disabled") === "true" ||
                            element.disabled === true,
                    });
                }
            return out;
        },
        { selector: INTERACTIVE, nav: NAV },
    );
}

/**
 * At the end of the scroll range, content that intersects the floating nav
 * (or lies below the viewport) can never be seen.
 */
async function hiddenAtEnd(page) {
    return page.evaluate(
        ({ selector, occluders }) => {
            const scroll =
                document.querySelector("[data-acceptance-scroll]") ??
                document.querySelector("[data-acceptance-root]");
            if (!scroll) return null;
            const overlays = occluders
                .flatMap((sel) => [...document.querySelectorAll(sel)])
                .filter(
                    (node) => node.checkVisibility() && !scroll.contains(node),
                )
                .map((node) => ({ node, box: node.getBoundingClientRect() }));
            const hidden = [];
            for (const element of scroll.querySelectorAll(
                `[dir="auto"], ${selector}`,
            )) {
                if (!element.checkVisibility({ visibilityProperty: true }))
                    continue;
                if (element.matches('[dir="auto"]')) {
                    const own = [...element.childNodes]
                        .filter((node) => node.nodeType === Node.TEXT_NODE)
                        .map((node) => node.textContent)
                        .join("")
                        .trim();
                    if (!own) continue;
                }
                const rect = element.getBoundingClientRect();
                if (rect.width < 1 || rect.height < 1) continue;
                const label =
                    element.dataset.testid ??
                    element.textContent.trim().slice(0, 40);
                if (rect.top >= window.innerHeight - 0.5) {
                    hidden.push({ label, under: "below viewport" });
                    continue;
                }
                for (const { node, box } of overlays) {
                    if (node.contains(element)) continue;
                    if (
                        rect.bottom > box.top + 0.5 &&
                        rect.top < box.bottom - 0.5 &&
                        rect.right > box.left + 0.5 &&
                        rect.left < box.right - 0.5
                    ) {
                        hidden.push({
                            label,
                            under: node.dataset.testid,
                            bottom: Math.round(rect.bottom),
                            overlayTop: Math.round(box.top),
                        });
                        break;
                    }
                }
            }
            return hidden;
        },
        { selector: INTERACTIVE, occluders: OCCLUDERS },
    );
}

/**
 * APCA over the whole scroll height of the root, and of the nav labels over
 * whatever content sits beneath the glass at each scroll position; lowest Lc
 * per text kept. Returns `{entries, navEntries}`.
 */
async function apcaSweep(page, { nav }) {
    const byText = new Map();
    const navByText = new Map();
    const keep = (map, entry) => {
        const key = `${entry.text}|${entry.fontSize}`;
        const prior = map.get(key);
        if (!prior || entry.lc < prior.lc) map.set(key, entry);
    };
    const positions = [];
    const first = await scrollTo(page, 0);
    for (
        let top = 0;
        top <= first.max;
        top += Math.max(80, Math.floor((first.client ?? 600) * 0.6))
    )
        positions.push(top);
    if (first.max > 0 && positions.at(-1) !== first.max)
        positions.push(first.max);
    if (positions.length === 0) positions.push(0);
    for (const top of positions) {
        await scrollTo(page, top);
        await page.waitForTimeout(80);
        const entries = await measureTextApca(page, "[data-acceptance-root]", {
            occluders: OCCLUDERS,
            exclude: [NAV],
            unclippedOnly: true,
        });
        for (const entry of entries) keep(byText, entry);
        if (nav)
            for (const entry of await measureTextApca(page, NAV))
                keep(navByText, entry);
    }
    await scrollTo(page, 0);
    return {
        entries: [...byText.values()],
        navEntries: [...navByText.values()],
    };
}

/**
 * Records the ring paint (outline, top border, box-shadow) of every
 * focusable element and its three nearest ancestors before the Tab cycle, so
 * a focus ring is only credited when focus actually changes the paint.
 */
async function snapshotRingPaint(page) {
    await page.evaluate((selector) => {
        const paint = (node) => {
            const style = getComputedStyle(node);
            return {
                outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
                border: `${style.borderTopStyle} ${style.borderTopWidth} ${style.borderTopColor}`,
                shadow: style.boxShadow,
            };
        };
        const before = new Map();
        for (const element of document.querySelectorAll(
            `${selector}, [tabindex]:not([tabindex="-1"])`,
        ))
            for (
                let node = element, depth = 0;
                node && depth < 4;
                node = node.parentElement, depth++
            )
                if (!before.has(node)) before.set(node, paint(node));
        window.__p7RingBefore = before;
    }, INTERACTIVE);
}

/**
 * The focused element, where it sits and its focus indicator. With `accent`
 * (the skin's accent token) the indicator is `accent` only when focus
 * changed the paint of the element or one of its three nearest ancestors
 * (`:focus-within` rings, text-field cards) to a ≥ 2px solid outline or
 * border in exactly that colour; with `orbRing` a focused Home orb
 * (`ORB_RING_IDS`) whose changed ring is exactly that colour is `orb-ring`
 * (accepted exception); otherwise `wrong-colour <colour>`, `browser-default`,
 * `unchanged` (a ring that was already painted) or `none`.
 */
async function focusInfo(page, accent = null, orbRing = null) {
    return page.evaluate(
        ({ nav, accent, orbRing, orbIds }) => {
            const element = document.activeElement;
            if (!element || element === document.body) return null;
            const before = window.__p7RingBefore ?? new Map();
            const orb =
                orbRing != null && orbIds.includes(element.dataset.testid);
            let indicator = "none";
            for (
                let node = element, depth = 0;
                node &&
                depth < 4 &&
                indicator !== "accent" &&
                indicator !== "orb-ring";
                node = node.parentElement, depth++
            ) {
                const style = getComputedStyle(node);
                const was = before.get(node);
                const outline = `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`;
                const border = `${style.borderTopStyle} ${style.borderTopWidth} ${style.borderTopColor}`;
                let colour = null;
                let painted = false;
                if (
                    !["none", "auto"].includes(style.outlineStyle) &&
                    Number.parseFloat(style.outlineWidth) >= 2
                ) {
                    painted = true;
                    if (!was || was.outline !== outline)
                        colour = style.outlineColor;
                }
                if (
                    !colour &&
                    depth > 0 &&
                    style.borderTopStyle === "solid" &&
                    Number.parseFloat(style.borderTopWidth) >= 2
                ) {
                    painted = true;
                    if (!was || was.border !== border)
                        colour = style.borderTopColor;
                }
                if (colour)
                    indicator =
                        accent == null || colour === accent
                            ? "accent"
                            : orb && colour === orbRing
                              ? "orb-ring"
                              : `wrong-colour ${colour}`;
                else if (painted && indicator === "none")
                    indicator = "unchanged";
                else if (
                    depth === 0 &&
                    style.outlineStyle === "auto" &&
                    indicator === "none"
                )
                    indicator = "browser-default";
            }
            const rect = element.getBoundingClientRect();
            const navNode = document.querySelector(nav);
            const navRect = navNode?.checkVisibility()
                ? navNode.getBoundingClientRect()
                : null;
            const inNav = Boolean(navNode?.contains(element));
            const inDialog = Boolean(
                element.closest('[aria-modal="true"], [role="dialog"]'),
            );
            // Document position: viewport top plus the scroll owner's offset,
            // so Tab-driven scrolling does not distort reading order.
            let offset = 0;
            for (
                let node = element.parentElement;
                node;
                node = node.parentElement
            )
                offset += node.scrollTop;
            // Home's orb buttons are translated by the scroll offset to stay
            // over the fixed orb scene; use their place
            // in the content flow (the orb stage, untranslated) so reading
            // order does not depend on when the translation catches up.
            const orbTargets = element.closest(
                '[data-testid="home-orb-targets"]',
            );
            const orbStage = element.closest('[data-testid="home-orb-stage"]');
            const flowTop =
                orbTargets && orbStage
                    ? rect.top -
                      orbTargets.getBoundingClientRect().top +
                      orbStage.getBoundingClientRect().top
                    : rect.top;
            const label =
                element.getAttribute("aria-label") ?? element.textContent ?? "";
            const obscuredPx =
                navRect && !inNav && !inDialog
                    ? Math.max(
                          0,
                          Math.min(rect.bottom, navRect.bottom) -
                              Math.max(rect.top, navRect.top),
                      )
                    : 0;
            return {
                id:
                    element.dataset.testid ??
                    element.getAttribute("aria-label") ??
                    element.tagName,
                indicator,
                inNav,
                inDialog,
                rect: {
                    top: Math.round(rect.top),
                    bottom: Math.round(rect.bottom),
                    left: Math.round(rect.left),
                },
                docTop: Math.round(flowTop + offset),
                height: Math.round(rect.height),
                inScroll: Boolean(element.closest("[data-acceptance-scroll]")),
                // Close/dismiss controls conventionally come last in their card.
                closeControl: /^(dismiss|close)\b/i.test(label.trim()),
                obscured:
                    rect.height > 0
                        ? Math.round(
                              (Math.min(obscuredPx, rect.height) /
                                  rect.height) *
                                  100,
                          )
                        : 0,
                inViewport: rect.bottom > 0 && rect.top < window.innerHeight,
                underNav:
                    !inNav &&
                    !inDialog &&
                    navRect != null &&
                    rect.bottom > navRect.top + 0.5 &&
                    rect.top < navRect.bottom &&
                    rect.right > navRect.left &&
                    rect.left < navRect.right,
            };
        },
        { nav: NAV, accent, orbRing, orbIds: ORB_RING_IDS },
    );
}

/**
 * Tab through the page once; returns the focus sequence. A stop hidden under
 * the nav is captured as `acceptance/focus-obscured-<tag>-<n>.png`, `n` its
 * position in the sequence: artifact names never carry page strings (test
 * IDs, labels), not even sanitized.
 */
async function tabCycle(page, { accent, orbRing, tag }, limit = 60) {
    await page.evaluate(() => {
        document.activeElement?.blur?.();
        window.scrollTo(0, 0);
    });
    await page.mouse.click(1, 1).catch(() => {});
    await snapshotRingPaint(page);
    const sequence = [];
    for (let i = 0; i < limit; i++) {
        await page.keyboard.press("Tab");
        const info = await focusInfo(page, accent, orbRing);
        if (!info) {
            if (sequence.length) break;
            continue;
        }
        if (sequence.length && info.id === sequence[0].id) break;
        if (info.underNav) {
            info.evidence = `acceptance/focus-obscured-${tag}-${sequence.length + 1}.png`;
            await page.screenshot({
                path: join(output, info.evidence.slice("acceptance/".length)),
            });
        }
        sequence.push(info);
    }
    return sequence;
}

async function audit(browser, screen, width, skin) {
    const tag = `${screen.id}-${width}-${skin}`;
    const base = {
        screen: screen.id,
        width,
        skin,
        input: "pointer",
        evidence: `acceptance/${tag}-top.png`,
    };
    const context = await newContext(browser, { width, skin });
    try {
        const { page, errors } = await openScreen(context, screen, skin);
        const path = new URL(page.url()).pathname;
        if (!screen.lab)
            check(
                { ...base, input: "deep link" },
                "load",
                path === (screen.expectPath ?? screen.route),
                `landed on ${path}`,
            );
        const tagged = await tagScreen(page, screen);
        check(base, "root", tagged.ok, "screen root not found");

        // Bottom nav: present at every width, centred, 8 above the bottom,
        // hugging pill (never a sidebar); hidden on flow routes.
        const nav = await navBox(page);
        const viewportHeight = page.viewportSize().height;
        if (screen.nav === false) {
            if (!screen.lab)
                check(base, "nav hidden on flow route", !nav, "nav visible");
        } else {
            check(
                base,
                "bottom nav (no sidebar)",
                nav != null &&
                    Math.abs(nav.x + nav.width / 2 - width / 2) <= 1 &&
                    nav.width <= 360 &&
                    // The lab stage sits 1px below the page top.
                    Math.abs(viewportHeight - nav.y - nav.height - 8) <=
                        (screen.lab ? 1.5 : 0.5),
                nav
                    ? `nav ${Math.round(nav.x)},${Math.round(nav.y)} ${Math.round(nav.width)}×${Math.round(nav.height)}`
                    : "nav missing",
            );
            if (screen.tab)
                check(
                    base,
                    "selected tab",
                    (await page
                        .locator(
                            `[data-testid="${screen.tab}"][aria-selected="true"]:visible`,
                        )
                        .count()) === 1,
                    `${screen.tab} not selected`,
                );
        }

        // 600 clamp, centred; no horizontal overflow.
        if (screen.root !== "body") {
            const clamp = tagged.clamp;
            const expected = Math.min(width, 600);
            check(
                base,
                "600 clamp",
                clamp != null &&
                    Math.abs(clamp.width - expected) <= 1 &&
                    Math.abs(clamp.x + clamp.width / 2 - width / 2) <= 1,
                clamp
                    ? `clamp ${clamp.width} at ${clamp.x}`
                    : "no 600 max-width ancestor",
            );
        }
        const overflow = await page.evaluate(() => ({
            scroll: document.documentElement.scrollWidth,
            inner: window.innerWidth,
        }));
        check(
            base,
            "no horizontal overflow",
            overflow.scroll <= overflow.inner + 1,
            `scrollWidth ${overflow.scroll} > ${overflow.inner}`,
        );

        // Touch targets.
        const targets = await measureTargets(page);
        const small = targets.filter(
            (target) =>
                !target.inline && (target.width < 44 || target.height < 44),
        );
        check(
            { ...base, input: "touch geometry" },
            "targets ≥ 44",
            targets.length > 0 && small.length === 0,
            targets.length === 0
                ? "no interactive targets found"
                : small.map((t) => `${t.id} ${t.width}×${t.height}`).join("; "),
            {
                minTarget: targets.length
                    ? Math.min(
                          ...targets.map((t) => Math.min(t.width, t.height)),
                      )
                    : null,
            },
        );

        await page.screenshot({ path: join(output, `${tag}-top.png`) });

        // APCA over the full scroll height.
        const { entries, navEntries } = await apcaSweep(page, {
            nav: nav != null,
        });
        const summary = summarizeApca(entries);
        const failures = entries.filter(
            (entry) =>
                entry.lc < entry.required ||
                entry.alpha !== 1 ||
                entry.opacity <= 0.999,
        );
        apcaTable.push({
            screen: screen.id,
            width,
            skin,
            ...summary,
            failures: failures.length,
        });
        check(
            { ...base, input: "visual" },
            "APCA (75/45/30, opaque, no text opacity)",
            entries.length > 0 && failures.length === 0,
            entries.length === 0
                ? "no text measured"
                : failures
                      .map(
                          (f) =>
                              `“${f.text}” Lc ${f.lc}<${f.required} ${f.color} on ${f.background}${f.opacity <= 0.999 ? ` opacity ${f.opacity}` : ""}${f.alpha !== 1 ? ` alpha ${f.alpha}` : ""}`,
                      )
                      .join("; "),
            {
                minLc: summary.body?.lc ?? null,
                minTitleLc: summary.title?.lc ?? null,
                minDisabledLc: summary.disabled?.lc ?? null,
            },
        );
        if (nav) {
            // Nav labels (selected accent, unselected grey; no pill) over the
            // content beneath the glass, lowest over every scroll position.
            const navSummary = summarizeApca(navEntries);
            const navFailures = navEntries.filter(
                (entry) => entry.lc < entry.required,
            );
            apcaTable.push({
                screen: `${screen.id} › nav`,
                width,
                skin,
                ...navSummary,
                failures: navFailures.length,
            });
            check(
                { ...base, input: "visual" },
                "nav labels APCA",
                navEntries.length > 0 && navFailures.length === 0,
                navFailures
                    .map(
                        (f) =>
                            `“${f.text}” Lc ${f.lc}<${f.required} ${f.color} on ${f.background}`,
                    )
                    .join("; "),
                { minLc: navSummary.body?.lc ?? null },
            );
        }
        if (screen.apca) {
            // Primary text token: the largest text (title) uses the skin's
            // own opaque primary token, not opacity over another colour.
            const title = entries
                .filter((entry) => !entry.disabled)
                .sort((a, b) => b.fontSize - a.fontSize)[0];
            check(
                { ...base, input: "visual" },
                "primary text token",
                title?.color === PRIMARY_TEXT[skin],
                `title “${title?.text}” ${title?.color} (expected ${PRIMARY_TEXT[skin]})`,
            );
        }

        // Scroll clearance at the end of the page.
        await scrollTo(page, "end");
        await page.waitForTimeout(150);
        const hidden = await hiddenAtEnd(page);
        check(
            { ...base, input: "scroll", evidence: `acceptance/${tag}-end.png` },
            "end-of-page clearance",
            hidden != null && hidden.length === 0,
            (hidden ?? [{ label: "no scroll owner or root", under: "–" }])
                .map(
                    (h) =>
                        `${h.label} under ${h.under}${h.bottom ? ` (bottom ${h.bottom} > ${h.overlayTop})` : ""}`,
                )
                .join("; "),
        );
        await page.screenshot({ path: join(output, `${tag}-end.png`) });
        await scrollTo(page, 0);

        // Keyboard: Tab order, visible accent focus ring, focus not hidden.
        const sequence = await tabCycle(page, {
            accent: SKIN_ACCENT[skin],
            orbRing: ORB_FOCUS_RING[skin],
            tag,
        });
        const kb = { ...base, input: "keyboard" };
        const noRing = sequence.filter(
            (step) => !["accent", "orb-ring"].includes(step.indicator),
        );
        check(
            kb,
            "visible 2px accent focus ring",
            sequence.length > 0 && noRing.length === 0,
            sequence.length === 0
                ? "nothing focusable"
                : noRing.map((s) => `${s.id} (${s.indicator})`).join("; "),
        );
        // Stricter than WCAG 2.2 AA 2.4.11 (fails only when ENTIRELY hidden):
        // any overlap with the nav fails, as 2.4.12 (AAA) does; the detail
        // records the obscured percentage for severity.
        const obscured = sequence.filter(
            (step) => step.underNav || !step.inViewport,
        );
        check(
            {
                ...kb,
                evidence:
                    obscured.find((step) => step.evidence)?.evidence ??
                    base.evidence,
            },
            "focused element not under nav (2.4.12-level)",
            obscured.length === 0,
            obscured
                .map(
                    (s) =>
                        `${s.id} ${s.underNav ? `${s.obscured}% under nav` : "offscreen"}`,
                )
                .join("; "),
        );
        if (screen.nav !== false) {
            // Content first, then the nav in visual order, ending with OAT.
            const firstNav = sequence.findIndex((step) => step.inNav);
            const navIds = sequence
                .filter((step) => step.inNav)
                .map((s) => s.id);
            const contentAfterNav =
                firstNav >= 0 && sequence.slice(firstNav).some((s) => !s.inNav);
            check(
                kb,
                "Tab order (content → Home/Dashboard/Settings → OAT)",
                !contentAfterNav &&
                    navIds.join(",") ===
                        "nav-home,nav-dashboard,nav-settings,nav-ryve",
                `sequence ${sequence.map((s) => s.id).join(" → ")}`,
            );
        }
        const contentSteps = sequence.filter(
            (step) => !step.inNav && !step.closeControl,
        );
        const backwards = [];
        // A step goes backwards when the next control lies entirely above
        // the previous one in the same layer (both in the scroll content, or
        // both pinned); side-by-side controls (orbs, header) may go either way.
        for (let i = 1; i < contentSteps.length; i++)
            if (
                contentSteps[i].inScroll === contentSteps[i - 1].inScroll &&
                contentSteps[i].docTop + contentSteps[i].height <=
                    contentSteps[i - 1].docTop
            )
                backwards.push(
                    `${contentSteps[i - 1].id} → ${contentSteps[i].id}`,
                );
        check(
            kb,
            "content Tab order follows reading order",
            backwards.length === 0,
            backwards.join("; "),
        );
        check(
            { ...base, input: "console" },
            "no page errors",
            errors.length === 0,
            errors.join("; ").slice(0, 300),
        );
    } finally {
        await context.close();
    }
}

/** Hover paint on pointer devices: a hovered control repaints. */
async function auditHover(browser, skin) {
    const width = 1280;
    const targets = [
        [
            "/settings",
            "settings-title",
            ["settings-station-name", "settings-rewards", "nav-dashboard"],
        ],
        ["/", "home-cards", ["hosted-cta", "nav-settings"]],
        [
            "/appearance",
            "appearance-options",
            ["appearance-back", "appearance-classic-dark"],
        ],
        ["/account", "account-signed-out", ["account-back", "account-signin"]],
        ["/hosted-dashboard", "dashboard-content", ["dash-set-up-cloud"]],
    ];
    const context = await newContext(browser, { width, skin });
    try {
        const page = await context.newPage();
        for (const [route, ready, ids] of targets) {
            await page.goto(new URL(route, BASE_URL).toString());
            await page
                .locator(`[data-testid="${ready}"]:visible`)
                .first()
                .waitFor({ timeout: 120000 });
            await page.waitForTimeout(300);
            for (const id of ids) {
                const locator = page
                    .locator(`[data-testid="${id}"]:visible`)
                    .first();
                const base = {
                    screen: route,
                    width,
                    skin,
                    input: "pointer hover",
                };
                if (!(await locator.count())) {
                    check(base, `hover ${id}`, false, "not rendered");
                    continue;
                }
                await page.mouse.move(1, 1);
                await page.waitForTimeout(150);
                const box = await locator.boundingBox();
                const clip = {
                    x: Math.max(0, box.x),
                    y: Math.max(0, box.y),
                    width: box.width,
                    height: box.height,
                };
                const before = await page.screenshot({ clip });
                await locator.hover();
                await page.waitForTimeout(150);
                const after = await page.screenshot({ clip });
                const cursor = await locator.evaluate(
                    (element) => getComputedStyle(element).cursor,
                );
                check(
                    base,
                    `hover paint ${id}`,
                    !before.equals(after),
                    "no visible hover change",
                    { cursor },
                );
            }
        }
        // OAT tooltip: not before ~500 ms, then role=tooltip described-by.
        await page.goto(new URL("/settings", BASE_URL).toString());
        const oat = page.locator('[data-testid="nav-ryve"]:visible').first();
        await oat.waitFor({ timeout: 120000 });
        await page.mouse.move(1, 1);
        await oat.hover();
        await page.waitForTimeout(250);
        const early = await page.getByRole("tooltip").count();
        await page.waitForTimeout(600);
        const tooltip = page.getByRole("tooltip");
        const late = await tooltip.count();
        const described =
            late > 0 &&
            (await oat.getAttribute("aria-describedby")) ===
                (await tooltip.getAttribute("id"));
        check(
            { screen: "nav", width, skin, input: "pointer hover" },
            "OAT tooltip after 500 ms",
            early === 0 && late === 1 && described,
            `at 250 ms ${early}, at 850 ms ${late}, described-by ${described}`,
        );
    } finally {
        await context.close();
    }
}

/**
 * The paint a focus ring or pressed state could change on `locator`'s
 * element and its three nearest ancestors (where `:focus-within` rings and
 * covering-input targets paint), plus whether it holds focus and matches
 * `:focus-visible`.
 */
async function interactionPaint(locator) {
    return locator.evaluate((element) => {
        const nodes = [];
        for (
            let node = element, depth = 0;
            node && depth < 4;
            node = node.parentElement, depth++
        ) {
            const style = getComputedStyle(node);
            nodes.push({
                outline:
                    style.outlineStyle === "none"
                        ? "none"
                        : `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
                shadow: style.boxShadow,
            });
        }
        return {
            focused: document.activeElement === element,
            focusVisible: element.matches(":focus-visible"),
            background: getComputedStyle(element).backgroundColor,
            nodes,
        };
    });
}

/**
 * Pointer focus: a mouse click or touch tap on a menu button, Home cards,
 * a Button, a list row, a settings switch, a segmented control, a Ryve
 * modal button and an Appearance radio focuses the control (React Native
 * Web gives Pressables tabIndex 0) but leaves no focus ring (outline or
 * box-shadow on the control or the ancestors that carry its ring, browser
 * default included) and no pressed paint once released. Tab then paints the 2px accent ring on the
 * next control and Shift+Tab paints it on the pressed one. The menu
 * button's pressed paint shows while the mouse is down.
 */
async function auditPointerFocus(browser, skin) {
    const lab = (params) =>
        labUrl({ chrome: "0", skin, viewport: "fit", ...params });
    const homeLab = lab({
        scenario: "home-states",
        homeStation: "on",
        homeCloud: "owned",
        homeExpanded: "none",
    });
    const uxLab = lab({ scenario: "ux-foundations" });
    const byTestId = (id) => (page) =>
        page.locator(`[data-testid="${id}"]:visible`).first();
    const targets = [
        {
            kind: "menu button",
            id: "nav-settings",
            url: new URL("/", BASE_URL).toString(),
            ready: "home-cards",
            locate: byTestId("nav-settings"),
            pressedWhileDown: true,
        },
        {
            kind: "Home card",
            id: "home-card-cloud-toggle",
            url: homeLab,
            ready: "home-card-cloud-toggle",
            locate: byTestId("home-card-cloud-toggle"),
        },
        {
            kind: "Home card",
            id: "home-card-this-device-toggle",
            url: homeLab,
            ready: "home-card-this-device",
            locate: byTestId("home-card-this-device-toggle"),
        },
        {
            kind: "Button",
            id: "primary-action",
            url: uxLab,
            ready: "ux-foundations",
            locate: (page) =>
                page.getByRole("button", {
                    name: "primary action",
                    exact: true,
                }),
        },
        {
            kind: "list row",
            id: "list-row",
            url: uxLab,
            ready: "ux-foundations",
            locate: (page) =>
                page.getByRole("button", { name: /^Pressable row/ }),
            // Its lab neighbours are lab-only RN controls (Switch, skin
            // picker) with the browser ring; only the row itself is checked.
            neighbourRing: false,
        },
        {
            kind: "segmented control",
            id: "segment-second",
            url: uxLab,
            ready: "ux-foundations",
            locate: (page) =>
                page.getByRole("radio", { name: "Second", exact: true }),
        },
        {
            kind: "settings switch",
            id: "settings-sound-toggle",
            url: new URL("/settings", BASE_URL).toString(),
            ready: "settings-title",
            locate: byTestId("settings-sound-toggle"),
        },
        {
            // Phone-browser claim modal (lab fixture). Activating Open in
            // Ryve shows its loading state, which releases focus, so the
            // mouse is pressed on it and released off it instead: the
            // pointer focus is the same, without the press. A touch that
            // moves off never focuses, so this target is mouse-only.
            kind: "Ryve modal button",
            id: "ryve-claim-open",
            pressReleasedOff: true,
            url: lab({ scenario: "ryve-handoff", ryveWebDevice: "mobile" }),
            ready: "nav-ryve",
            prepare: async (page) => {
                await page.getByTestId("nav-ryve").click();
                await page.getByTestId("ryve-claim-open").waitFor();
                // Reduce Motion crossfade is 150 ms.
                await page.waitForTimeout(420);
            },
            locate: byTestId("ryve-claim-open"),
        },
        {
            // The selected skin's own row: re-applying it keeps the accent.
            kind: "Appearance radio",
            id: `appearance-${skin}`,
            url: new URL("/appearance", BASE_URL).toString(),
            ready: "appearance-options",
            locate: (page) =>
                page
                    .locator(`[data-testid="appearance-${skin}"]:visible input`)
                    .first(),
        },
    ];
    const inputs = [
        { width: 1280, input: "mouse click", touch: false },
        { width: 390, input: "touch tap", touch: true },
    ];
    for (const { width, input, touch } of inputs) {
        const context = await browser.newContext({
            viewport: { width, height: HEIGHT[width] },
            reducedMotion: "reduce",
            serviceWorkers: "block",
            hasTouch: touch,
            isMobile: touch,
        });
        await context.addInitScript((value) => {
            if (!sessionStorage.getItem("web-acceptance-seeded")) {
                localStorage.setItem("appSkin", value);
                sessionStorage.setItem("web-acceptance-seeded", "1");
            }
        }, skin);
        try {
            const page = await context.newPage();
            for (const target of targets) {
                if (touch && target.pressReleasedOff) continue;
                const shot = `pointer-focus-${target.id}-${width}-${skin}`;
                const how = target.pressReleasedOff
                    ? "mouse press released off"
                    : input;
                const base = {
                    screen: target.kind,
                    width,
                    skin,
                    input: how,
                    evidence: `acceptance/${shot}.png`,
                };
                await page.goto(target.url);
                await page
                    .locator(`[data-testid="${target.ready}"]:visible`)
                    .first()
                    .waitFor({ timeout: 120000 });
                await page.waitForTimeout(400);
                if (target.prepare) await target.prepare(page);
                const locator = target.locate(page);
                if (!(await locator.count())) {
                    check(
                        base,
                        `pointer focus ${target.id}`,
                        false,
                        "not rendered",
                    );
                    continue;
                }
                await locator.scrollIntoViewIfNeeded();
                // Identifies the pressed control again after Shift+Tab.
                await locator.evaluate((element) => {
                    element.dataset.pointerFocusTarget = "1";
                });
                if (!touch) await page.mouse.move(1, 1);
                const before = await interactionPaint(locator);
                if (touch) await locator.tap();
                else if (target.pressReleasedOff) {
                    const box = await locator.boundingBox();
                    await page.mouse.move(
                        box.x + box.width / 2,
                        box.y + box.height / 2,
                    );
                    await page.mouse.down();
                    await page.mouse.move(1, 1, { steps: 4 });
                    await page.mouse.up();
                } else if (target.pressedWhileDown) {
                    const box = await locator.boundingBox();
                    await page.mouse.move(
                        box.x + box.width / 2,
                        box.y + box.height / 2,
                    );
                    await page.waitForTimeout(100);
                    const hovered = await interactionPaint(locator);
                    await page.mouse.down();
                    await page.waitForTimeout(100);
                    const pressing = await interactionPaint(locator);
                    await page.mouse.up();
                    check(
                        base,
                        `pressed paint while pressing ${target.id}`,
                        pressing.background !== hovered.background,
                        `hover ${hovered.background}, pressed ${pressing.background}`,
                    );
                } else await locator.click();
                if (!touch) await page.mouse.move(1, 1);
                await page.waitForTimeout(400);
                const after = await interactionPaint(locator);
                await page.screenshot({ path: join(output, `${shot}.png`) });
                const outlines = after.nodes.filter(
                    (node, i) =>
                        node.outline !== "none" &&
                        node.outline !== before.nodes[i]?.outline,
                );
                const shadows = after.nodes.filter(
                    (node, i) => node.shadow !== before.nodes[i]?.shadow,
                );
                check(
                    base,
                    `no focus ring after ${how} ${target.id}`,
                    !after.focusVisible &&
                        outlines.length === 0 &&
                        shadows.length === 0,
                    `focused ${after.focused}, :focus-visible ${after.focusVisible}, ` +
                        `outline ${outlines.map((node) => node.outline).join(" | ") || "none"}, ` +
                        `box-shadow ${shadows.map((node) => node.shadow).join(" | ") || "unchanged"}`,
                    { focused: after.focused },
                );
                check(
                    base,
                    `no pressed paint after ${how} ${target.id}`,
                    after.background === before.background,
                    `before ${before.background}, after ${after.background}`,
                );
                // Keyboard after the press: the ring comes back.
                await snapshotRingPaint(page);
                await page.keyboard.press("Tab");
                const next = await focusInfo(page, SKIN_ACCENT[skin]);
                await page.keyboard.press("Shift+Tab");
                const returned = await focusInfo(page, SKIN_ACCENT[skin]);
                const backOnTarget = await page.evaluate(
                    () =>
                        document.activeElement?.dataset?.pointerFocusTarget ===
                        "1",
                );
                await page.screenshot({
                    path: join(output, `${shot}-keyboard.png`),
                });
                check(
                    { ...base, input: "keyboard after pointer" },
                    `Tab after ${how} ${target.id} paints the ring`,
                    (target.neighbourRing === false ||
                        next?.indicator === "accent") &&
                        backOnTarget &&
                        returned?.indicator === "accent",
                    `Tab → ${next?.id} (${next?.indicator}), Shift+Tab → ${returned?.id} (${returned?.indicator}, pressed control ${backOnTarget})`,
                );
            }
        } finally {
            await context.close();
        }
    }
}

/** Modals: Escape closes dismissible panels (focus restored), never nondismissible ones. */
async function auditModals(browser, width, skin) {
    const kb = { width, skin, input: "keyboard" };
    const context = await newContext(browser, { width, skin });
    try {
        const page = await context.newPage();
        // Settings › Rewards / OAT → the Ryve claim modal (dismissible; signed
        // out on web there is no claim, so it offers Get Ryve, never a failure).
        for (const [route, ready, source] of [
            ["/settings", "settings-title", "settings-rewards"],
            ["/", "home-cards", "nav-ryve"],
        ]) {
            const base = { ...kb, screen: `${route} Ryve panel` };
            await page.goto(new URL(route, BASE_URL).toString());
            await page
                .locator(`[data-testid="${ready}"]:visible`)
                .first()
                .waitFor({ timeout: 120000 });
            const trigger = page
                .locator(`[data-testid="${source}"]:visible`)
                .first();
            await trigger.focus();
            await page.keyboard.press("Enter");
            const panel = page.getByTestId("ryve-claim");
            await panel.waitFor();
            await page.waitForTimeout(400);
            check(
                base,
                "Ryve claim modal, not a failure",
                (await page.getByTestId("ryve-claim-failure").count()) === 0,
                "ryve-claim-failure shown",
            );
            // Focus is trapped inside the panel.
            let escaped = null;
            for (let i = 0; i < 8; i++) {
                await page.keyboard.press("Tab");
                const info = await focusInfo(page);
                if (!info?.inDialog) {
                    escaped = info?.id ?? "body";
                    break;
                }
            }
            check(
                base,
                "focus trapped in modal",
                escaped == null,
                `focus left to ${escaped}`,
            );
            const entries = await measureTextApca(
                page,
                '[data-testid="ryve-claim"]',
            );
            const summary = summarizeApca(entries);
            apcaTable.push({
                screen: `${route} Ryve panel`,
                width,
                skin,
                ...summary,
                failures: entries.filter((e) => e.lc < e.required).length,
            });
            check(
                { ...base, input: "visual" },
                "APCA (75/45/30, opaque, no text opacity)",
                entries.length > 0 &&
                    entries.every(
                        (e) =>
                            e.lc >= e.required &&
                            e.alpha === 1 &&
                            e.opacity > 0.999,
                    ),
                entries
                    .filter((e) => e.lc < e.required)
                    .map((e) => `“${e.text}” ${e.lc}`)
                    .join("; "),
                {
                    minLc: summary.body?.lc ?? null,
                    minTitleLc: summary.title?.lc ?? null,
                },
            );
            await page.screenshot({
                path: join(
                    output,
                    `modal-ryve-${route === "/" ? "home" : "settings"}-${width}-${skin}.png`,
                ),
            });
            await page.keyboard.press("Escape");
            let closed = true;
            try {
                await panel.waitFor({ state: "detached", timeout: 3000 });
            } catch {
                closed = false;
            }
            check(
                base,
                "Escape closes dismissible modal",
                closed,
                "still open",
            );
            await page.waitForTimeout(150);
            const focused = await page.evaluate(
                () => document.activeElement?.dataset?.testid ?? null,
            );
            check(
                base,
                "focus restored to source",
                focused === source,
                `focus on ${focused}`,
            );
        }

        // Nondismissible restart consent (Home lab, peers connected).
        {
            const base = { ...kb, screen: "home-lab restart consent" };
            await page.goto(
                labUrl({
                    scenario: "home-states",
                    viewport: "fit",
                    chrome: "0",
                    skin,
                    homeStation: "on",
                    homeSettings: "1",
                    homeExpanded: "this-device",
                }),
            );
            await page.waitForSelector(READY_SELECTOR);
            const track = page.getByTestId("home-public-peers-track");
            // Centre the slider so the drag never starts under the nav.
            await track.evaluate((element) =>
                element.scrollIntoView({ block: "center" }),
            );
            await page.waitForTimeout(200);
            const box = await track.boundingBox();
            const y = box.y + box.height / 2;
            await page.mouse.move(box.x + box.width - 10, y);
            await page.mouse.down();
            for (let step = 1; step <= 8; step++)
                await page.mouse.move(box.x + box.width - 10 - step * 15, y);
            await page.mouse.up();
            const confirm = page.getByTestId("runtime-settings-confirm");
            await confirm.waitFor();
            await page.waitForTimeout(400);
            await page.keyboard.press("Escape");
            await page.waitForTimeout(400);
            check(
                base,
                "Escape ignored by nondismissible modal",
                await confirm.isVisible(),
                "closed on Escape",
            );
            const entries = await measureTextApca(page, '[role="dialog"]');
            const summary = summarizeApca(entries);
            apcaTable.push({
                screen: "restart consent modal",
                width,
                skin,
                ...summary,
                failures: entries.filter((e) => e.lc < e.required).length,
            });
            await page.screenshot({
                path: join(
                    output,
                    `modal-restart-consent-${width}-${skin}.png`,
                ),
            });
            await page.getByTestId("runtime-settings-cancel").click();
            let closed = true;
            try {
                await confirm.waitFor({ state: "detached", timeout: 3000 });
            } catch {
                closed = false;
            }
            check(
                base,
                "Cancel closes nondismissible modal",
                closed,
                "still open",
            );

            // Toast (lab OAT action): above the nav with 16 clearance, APCA.
            const toastBase = {
                ...kb,
                screen: "home-lab toast",
                input: "pointer",
            };
            await page.getByTestId("nav-ryve").click();
            const toast = page.getByTestId("toast-message");
            await toast.waitFor();
            await page.waitForFunction(
                () =>
                    getComputedStyle(
                        document.querySelector('[data-testid="toast-message"]'),
                    ).opacity === "1",
            );
            const toastBox = await toast.boundingBox();
            const navNow = await navBox(page);
            check(
                toastBase,
                "toast clears the nav by 16",
                toastBox != null &&
                    navNow != null &&
                    toastBox.y + toastBox.height <= navNow.y - 15.5,
                `toast bottom ${toastBox ? toastBox.y + toastBox.height : "?"}, nav ${navNow?.y}`,
            );
            const toastEntries = await measureTextApca(
                page,
                '[data-testid="toast-message"]',
            );
            const toastSummary = summarizeApca(toastEntries);
            apcaTable.push({
                screen: "toast",
                width,
                skin,
                ...toastSummary,
                failures: toastEntries.filter((e) => e.lc < e.required).length,
            });
            check(
                { ...toastBase, input: "visual" },
                "APCA (75/45/30, opaque, no text opacity)",
                toastEntries.length > 0 &&
                    toastEntries.every(
                        (e) =>
                            e.lc >= e.required &&
                            e.alpha === 1 &&
                            e.opacity > 0.999,
                    ),
                toastEntries
                    .filter((e) => e.lc < e.required)
                    .map((e) => `“${e.text}” ${e.lc}`)
                    .join("; "),
                { minLc: toastSummary.body?.lc ?? null },
            );
            await page.screenshot({
                path: join(output, `toast-${width}-${skin}.png`),
            });
        }

        // Diagnostics confirm (Settings lab): idle Escape cancels; focus returns.
        {
            const base = { ...kb, screen: "settings-lab diagnostics confirm" };
            await page.goto(
                labUrl({
                    scenario: "settings-states",
                    chrome: "0",
                    skin,
                    diagnostics: "sent",
                }),
            );
            await page.waitForSelector(READY_SELECTOR);
            const row = page.getByTestId("settings-diagnostic");
            await row.focus();
            await page.keyboard.press("Enter");
            const dialog = page.getByTestId("diagnostics-dialog");
            await dialog.waitFor();
            await page.waitForTimeout(450);
            const initial = await page.evaluate(
                () => document.activeElement?.dataset?.testid,
            );
            check(
                base,
                "destructive/confirm initial focus Cancel",
                initial === "diagnostics-cancel",
                `focus on ${initial}`,
            );
            await page.keyboard.press("Escape");
            let closed = true;
            try {
                await dialog.waitFor({ state: "detached", timeout: 3000 });
            } catch {
                closed = false;
            }
            check(base, "Escape cancels idle confirm", closed, "still open");
            await page.waitForTimeout(150);
            const focused = await page.evaluate(
                () => document.activeElement?.dataset?.testid ?? null,
            );
            check(
                base,
                "focus restored to source",
                focused === "settings-diagnostic",
                `focus on ${focused}`,
            );
        }
    } finally {
        await context.close();
    }
}

/** Reduce Motion: crossfade without morph; nav selection is colour only (no pill). */
async function auditMotion(browser, skin) {
    for (const reduced of [true, false]) {
        const width = 390;
        const base = {
            screen: "settings › Rewards panel",
            width,
            skin,
            input: reduced ? "Reduce Motion" : "motion",
        };
        const context = await newContext(browser, { width, skin, reduced });
        try {
            const page = await context.newPage();
            await page.goto(new URL("/settings", BASE_URL).toString());
            await page
                .locator('[data-testid="settings-title"]:visible')
                .first()
                .waitFor({ timeout: 120000 });
            await page
                .locator('[data-testid="settings-rewards"]:visible')
                .first()
                .click();
            const panel = page.getByTestId("ryve-claim");
            await panel.waitFor();
            await page.waitForTimeout(40);
            const early = await panel.evaluate(
                (element) => getComputedStyle(element).transform,
            );
            await page.waitForTimeout(500);
            const late = await panel.evaluate((element) => ({
                transform: getComputedStyle(element).transform,
                opacity: Number(getComputedStyle(element).opacity),
            }));
            const identity = (value) =>
                ["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(value);
            check(
                base,
                reduced
                    ? "modal crossfade only (no morph)"
                    : "modal morphs from source",
                late.opacity === 1 &&
                    (reduced
                        ? identity(early)
                        : !identity(early) || early !== late.transform),
                `early ${early}, late ${late.transform} opacity ${late.opacity}`,
            );
            await page.getByTestId("ryve-claim-close").click();
            await panel.waitFor({ state: "detached" });
            // Nav selection: no selection pill; the
            // selected icon + label switch to the accent at once, with or
            // without Reduce Motion (nothing slides any more).
            await page
                .locator('[data-testid="nav-dashboard"]:visible')
                .first()
                .click();
            await page.waitForFunction(
                () =>
                    document
                        .querySelector('[data-testid="nav-dashboard"]')
                        ?.getAttribute("aria-selected") === "true",
                undefined,
                { timeout: 10000 },
            );
            const selection = await page.evaluate(() => {
                const tab = (id) =>
                    document.querySelector(`[data-testid="${id}"]`);
                const label = (id) =>
                    [...tab(id).querySelectorAll('[dir="auto"]')].at(-1);
                return {
                    pills: document.querySelectorAll(
                        '[data-testid="nav-selection"]',
                    ).length,
                    selected:
                        tab("nav-dashboard").getAttribute("aria-selected"),
                    active: getComputedStyle(label("nav-dashboard")).color,
                    idle: getComputedStyle(label("nav-settings")).color,
                    transition: getComputedStyle(label("nav-dashboard"))
                        .transitionDuration,
                };
            });
            check(
                { ...base, screen: "nav selection" },
                "nav selection: accent label, no pill, instant",
                selection.pills === 0 &&
                    selection.selected === "true" &&
                    selection.active === NAV_ACTIVE[skin] &&
                    selection.idle === NAV_IDLE[skin] &&
                    /^0s(, 0s)*$/.test(selection.transition),
                `pills ${selection.pills}, aria-selected ${selection.selected}, selected ${selection.active}, unselected ${selection.idle}, transition ${selection.transition}`,
            );
        } finally {
            await context.close();
        }
    }
}

/** Resize across the acceptance widths without layout breakage. */
async function auditResize(browser, screen, skin) {
    const context = await newContext(browser, { width: 1440, skin });
    const base = {
        screen: screen.id,
        width: "1440→320→1440",
        skin,
        input: "resize",
    };
    try {
        const { page } = await openScreen(context, screen, skin);
        const problems = [];
        for (const width of [1280, 390, 320, 1440]) {
            await page.setViewportSize({ width, height: HEIGHT[width] });
            await page.waitForTimeout(350);
            const tagged = await tagScreen(page, screen);
            const nav = await navBox(page);
            const overflow = await page.evaluate(
                () => document.documentElement.scrollWidth - window.innerWidth,
            );
            if (overflow > 1)
                problems.push(`${width}: horizontal overflow ${overflow}`);
            if (
                screen.root !== "body" &&
                (!tagged.clamp ||
                    Math.abs(tagged.clamp.width - Math.min(width, 600)) > 1)
            )
                problems.push(`${width}: clamp ${tagged.clamp?.width}`);
            if (
                screen.nav !== false &&
                (!nav ||
                    Math.abs(nav.x + nav.width / 2 - width / 2) > 1 ||
                    Math.round(HEIGHT[width] - nav.y - nav.height) !== 8)
            )
                problems.push(
                    `${width}: nav ${nav ? `${nav.x},${nav.y}` : "missing"}`,
                );
            if (
                !(await page
                    .locator(`[data-testid="${screen.ready}"]:visible`)
                    .count())
            )
                problems.push(`${width}: ${screen.ready} not visible`);
            await page.screenshot({
                path: join(output, `resize-${screen.id}-${width}-${skin}.png`),
            });
        }
        check(
            base,
            "resize without breakage",
            problems.length === 0,
            problems.join("; "),
        );
    } finally {
        await context.close();
    }
}

/** Tab switches, sub-page push/back/forward, pop-to-root, reload, deep links. */
async function auditHistory(browser, width) {
    const skin = "current";
    const base = { screen: "history", width, skin, input: "history" };
    const context = await newContext(browser, { width, skin });
    try {
        const page = await context.newPage();
        const go = (path) =>
            page.waitForURL((url) => url.pathname === path, { timeout: 15000 });
        const tab = (id) =>
            page.locator(`[data-testid="${id}"]:visible`).first();
        await page.goto(new URL("/", BASE_URL).toString());
        await tab("home-cards").waitFor({ timeout: 120000 });
        const startLength = await page.evaluate(() => history.length);
        await tab("nav-settings").click();
        await go("/settings");
        await tab("nav-dashboard").click();
        await go("/hosted-dashboard");
        await tab("nav-settings").click();
        await go("/settings");
        const afterTabs = await page.evaluate(() => history.length);
        // Tab switches leave [Home, tab root]:
        // one entry above Home however many switches, and browser Back from
        // a tab root returns to Home.
        check(
            base,
            "tab switches keep [Home, tab root] history",
            afterTabs === startLength + 1,
            `history ${startLength} → ${afterTabs}`,
        );
        await page.goBack();
        let backHome = true;
        try {
            await go("/");
        } catch {
            backHome = false;
        }
        check(base, "Back from a tab root → Home", backHome, page.url());
        await tab("nav-settings").click();
        await go("/settings");
        await tab("skin-picker").click();
        await go("/appearance");
        await page.goBack();
        await go("/settings");
        await page.goForward();
        await go("/appearance");
        check(base, "sub-page back/forward", true);
        await tab("nav-settings").click();
        await go("/settings");
        await tab("settings-title").waitFor();
        check(base, "active tab on sub-page pops to root", true);
        await page.reload();
        await tab("settings-title").waitFor({ timeout: 120000 });
        check(
            base,
            "reload keeps route",
            new URL(page.url()).pathname === "/settings",
            page.url(),
        );
        // Deep link to a sub-page; its back row falls back to the parent.
        for (const [route, back, parent] of [
            ["/station-name", "station-name-back", "/settings"],
            ["/appearance", "appearance-back", "/settings"],
            ["/account", "account-back", "/settings"],
            ["/personal-pairing", "pairing-back", "/settings"],
        ]) {
            await page.goto(new URL(route, BASE_URL).toString());
            await tab(back).waitFor({ timeout: 120000 });
            await tab(back).click();
            let ok = true;
            try {
                await go(parent);
            } catch {
                ok = false;
            }
            check(
                { ...base, input: "deep link" },
                `deep link ${route} → back row → ${parent}`,
                ok,
                page.url(),
            );
        }
        await page.goto(new URL("/quiet-hours", BASE_URL).toString());
        await tab("settings-title").waitFor({ timeout: 120000 });
        check(
            { ...base, input: "deep link" },
            "/quiet-hours redirects to Settings on web",
            new URL(page.url()).pathname === "/settings",
            page.url(),
        );
    } finally {
        await context.close();
    }
}

/**
 * Runs every other `visual/verify-*.mjs` as a child process. The verifiers
 * are independent (each launches its own browser against CONDUIT_WEB_URL and
 * writes its own subfolder of the evidence root), so they run in a bounded
 * pool (`--verifier-concurrency`, default 4; 1 = one after another),
 * longest-first by the last report's timings or the static hints. Each keeps
 * its own `verifier-logs/<name>.log`; progress prints whole lines on start
 * and finish only, and results come back in alphabetical order as before.
 */
async function runVerifiers(concurrency, plan) {
    const logs = ensureDir(join(evidenceRoot, "verifier-logs"));
    // The hosted-auth verifier runs against the synthetic-auth export
    // (`--auth-url`); without one it does not run, which fails the run.
    const authUrl = assertLoopbackBaseUrl(
        args["auth-url"] ?? "http://localhost:8118",
        "--auth-url",
    ).href;
    const authServerUp = await fetchLoopbackUrl(authUrl)
        .then((response) => response.status === 200)
        .catch(() => false);
    const order = scheduleLongestFirst(plan.planned, previousVerifierSeconds());
    console.log(
        `Verifiers: ${plan.planned.length} of ${plan.all.length}, concurrency ${concurrency}${concurrency > 1 ? `, longest first (${order.slice(0, concurrency).join(", ")} …)` : ""}`,
    );
    const byName = new Map();
    await runPool(order, concurrency, async (name) => {
        const auth = name === "verify-hosted-auth.web.mjs";
        const argv = [join("visual", name)];
        const env = {
            ...verifierChildEnvironment(
                process.env,
                join(
                    PROJECT_ROOT,
                    "visual",
                    "verifier-network-guard-preload.mjs",
                ),
            ),
            CONDUIT_EVIDENCE_ROOT: evidenceRoot,
            // The synthetic-auth export, for checks that need the auth SDK
            // configured (desktop handoff isolation).
            CONDUIT_AUTH_WEB_URL: authUrl,
        };
        if (auth) env.CONDUIT_WEB_URL = authUrl;
        const started = Date.now();
        if (auth && !authServerUp) {
            // No synthetic-auth export served: not executed, never waivable.
            const result = {
                script: name,
                mode: "not run: no synthetic-auth export at --auth-url",
                executed: false,
                exitCode: null,
                seconds: 0,
                summary: "not executed",
            };
            byName.set(name, result);
            console.log(`--- ${name}: ${result.mode}`);
            return;
        }
        console.log(
            `--- ${name}${auth ? ` (synthetic-auth export, ${authUrl})` : ""}`,
        );
        const run = await runNodeScript({
            argv,
            cwd: PROJECT_ROOT,
            env,
            logPath: join(logs, `${name}.log`),
        });
        const result = {
            script: name,
            mode: auth
                ? run.status === 3
                    ? "SDK-unavailable fallback only; real auth SDK UNVERIFIED"
                    : "synthetic-auth export"
                : "standalone",
            executed: true,
            exitCode: run.status,
            seconds: Math.round((Date.now() - started) / 1000),
            // Coded only (`summarizeVerifierOutput`): verdict counts,
            // allowlisted finding codes, a coded failure kind.
            verdicts: run.verdicts,
            codes: run.codes,
            failure: run.failure,
            summary: `${describeVerifierSummary(run)}${run.failure ? `; failure ${run.failure}` : ""}`,
        };
        byName.set(name, result);
        console.log(`    ${name}: exit ${run.status} (${result.seconds}s)`);
    });
    return plan.planned.map((name) => byName.get(name)).filter(Boolean);
}

/** Verifier seconds from the previous report in this evidence folder, if any. */
function previousVerifierSeconds() {
    try {
        const saved = JSON.parse(
            readFileSync(join(output, "report.json"), "utf8"),
        );
        return Object.fromEntries(
            (saved.verifiers ?? [])
                .filter((v) => typeof v.seconds === "number")
                .map((v) => [v.script, v.seconds]),
        );
    } catch {
        return {};
    }
}

/** A comma list option: null when absent; unknown or empty names are refused. */
function listOption(name, known) {
    if (args[name] === undefined) return null;
    const values = typeof args[name] === "string" ? args[name].split(",") : [];
    if (!values.length || values.some((value) => !known.includes(value)))
        throw new SweepRefusal(
            `--${name}: expected a comma list of ${known.join(", ")}`,
        );
    return new Set(values);
}
const only = listOption(
    "only",
    SCREENS.map((screen) => screen.id),
);
const sections =
    listOption("sections", WEB_ACCEPTANCE_SECTIONS) ??
    new Set(WEB_ACCEPTANCE_SECTIONS);
const screens = SCREENS.filter((screen) => !only || only.has(screen.id));
const allVerifierScripts = readdirSync(join(PROJECT_ROOT, "visual"))
    .filter((name) => /^verify-.*\.mjs$/.test(name))
    .filter((name) => name !== "verify-web-acceptance.mjs")
    .sort();
const onlyVerifiers = listOption("only-verifiers", allVerifierScripts);
const acceptedUnverified = [
    ...(listOption("accept-unverified", ["verify-hosted-auth.web.mjs"]) ?? []),
];
if ((onlyVerifiers || acceptedUnverified.length) && !args.verifiers)
    throw new SweepRefusal(
        "--only-verifiers and --accept-unverified need --verifiers",
    );
const verifierPlan = args.verifiers
    ? {
          all: allVerifierScripts,
          planned: allVerifierScripts.filter(
              (name) => !onlyVerifiers || onlyVerifiers.has(name),
          ),
      }
    : null;
/**
 * What this run verifies, fingerprinted at the start and the end (the
 * report names one tree only if both agree):
 * - under the web gate (`CONDUIT_GATE_RUN`), nothing here: the gate built
 *   the exports and pinned the tooling itself, verifies both after this run
 *   and writes the provenance (`web-gate-receipt.json`); this report names
 *   only the gate run, never a commit, and consults no git repository;
 * - otherwise the checkout the dev server serves: HEAD, the uncommitted
 *   changes and a fingerprint of their content (a Metro dev server serves
 *   the working copy live). `git` must find this checkout itself, not a
 *   repository around it; otherwise the commit is "unknown".
 */
function treeState() {
    if (process.env.CONDUIT_GATE_RUN) {
        const run = /^[a-z0-9-]{1,64}$/.test(process.env.CONDUIT_GATE_RUN)
            ? process.env.CONDUIT_GATE_RUN
            : "invalid";
        return {
            head: `web-gate run ${run}`,
            label: `web-gate run ${run} (provenance: web-gate-receipt.json)`,
            changes: [],
            fingerprint: "checked by the web gate",
        };
    }
    const git = (...gitArgs) =>
        spawnSync("git", gitArgs, {
            cwd: PROJECT_ROOT,
            encoding: "utf8",
            maxBuffer: 256 * 1024 * 1024,
        }).stdout ?? "";
    const toplevel = git("rev-parse", "--show-toplevel").trim();
    if (!toplevel || realpathSync(toplevel) !== realpathSync(PROJECT_ROOT))
        return {
            head: "unknown",
            label: "unknown (no repository at the checkout root)",
            changes: [],
            fingerprint: "unknown",
        };
    const head = git("rev-parse", "HEAD").trim() || "unknown";
    // `node_modules` may be a symlink to a shared install, which the
    // directory ignore rule doesn't match; it is never part of the tree.
    const outside = ":(exclude)node_modules";
    const changes = git("status", "--porcelain=v1", "--", ".", outside)
        .split("\n")
        .filter(Boolean);
    const untracked = git(
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        ".",
        outside,
    )
        .split("\0")
        .filter(Boolean);
    const hash = createHash("sha256")
        .update(head)
        .update(git("diff", "HEAD", "--binary"));
    for (const path of untracked) {
        hash.update(path);
        try {
            hash.update(readFileSync(join(PROJECT_ROOT, path)));
        } catch {
            hash.update("(unreadable)");
        }
    }
    return {
        head,
        label: `${head}${changes.length ? "+dirty" : ""}`,
        changes,
        fingerprint: hash.digest("hex"),
    };
}

// Taken before anything runs, sweep or pooled verifiers, and compared once
// both have finished.
const treeAtStart = treeState();
if (treeAtStart.changes.length)
    console.warn(
        `Working tree has uncommitted changes; this run describes ${treeAtStart.head}+dirty, not ${treeAtStart.head}:\n  ${treeAtStart.changes.join("\n  ")}`,
    );
const verifierConcurrency = Number(args["verifier-concurrency"] ?? 4);
if (!Number.isInteger(verifierConcurrency) || verifierConcurrency < 1)
    throw new SweepRefusal("--verifier-concurrency must be a positive integer");
// With a pool the verifiers start alongside the sweep (they share nothing
// with it but the server); `1` keeps the old order, sweep then verifiers.
const verifierRun =
    verifierPlan && verifierConcurrency > 1
        ? runVerifiers(verifierConcurrency, verifierPlan)
        : null;
const commit = treeAtStart.label;
// Units of work (`planWebAcceptanceUnits`): the full set and this run's
// plan. Each planned unit runs through `runUnit`; only a unit whose audit
// returns normally counts as completed.
const resizeScreenIds = (list) =>
    list.filter((s) => !s.lab && !s.expectPath).map((s) => s.id);
const allUnits = planWebAcceptanceUnits({
    screenIds: SCREENS.map((screen) => screen.id),
    resizeScreenIds: resizeScreenIds(SCREENS),
    widths: WIDTHS,
    skins: SKINS,
    sections: WEB_ACCEPTANCE_SECTIONS,
});
const plannedUnits = planWebAcceptanceUnits({
    screenIds: screens.map((screen) => screen.id),
    resizeScreenIds: resizeScreenIds(screens),
    widths: WIDTHS,
    skins: SKINS,
    sections: [...sections],
});
const completedUnits = [];
const screenById = (id) => SCREENS.find((screen) => screen.id === id);

/**
 * Runs one unit. It completes only if its audit returns normally AND
 * recorded at least one validation check of its own; a throw or an empty
 * audit records one coded failed row (`unitRun: true`, not a validation
 * check) and leaves it incomplete.
 */
async function runUnit(unit, run) {
    const section = unit.split(":")[0];
    const failUnit = (detail) =>
        check(
            { screen: section, input: "run", unit },
            `${section} run (incomplete)`,
            false,
            detail,
            { unitRun: true },
        );
    unitInProgress.current = unit;
    try {
        await run();
        const checks = rows.filter(
            (row) => row.unit === unit && !row.unitRun,
        ).length;
        if (checks > 0) completedUnits.push(unit);
        else failUnit("no checks recorded");
    } catch (error) {
        failUnit(classifyEvidenceError(error));
    } finally {
        unitInProgress.current = null;
    }
}

let browser = null;
try {
    browser = await launchGuardedChromium();
} catch (error) {
    check(
        { screen: "sweep", input: "run" },
        "browser launch",
        false,
        classifyEvidenceError(error),
    );
}
if (browser)
    try {
        const runners = {
            screens: (id, width, skin) =>
                audit(browser, screenById(id), Number(width), skin),
            hover: (skin) => auditHover(browser, skin),
            "pointer-focus": (skin) => auditPointerFocus(browser, skin),
            motion: (skin) => auditMotion(browser, skin),
            modals: (width, skin) => auditModals(browser, Number(width), skin),
            resize: (id) =>
                auditResize(browser, screenById(id), "classic-dark"),
            history: (width) => auditHistory(browser, Number(width)),
        };
        for (const unit of plannedUnits) {
            const [section, ...params] = unit.split(":");
            await runUnit(unit, () => runners[section](...params));
        }
    } finally {
        await browser.close().catch(() => {});
    }

const verifiers = verifierRun
    ? await verifierRun
    : verifierPlan
      ? await runVerifiers(1, verifierPlan)
      : [];
const treeAtEnd = treeState();
const treeChanged = treeAtEnd.fingerprint !== treeAtStart.fingerprint;
if (treeChanged)
    findings.push(
        `Working tree changed during the run (${treeAtStart.label} → ${treeAtEnd.label}); results mix trees and are not valid for either.`,
    );
for (const row of rows.filter((r) => r.result !== "PASS"))
    findings.push(
        `${row.screen} ${row.width ?? "-"} ${row.skin ?? "-"} ${row.check}: ${row.detail}`,
    );
// Planned vs completed, classified before anything is serialized so
// report.json, matrix.md, the summary line and the exit code all carry the
// same verdict. The facts are saved too: the gate recomputes the verdict
// from them for its own invocation (`verifyGateAcceptanceReport`).
const validationRows = rows.filter((row) => !row.unitRun);
const facts = {
    allUnits,
    plannedUnits,
    completedUnits,
    unitChecks: plannedUnits.map((unit) => ({
        unit,
        checks: validationRows.filter((row) => row.unit === unit).length,
    })),
    checks: validationRows.length,
    failedChecks: rows.filter((r) => r.result !== "PASS").length,
    verifiers: verifierPlan && {
        ...verifierPlan,
        results: verifiers.map(({ script, executed, exitCode }) => ({
            script,
            executed,
            exitCode,
        })),
    },
    acceptedUnverified,
    treeChanged,
};
let run = classifyWebAcceptanceRun({
    sweep: facts,
    verifiers: facts.verifiers,
    acceptedUnverified,
    treeChanged,
});
for (const reason of run.partialReasons)
    findings.push(`Coverage gap: ${reason}`);
const report = {
    gate: {
        run: process.env.CONDUIT_GATE_RUN ?? null,
        nonce: process.env.CONDUIT_GATE_NONCE ?? null,
    },
    commit,
    coverage: run.coverage,
    run,
    facts,
    tree: {
        uncommittedAtStart: treeAtStart.changes,
        changedDuringRun: treeChanged,
    },
    baseUrl: BASE_URL,
    generatedAt: new Date().toISOString(),
    totals: {
        checks: rows.length,
        passed: rows.filter((r) => r.result === "PASS").length,
        failed: rows.filter((r) => r.result !== "PASS").length,
    },
    apca: apcaTable,
    rows,
    verifiers,
    findings,
};
// What is judged is what is saved (`writeAcceptanceReport`): the verdict
// from the facts as read back from report.json; the matrix, the summary and
// the exit code use it.
({ run } = writeAcceptanceReport({
    output,
    report,
    screenIds: SCREENS.map((screen) => screen.id),
}));
const count = (state) =>
    run.verifiers.filter((entry) => entry.state === state).length;
console.log(
    `Web acceptance — ${run.coverage === "full" ? "full" : "PARTIAL"} coverage, ${completedUnits.length}/${plannedUnits.length} planned units completed (${allUnits.length} in a full sweep): ${report.totals.passed}/${report.totals.checks} checks pass, ${report.totals.failed} fail` +
        (verifierPlan
            ? `; verifiers ${count("passed")}/${verifierPlan.planned.length} pass, ${count("unverified-waived")} waived (partial), ${run.verifiers.length - count("passed") - count("unverified-waived")} fail or not run`
            : "; verifiers not requested") +
        `. Evidence: ${output}`,
);
if (treeChanged)
    console.error(
        "FAIL: the working tree changed during the run (the dev server serves it live); rerun on a tree nobody is editing.",
    );
if (!run.passed) {
    console.error(
        `FAIL: ${run.failureReasons.length} reason(s); see report.json`,
    );
    process.exitCode = 1;
}
