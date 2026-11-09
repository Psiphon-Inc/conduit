/*
 * Copyright (c) 2026, Psiphon Inc.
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
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { redactEvidenceText } from "./evidence-text-redaction.mjs";
import { PRIVATE_SCREENSHOT_REGIONS } from "./screenshot-privacy.mjs";
import {
    assertLoopbackBaseUrl,
    fetchLoopbackUrl,
} from "./verifier-network-guard.mjs";

export const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BASELINE_ROOT = join(PROJECT_ROOT, "visual", "baselines");
export const ARTIFACT_ROOT = join(PROJECT_ROOT, "artifacts", "visual-diff");
export const CURRENT_ROOT = join(ARTIFACT_ROOT, "current");
export const DIFF_ROOT = join(ARTIFACT_ROOT, "diff");
export const REPORT_ROOT = join(ARTIFACT_ROOT, "reports");
// Package evidence for the 2.6 verifiers. Accepted packages' folders are never
// overwritten: the current package is the default, later ones set the variable.
export const PACKAGE_EVIDENCE_ROOT =
    process.env.CONDUIT_EVIDENCE_ROOT ??
    join(PROJECT_ROOT, "artifacts", "conduit-2.6", "home", "web");

// Default matches `npm run visual:serve`. The capture browser is always the
// Playwright-managed headless Chromium with an ephemeral profile — it never
// launches or reads the developer's own Chrome installation or profiles.
// Always a literal loopback URL: verifier browsers can reach nothing else
// (see verifier-network-guard.mjs), and Node-side requests (the
// reachability check) must not either.
export const BASE_URL = assertLoopbackBaseUrl(
    process.env.CONDUIT_WEB_URL ?? "http://localhost:8090",
).href.replace(/\/$/, "");

export const VIEWPORTS = [
    { id: "mobile", width: 390, height: 844 },
    { id: "desktop", width: 1280, height: 800 },
];

export const READY_SELECTOR = '[data-visualready="true"]';

export function stageSelector(renderer) {
    return `[data-visualstage="${renderer}"]`;
}

export function labUrl(params) {
    const url = new URL("/orb-lab", BASE_URL);
    for (const [key, value] of Object.entries(params)) {
        if (value != null) {
            url.searchParams.set(key, String(value));
        }
    }
    return url.toString();
}

export function parseArgs(argv) {
    const args = {};
    for (const raw of argv.slice(2)) {
        const match = /^--([a-z-]+)(?:=(.*))?$/.exec(raw);
        if (!match) {
            // Fixed text: a diagnostic never echoes the caller's argument.
            throw new Error("Unrecognized argument");
        }
        args[match[1]] = match[2] ?? true;
    }
    return args;
}

export function ensureDir(path) {
    mkdirSync(path, { recursive: true });
    return path;
}

export async function assertServerReachable() {
    try {
        const response = await fetchLoopbackUrl(BASE_URL);
        if (response.status >= 500) {
            throw new Error(`Server responded with ${response.status}`);
        }
    } catch (error) {
        throw new Error(
            `Cannot reach the Conduit web app at ${BASE_URL} (${error.message}).\n` +
                `Start it first with: npm run web\n` +
                `Or point CONDUIT_WEB_URL at a running instance.`,
        );
    }
}

/** Reads the scenario registry from the lab page (single source of truth). */
export async function fetchScenarios(page) {
    await page.goto(labUrl({ chrome: "0" }), { waitUntil: "load" });
    await page.waitForFunction(
        () => Array.isArray(window.__ORB_VISUAL_SCENARIOS__),
        undefined,
        { timeout: 120_000 },
    );
    const scenarios = await page.evaluate(
        () => window.__ORB_VISUAL_SCENARIOS__,
    );
    if (!scenarios?.length) {
        throw new Error("Lab page returned an empty scenario registry");
    }
    return scenarios;
}

/** APCA-W3 0.0.98G contrast (Lc) for opaque sRGB text on a background. */
export function apcaLc(text, background) {
    const luminance = ([r, g, b]) =>
        0.2126729 * (r / 255) ** 2.4 +
        0.7151522 * (g / 255) ** 2.4 +
        0.072175 * (b / 255) ** 2.4;
    const clamp = (y) => (y > 0.022 ? y : y + (0.022 - y) ** 1.414);
    const yt = clamp(luminance(text));
    const yb = clamp(luminance(background));
    if (Math.abs(yb - yt) < 0.0005) return 0;
    if (yb > yt) {
        const s = (yb ** 0.56 - yt ** 0.57) * 1.14;
        return s < 0.1 ? 0 : (s - 0.027) * 100;
    }
    const s = (yb ** 0.65 - yt ** 0.62) * 1.14;
    return s > -0.1 ? 0 : (s + 0.027) * 100;
}

/**
 * Interactive elements whose disabled state puts their own text in the Lc 30
 * class. Only the NEAREST such ancestor of a text element counts: text in an
 * enabled control inside a disabled container, or in a disabled-looking
 * container that is not a control, still needs 75/45.
 */
export const APCA_CONTROL_SELECTOR = [
    "button",
    "input",
    "select",
    "textarea",
    "a[href]",
    '[role="button"]',
    '[role="switch"]',
    '[role="slider"]',
    '[role="link"]',
].join(", ");

/**
 * Classic Light APCA surface exceptions (accepted).
 * Both are structural (decided by the DOM, never by the measured colour),
 * Classic Light only, and floor at `SUB_PAGE_BACKDROP_FLOOR` (Lc 55) for
 * body and titles alike (never raising a lower threshold):
 *
 * - `light-sub-page-backdrop`:
 *   Figma's light sub-page backdrop (Home sky + 40% white) cannot carry Lc 75
 *   for small text in any colour. Text whose container chain up to the
 *   element holding the `ScreenGradient` marker paints no surface. Never on
 *   Home or onboarding.
 * - `light-glass-card` (cards match Figma's glass, white 40% everywhere): text whose nearest painted surface is a card marked by
 *   `glassCardMarker` (`data-glass-card="current"`), looking through inner
 *   tiles marked by `glassCardTintMarker`. Tracks, filled buttons, chips,
 *   modals, toasts, the nav and the tour callout paint themselves, so their
 *   text is not on the card; dialogs, toasts and the nav are also refused
 *   outright.
 * - `light-nav-glass` (Figma's exact 40% nav glass): nav labels and icons inside the floating nav's glass
 *   (`navGlassMarker`, `data-nav-glass="current"`: pill and Ryve button).
 *   Figma's 40% fill keeps ≈ Lc 66–69 over the backdrops and cards the nav
 *   rests on but falls to ≈ 17–30 over dark content scrolling beneath it,
 *   which is accepted; its floor is `NAV_GLASS_FLOOR` (Lc 15), which
 *   only catches outright invisibility.
 */
export const SUB_PAGE_BACKDROP_FLOOR = 55;
export const NAV_GLASS_FLOOR = 15;
export const SUB_PAGE_BACKDROP_EXCEPTION = "light-sub-page-backdrop";
export const GLASS_CARD_EXCEPTION = "light-glass-card";
export const NAV_GLASS_EXCEPTION = "light-nav-glass";
const EXCEPTION_FLOORS = {
    [SUB_PAGE_BACKDROP_EXCEPTION]: SUB_PAGE_BACKDROP_FLOOR,
    [GLASS_CARD_EXCEPTION]: SUB_PAGE_BACKDROP_FLOOR,
    [NAV_GLASS_EXCEPTION]: NAV_GLASS_FLOOR,
};
const SURFACE_EXCEPTION_OPTIONS = {
    backdropMarker: "sub-page-backdrop-current",
    neverBackdrop:
        '[data-testid="home-screen"], [data-testid="home-lab"], [data-testid^="onboarding"]',
    neverCard:
        '[role="dialog"], [aria-modal="true"], [data-testid="floating-bottom-nav"], [data-testid="toast-region"], [data-testid="toast-alert-region"], [data-testid="toast-message"]',
    backdropException: SUB_PAGE_BACKDROP_EXCEPTION,
    cardException: GLASS_CARD_EXCEPTION,
    navMarker: '[data-nav-glass="current"]',
    navException: NAV_GLASS_EXCEPTION,
};

/**
 * Browser-side classifier (pass to `handle.evaluate`): the Classic Light
 * surface exception `element`'s text is drawn on, or null. Text inside a
 * light nav glass (`navMarker`) is the nav exception unless an ancestor
 * between it and the marker paints its own surface (then null, normal
 * thresholds). Otherwise it walks up
 * from the text to its nearest painted surface; at each ancestor, in order:
 * 1. an absolutely/fixed positioned child subtree off the text's path (not
 *    the backdrop marker) that paints a background colour, image or
 *    backdrop blur under the text's centre is the nearest surface (the
 *    `BlurGlass` pattern: fill and blur live in a sibling layer, not in an
 *    ancestor) — a glass card only if that painting node is a marked card;
 * 2. holding the backdrop marker as a direct child: the sub-page backdrop
 *    (unless on Home or onboarding);
 * 3. painting a background colour, image or blur itself: a glass card when
 *    marked `data-glass-card="current"`, otherwise no exception — except a
 *    `data-glass-card-tint="current"` inner tile (`glassCardTintMarker`),
 *    which is looked through to the surface beneath it.
 * Pinned by `visual/sub-page-backdrop-classifier.test.mjs`.
 */
export function classifyLightSurfaceException(element, options) {
    const {
        backdropMarker,
        neverBackdrop,
        neverCard,
        backdropException,
        cardException,
        navMarker,
        navException,
    } = options;
    const route = window.location.pathname;
    const backdropAllowed =
        !element.closest(neverBackdrop) &&
        route !== "/" &&
        !route.startsWith("/onboarding");
    const cardAllowed = !element.closest(neverCard);
    const paintsSurface = (node) => {
        const style = getComputedStyle(node);
        const match = /rgba?\(([^)]+)\)/.exec(style.backgroundColor);
        const alpha = match ? Number(match[1].split(",")[3] ?? 1) : 0;
        const blur = style.backdropFilter || style.webkitBackdropFilter;
        return (
            alpha > 0 ||
            style.backgroundImage !== "none" ||
            Boolean(blur && blur !== "none")
        );
    };
    // Nav glass: text inside the marker gets the nav exception only when no
    // ancestor between it and the marker paints its own surface (e.g. the
    // OAT tooltip's opaque panel, or a hovered/pressed item's wash).
    const navGlass = navMarker ? element.closest(navMarker) : null;
    if (navGlass) {
        for (
            let node = element;
            node && node !== navGlass;
            node = node.parentElement
        )
            if (paintsSurface(node)) return null;
        return navException;
    }
    const surfaceOf = (node) =>
        cardAllowed && node.getAttribute("data-glass-card") === "current"
            ? cardException
            : null;
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const covers = (node) => {
        const rect = node.getBoundingClientRect();
        return (
            rect.width > 0 &&
            rect.height > 0 &&
            x >= rect.left &&
            x <= rect.right &&
            y >= rect.top &&
            y <= rect.bottom
        );
    };
    const paintedLayerUnderText = (child) => {
        const position = getComputedStyle(child).position;
        if (position !== "absolute" && position !== "fixed") return null;
        return (
            [child, ...child.querySelectorAll("*")].find(
                (node) => paintsSurface(node) && covers(node),
            ) ?? null
        );
    };
    let onPath = element;
    for (
        let node = element;
        node && node !== document.body;
        onPath = node, node = node.parentElement
    ) {
        if (node !== element) {
            const children = Array.from(node.children);
            for (const child of children) {
                if (
                    child === onPath ||
                    child.getAttribute("data-testid") === backdropMarker
                )
                    continue;
                const layer = paintedLayerUnderText(child);
                if (layer) return surfaceOf(layer);
            }
            if (
                children.some(
                    (child) =>
                        child.getAttribute("data-testid") === backdropMarker,
                )
            )
                return backdropAllowed ? backdropException : null;
        }
        // A light glass-card tint (inner tile) is part of the card: look
        // through it to the surface beneath.
        if (node.getAttribute("data-glass-card-tint") === "current") continue;
        if (paintsSurface(node)) return surfaceOf(node);
    }
    return null;
}

/** `classifyLightSurfaceException` for a Playwright element handle. */
export function lightSurfaceException(handle) {
    return handle.evaluate(
        classifyLightSurfaceException,
        SURFACE_EXCEPTION_OPTIONS,
    );
}

/** True when the handle's text is on the light sub-page backdrop. */
export async function isOnLightSubPageBackdrop(handle) {
    return (
        (await lightSurfaceException(handle)) === SUB_PAGE_BACKDROP_EXCEPTION
    );
}

/**
 * PRD APCA thresholds (open item 4): Lc 75 for body/small text, 45 for
 * titles 24px and larger, 30 for disabled text — text whose nearest
 * interactive ancestor (`APCA_CONTROL_SELECTOR`) is disabled (`disabled` or
 * `aria-disabled="true"`). Text under a Classic Light surface exception
 * (`surfaceException`, see `classifyLightSurfaceException`) needs at most
 * that exception's floor (55 backdrop/card, 15 nav glass); it never raises a
 * lower threshold.
 */
export function apcaRequirement({
    fontSize,
    disabled = false,
    surfaceException = null,
}) {
    const normal = disabled ? 30 : fontSize >= 24 ? 45 : 75;
    return surfaceException
        ? Math.min(
              normal,
              EXCEPTION_FLOORS[surfaceException] ?? SUB_PAGE_BACKDROP_FLOOR,
          )
        : normal;
}

/**
 * APCA entry fields for the surface exceptions: `required` (what the entry
 * must reach), `normalRequired` (the threshold without an exception) and
 * `exception` (the exception id when it lowered the threshold, else null).
 */
export function apcaRequirementFields(info) {
    const required = apcaRequirement(info);
    const normalRequired = apcaRequirement({
        ...info,
        surfaceException: null,
    });
    return {
        required,
        normalRequired,
        exception: required < normalRequired ? info.surfaceException : null,
    };
}

/**
 * Exception summary for a verifier's APCA entries, per exception id:
 * `samples` that used it (threshold lowered), how many are `belowNormal`
 * (would have failed without it), and the `lowest` such Lc.
 */
export function summarizeApcaExceptions(entries) {
    const summary = { floor: SUB_PAGE_BACKDROP_FLOOR };
    for (const id of Object.keys(EXCEPTION_FLOORS)) {
        const used = entries.filter((entry) => entry.exception === id);
        summary[id] = {
            floor: EXCEPTION_FLOORS[id],
            samples: used.length,
            belowNormal: used.filter((entry) => entry.lc < entry.normalRequired)
                .length,
            lowest: used.reduce(
                (min, entry) =>
                    !min || entry.lc < min.lc
                        ? { lc: entry.lc, text: entry.text, state: entry.state }
                        : min,
                null,
            ),
        };
    }
    return summary;
}

/** Log lines (one per exception) for `summarizeApcaExceptions`. */
export function describeApcaExceptions(summary) {
    return Object.keys(EXCEPTION_FLOORS)
        .map((id) => {
            const used = summary[id];
            return used.samples === 0
                ? `${id} exception unused`
                : `${id} exception (floor Lc ${used.floor}): ${used.samples} samples, ${used.belowNormal} below their normal threshold, lowest Lc ${used.lowest.lc} (“${used.lowest.text}”${used.lowest.state ? `, ${used.lowest.state}` : ""})`;
        })
        .join("\n");
}

/**
 * APCA for every painted text element under `rootSelector` (text with a
 * fully transparent, `visibility: hidden/collapse` or `display: none` self or
 * ancestor is skipped; `aria-hidden` text that is painted is measured): the
 * computed
 * text colour against the median of its composited background pixels with
 * the text hidden. Returns entries `{text, fontSize, color, background, lc,
 * required, normalRequired, exception, opacity, alpha, disabled}`; callers
 * assert `lc ≥ required` (`apcaRequirement`: 75 below 24px, 45 at 24px+, 30
 * when disabled; at most 55 on the Classic Light sub-page backdrop or glass
 * cards, see `classifyLightSurfaceException`).
 *
 * `options.occluders` lists selectors of pinned overlays (the floating nav,
 * Home cards): text outside them that currently sits beneath one is skipped,
 * because its sampled background would be the overlay, not its own.
 * `options.exclude` skips text inside matching elements (measured
 * separately). `options.unclippedOnly` skips text partly scrolled out of a
 * clipping ancestor or the viewport, whose clip would sample neighbours;
 * callers that sweep the scroll range measure it at another position.
 */
export async function measureTextApca(page, rootSelector, options = {}) {
    const { PNG } = await import("pngjs");
    const filters = {
        occluders: options.occluders ?? [],
        exclude: options.exclude ?? [],
        unclippedOnly: options.unclippedOnly ?? false,
        controlSelector: APCA_CONTROL_SELECTOR,
        privateSelectors: PRIVATE_SCREENSHOT_REGIONS.map(
            (region) => region.selector,
        ),
    };
    const handles = await page.$$(`${rootSelector} [dir="auto"]`);
    const results = [];
    for (const handle of handles) {
        const info = await handle.evaluate((element, filters) => {
            const occluderSelectors = filters.occluders;
            const own = Array.from(element.childNodes)
                .filter((node) => node.nodeType === Node.TEXT_NODE)
                .map((node) => node.textContent)
                .join("")
                .trim();
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            let opacity = 1;
            // Not painted: self or an ancestor is fully transparent, hidden or
            // not displayed (e.g. the nav's invisible label-measuring copies).
            // Its computed colour is not what anyone sees, so it is not a
            // contrast sample. aria-hidden alone does not skip: visible text
            // hidden from assistive technology (the nav under a modal,
            // non-top modals, the toast glyph) is still seen and measured.
            let unrendered = false;
            for (let node = element; node; node = node.parentElement) {
                const nodeStyle = getComputedStyle(node);
                opacity *= Number(nodeStyle.opacity);
                if (
                    Number(nodeStyle.opacity) === 0 ||
                    nodeStyle.visibility === "hidden" ||
                    nodeStyle.visibility === "collapse" ||
                    nodeStyle.display === "none"
                )
                    unrendered = true;
            }
            const control = element.closest(filters.controlSelector);
            const disabled = Boolean(
                control &&
                    (control.disabled === true ||
                        control.getAttribute("aria-disabled") === "true"),
            );
            let occluded = false;
            for (const selector of occluderSelectors) {
                for (const overlay of document.querySelectorAll(selector)) {
                    if (overlay.contains(element) || !overlay.checkVisibility())
                        continue;
                    const box = overlay.getBoundingClientRect();
                    if (
                        rect.bottom > box.top + 0.5 &&
                        rect.top < box.bottom - 0.5 &&
                        rect.right > box.left + 0.5 &&
                        rect.left < box.right - 0.5
                    )
                        occluded = true;
                }
            }
            const excluded = filters.exclude.some((selector) =>
                element.closest(selector),
            );
            let clipped =
                rect.top < -0.5 ||
                rect.bottom > window.innerHeight + 0.5 ||
                rect.left < -0.5 ||
                rect.right > window.innerWidth + 0.5;
            for (
                let node = element.parentElement;
                filters.unclippedOnly && node && !clipped;
                node = node.parentElement
            ) {
                const overflow = getComputedStyle(node);
                if (
                    overflow.overflowY === "visible" &&
                    overflow.overflowX === "visible"
                )
                    continue;
                const box = node.getBoundingClientRect();
                clipped =
                    rect.top < box.top - 0.5 ||
                    rect.bottom > box.bottom + 0.5 ||
                    rect.left < box.left - 0.5 ||
                    rect.right > box.right + 0.5;
            }
            return {
                text: own,
                // Text in a private region (QR, pairing link, code) is
                // measured but its words are never recorded.
                privateRegion: filters.privateSelectors.some((selector) =>
                    element.closest(selector),
                ),
                color: style.color,
                fontSize: Number.parseFloat(style.fontSize),
                visible:
                    !unrendered &&
                    rect.width > 0 &&
                    rect.height > 0 &&
                    style.visibility !== "hidden" &&
                    rect.bottom > 0 &&
                    rect.top < window.innerHeight,
                rect: {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                },
                opacity,
                disabled,
                occluded,
                skip: excluded || (filters.unclippedOnly && clipped),
            };
        }, filters);
        if (!info.text || !info.visible || info.occluded || info.skip) continue;
        info.surfaceException = await lightSurfaceException(handle);
        const match = /rgba?\(([^)]+)\)/.exec(info.color);
        if (!match) throw new Error(`Unparseable colour ${info.color}`);
        const [r, g, b, a = "1"] = match[1].split(",").map((p) => p.trim());
        await handle.evaluate((element) => {
            element.dataset.apcaColor = element.style.color;
            element.style.color = "transparent";
        });
        const clip = {
            x: Math.max(0, Math.floor(info.rect.x)),
            y: Math.max(0, Math.floor(info.rect.y)),
            width: Math.max(1, Math.floor(info.rect.width)),
            height: Math.max(1, Math.floor(info.rect.height)),
        };
        const png = PNG.sync.read(await page.screenshot({ clip }));
        await handle.evaluate((element) => {
            element.style.color = element.dataset.apcaColor ?? "";
        });
        const channels = [[], [], []];
        for (let i = 0; i < png.data.length; i += 4)
            for (let c = 0; c < 3; c++) channels[c].push(png.data[i + c]);
        const background = channels.map((values) => {
            values.sort((x, y) => x - y);
            return values[Math.floor(values.length / 2)];
        });
        const lc = Math.abs(
            apcaLc([Number(r), Number(g), Number(b)], background),
        );
        results.push({
            text: info.privateRegion
                ? "[private region]"
                : redactEvidenceText(info.text).slice(0, 60),
            fontSize: info.fontSize,
            color: info.color,
            background: `rgb(${background.join(", ")})`,
            lc: Math.round(lc * 10) / 10,
            ...apcaRequirementFields(info),
            opacity: info.opacity,
            alpha: Number(a),
            disabled: info.disabled,
        });
    }
    return results;
}

/**
 * Lowest APCA Lc per requirement class for a set of `measureTextApca`
 * entries: `{samples, body (≥75 class), title (≥45), disabled (≥30),
 * margin}` where each class is `{lc, text} | null` and `margin` is the
 * smallest `lc − required` over all entries (negative means a failure).
 */
export function summarizeApca(entries) {
    const lowest = (required) =>
        entries
            .filter(
                (entry) =>
                    (entry.normalRequired ?? entry.required) === required,
            )
            .reduce(
                (min, entry) =>
                    !min || entry.lc < min.lc
                        ? { lc: entry.lc, text: entry.text }
                        : min,
                null,
            );
    const margins = entries.map((entry) => entry.lc - entry.required);
    return {
        samples: entries.length,
        body: lowest(75),
        title: lowest(45),
        disabled: lowest(30),
        margin: margins.length
            ? Math.round(Math.min(...margins) * 10) / 10
            : null,
    };
}

/**
 * Evidence folder for one area's verifiers: `CONDUIT_EVIDENCE_ROOT` when
 * set, otherwise `artifacts/conduit-2.6/<packageId>/web`. Lets a verifier
 * default to its own folder without touching other verifiers' folders.
 */
export function packageEvidenceRoot(packageId) {
    return (
        process.env.CONDUIT_EVIDENCE_ROOT ??
        join(PROJECT_ROOT, "artifacts", "conduit-2.6", packageId, "web")
    );
}
