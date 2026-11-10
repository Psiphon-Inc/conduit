import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
    classifyEvidenceError,
    writeEvidenceJson,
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
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

// First launch + Home tour (web). Three first-launch pages — Welcome,
// Your privacy and Stay up to date, each with its Figma art in the
// illustration panel (static: Figma defines no motion). Web never had
// onboarding: it gets no first-launch pages, no automatic tour, and
// Settings › Support › More Info keeps opening Learn more (its replay of
// these pages and the tour is native only). The pages are reached directly
// at /onboarding; the engine is verified on web through the visual lab's
// home-states fixture (`homeTour=1`): the same `HomeTour`, all four steps.
//
// Swipes (section 1b): Welcome ⇄ Your privacy by mouse drag, no forward
// swipe past Your privacy until Accept and continue is clicked (rubber band,
// nothing stored, a drag that ends on the button is not a click, while a
// click right after it is), none
// forward from Stay up to date, back swipes always; dots light up with the
// drag; the page change is announced in a polite live region; only the
// current page is reachable by keyboard and assistive technology; Reduce
// Motion snaps swipes and crossfades button turns, full motion slides both.
// Web always lays out left-to-right (right-to-left mirroring is unit tested:
// onboardingSwipe.test.ts, OnboardingScreen.test.tsx).
//
// Checks: page copy, pager n of 3, no 2.5 scene, the art on every page
// (inside and centred in its panel, scaled with it, image loaded, hidden
// from AT, still with and without Reduce Motion), no
// nav and actions on screen; web More Info opens
// Learn more and queues no tour; an install onboarded by an earlier version
// gets no pages and no tour on web (native gives it the tour once:
// maestro/flows/onboarding/upgrade-tour.yaml); tour copy (the 2026-10-28 revision),
// step order, counter, Skip on steps 1–3 and Done on the last, Escape =
// Skip, the station unchanged by Next/Done/Skip/Escape and by clicks on the
// scrim (OFF and ON), the ring around each target and centred on it with
// equal padding on every side (orb, switch, the whole This Device card, the
// nav pill with the Ryve button), callout inside the
// viewport (flip, no clipping at 320×568), focus on the callout each step
// (scrolling neither the page nor the lab host, which would shift Home under
// the measured spotlight) and trapped in it, the nav inert and hidden while it shows, Reduce Motion
// (150ms crossfade, no iris) vs the full-motion iris, APCA of every text
// (lib.mjs thresholds), both skins at 320 and 390; the tour started over a
// Home left with Station settings (or Cloud) open resets it first and lays
// step 3 out as on a fresh Home; every spotlit control is usable: a click
// in the hole works as usual and moves the tour on once (orb turns the
// station on, switch turns it on, This Device's header closes the card and
// its Station settings disclosure opens (the nav step then measures afresh),
// the card staying put and lit when a card appears above it, a nav tab on
// the last step finishes the tour), a click on the scrim still
// does nothing, and a double click advances once; a click on the LIVE
// switch only asks for a hold (no move) and no “Hold to turn off” hint shows
// during the tour or after it, nor above the live orb, whose click focuses
// its card and moves on; a completed hold on the live orb turns the station
// off and moves on once (its release neither turns it back on nor moves on),
// and a hold slid off the orb does nothing; the touchable hole never
// reaches past the drawn one (the orb box's corners and a neighbouring orb
// there are blocked; a touch drag from a corner doesn't scroll Home, though
// the same drag scrolls Home without the tour and from the orb's centre
// with it). Evidence:
// artifacts/conduit-2.6/onboarding/web/ (CONDUIT_EVIDENCE_ROOT/onboarding
// under the web acceptance sweep). `--only=aperture` runs the touch
// aperture alone and `--only=touch-probe` the touch input diagnosis, as
// targeted runs (`ONBOARDING_SCOPE`); the sweep always runs everything.
const evidenceRoot = packageEvidenceRoot("onboarding");
const output = ensureDir(
    process.env.CONDUIT_EVIDENCE_ROOT
        ? join(evidenceRoot, "onboarding")
        : evidenceRoot,
);
const SIZES = [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
];
const SKINS = ["current", "classic-dark"];
const TOUR = {
    orb: [
        "This is your station",
        "Turn it on and your phone becomes a station in Psiphon’s network. People who can’t reach the internet freely connect through it. Nothing runs until you switch it on.",
    ],
    switch: [
        "Turn it on here",
        "Your phone is a station only while this is on. Switch it off any time. While people are connected, it uses data and battery.",
    ],
    "this-device": [
        "Who’s connected",
        "How many people are connecting through your phone right now. Their traffic is encrypted, so Conduit can’t read it, and you don’t see who they are.",
    ],
    nav: [
        "Dashboard and Settings",
        "Dashboard shows what your station has shared over time. Settings has your account, appearance, and more information.",
    ],
};
// The element each step spotlights (the registered view or its button).
const TARGET = {
    orb: "orb-primary",
    switch: "home-station-switch",
    // Step 3 spotlights the whole card (open, Station settings closed).
    "this-device": "home-card-this-device",
    nav: "floating-bottom-nav",
};
const WELCOME = [
    "Welcome to Conduit!",
    "Turn your device into an Internet Freedom beacon!\n\nYou can help people around the world break through restrictive networks and access the global internet securely through the Psiphon Network.",
];
const PRIVACY_BODY =
    "We don’t collect personally identifiable information from Conduit users. All data passing through your station is encrypted and can’t be read by you or by Psiphon. People who connect can’t access your device.\n\nBy using Conduit, you accept our privacy policy.";
const LEARN_MORE = "https://conduit.psiphon.ca/en"; // LEARN_MORE_URL
const NOTIFICATIONS_BODY =
    "Turn on notifications so we can tell you about important updates to your Conduit station.";

/**
 * The pager follows the notification status the app reads: Stay up to date
 * is left out only when it is "GRANTED" (`resolveNotificationsStep`). The web
 * build does not ask the browser: `useNotificationsPermissions` in
 * src/hooks.web.tsx returns a fixed status, so the browser's notification
 * permission (granted or not in the test context) never changes the page
 * count. Read that status from the app source so the expectation follows it.
 */
const WEB_NOTIFICATIONS_STATUS = (() => {
    // The app source the gate archived (CONDUIT_APP_SOURCE_ROOT), else
    // this checkout's.
    const source = readFileSync(
        join(
            process.env.CONDUIT_APP_SOURCE_ROOT ?? PROJECT_ROOT,
            "src",
            "hooks.web.tsx",
        ),
        "utf8",
    );
    const hook = source.slice(source.indexOf("useNotificationsPermissions"));
    const match = /PermissionsStatusSchema\.parse\("(\w+)"\)/.exec(hook);
    assert(match, "web notification status not found in src/hooks.web.tsx");
    return match[1];
})();
const NOTIFICATIONS_PAGE_SHOWN = WEB_NOTIFICATIONS_STATUS !== "GRANTED";
const PAGE_COUNT = NOTIFICATIONS_PAGE_SHOWN ? 3 : 2;
assert(
    NOTIFICATIONS_PAGE_SHOWN,
    `web reports notifications ${WEB_NOTIFICATIONS_STATUS}: Stay up to date is skipped, so this walk (which checks it) needs updating`,
);

const report = {
    pages: [],
    swipes: [],
    tours: [],
    apca: [],
    motion: [],
    art: [],
};
const failures = [];

/**
 * `storage` seeds extra localStorage entries (AsyncStorage on web) once per
 * tab, before the app loads, like the skin.
 */
async function newPage(
    browser,
    {
        width,
        height,
        skin,
        reducedMotion,
        storage = {},
        notificationsGranted = false,
    },
) {
    const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: reducedMotion ? "reduce" : "no-preference",
        serviceWorkers: "block",
        // The browser's own notification permission (the app's web build
        // must not depend on it, see WEB_NOTIFICATIONS_STATUS).
        permissions: notificationsGranted ? ["notifications"] : [],
    });
    await context.addInitScript(
        ({ skin, storage }) => {
            if (!sessionStorage.getItem("verify-onboarding-seeded")) {
                localStorage.setItem("appSkin", skin);
                for (const [key, value] of Object.entries(storage))
                    localStorage.setItem(key, value);
                sessionStorage.setItem("verify-onboarding-seeded", "1");
            }
        },
        { skin, storage },
    );
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    return { context, page, errors };
}

/**
 * The first-launch art (Figma `Art · Welcome` / `Art · Privacy` /
 * `Art · Stay up to date`): present, decorative (inside the panel that is
 * hidden from assistive technology), inside the illustration panel and
 * centred in it, scaled with it, its image layer loaded (the badge inside
 * the art for pages 2–3).
 */
async function checkPageArt(page, kind, label) {
    const geometry = await page.evaluate((kind) => {
        const art = document.querySelector(
            `[data-testid="onboarding-art-${kind}"]`,
        );
        if (!art) return null;
        const panel = art.parentElement;
        const badge = document.querySelector(
            `[data-testid="onboarding-art-${kind}-badge"]`,
        );
        const rect = (element) => {
            const r = element.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        const image = (
            badge ??
            document.querySelector(
                `[data-testid="onboarding-art-${kind}-tunnel"]`,
            )
        )?.querySelector("img");
        return {
            art: rect(art),
            panel: rect(panel),
            badge: badge ? rect(badge) : null,
            badgeLoaded: Boolean(image?.complete && image.naturalWidth > 0),
            hidden: Boolean(art.closest('[aria-hidden="true"]')),
        };
    }, kind);
    assert(geometry, `${label}: ${kind} art missing`);
    const { art, panel, badge } = geometry;
    const inside = (inner, outer) =>
        inner.x >= outer.x - 0.5 &&
        inner.y >= outer.y - 0.5 &&
        inner.x + inner.width <= outer.x + outer.width + 0.5 &&
        inner.y + inner.height <= outer.y + outer.height + 0.5;
    assert(inside(art, panel), `${label}: ${kind} art outside the panel`);
    assert(
        Math.abs(art.x + art.width / 2 - (panel.x + panel.width / 2)) <= 1 &&
            Math.abs(art.y + art.height / 2 - (panel.y + panel.height / 2)) <=
                1,
        `${label}: ${kind} art not centred in the panel`,
    );
    // Welcome fills Figma's 361×268 panel (fitted inside the 1px border);
    // the others are 207.5 tall of its 268.
    const expected =
        kind === "welcome"
            ? 268 * Math.min((panel.width - 2) / 361, (panel.height - 2) / 268)
            : (panel.height * 207.5) / 268;
    assert(
        Math.abs(art.height - expected) <= 1.5,
        `${label}: ${kind} art ${art.height} tall in a ${panel.height} panel (expected ${expected})`,
    );
    if (kind !== "welcome")
        assert(
            badge && inside(badge, art),
            `${label}: ${kind} badge placement`,
        );
    assert(geometry.badgeLoaded, `${label}: ${kind} art image not loaded`);
    assert(geometry.hidden, `${label}: ${kind} art not hidden from AT`);
    return { kind, art, panel };
}

function recordApca(entries, label) {
    for (const entry of entries) {
        report.apca.push({ ...entry, state: label });
        if (entry.lc < entry.required)
            failures.push(
                `${label}: “${entry.text}” Lc ${entry.lc} < ${entry.required} (${entry.color} on ${entry.background})`,
            );
    }
}

async function noHorizontalOverflow(page, label) {
    const overflow = await page.evaluate(
        () =>
            document.scrollingElement.scrollWidth -
            document.scrollingElement.clientWidth,
    );
    assert(overflow <= 1, `${label}: horizontal overflow ${overflow}px`);
}

async function inViewport(page, testID, label) {
    const box = await page.getByTestId(testID).first().boundingBox();
    const viewport = page.viewportSize();
    assert(box, `${label}: ${testID} rendered`);
    assert(
        box.x >= -0.5 &&
            box.y >= -0.5 &&
            box.x + box.width <= viewport.width + 0.5 &&
            box.y + box.height <= viewport.height + 0.5,
        `${label}: ${testID} inside the viewport (${JSON.stringify(box)})`,
    );
    return box;
}

/** The callout's visible state: step id, counter, title, body, buttons. */
async function calloutState(page) {
    return page.evaluate(() => {
        const card = document.querySelector('[data-testid="home-tour-card"]');
        const title = card?.querySelector('[data-testid^="home-tour-step-"]');
        const texts = Array.from(card?.querySelectorAll("[dir=auto]") ?? [])
            .map((node) => node.textContent?.trim())
            .filter(Boolean);
        return {
            step:
                title
                    ?.getAttribute("data-testid")
                    ?.replace("home-tour-step-", "") ?? null,
            counter: texts[0] ?? null,
            title: title?.textContent ?? null,
            body:
                document.querySelector('[data-testid="home-tour-body"]')
                    ?.textContent ?? null,
            skip: Boolean(
                document.querySelector('[data-testid="home-tour-skip"]'),
            ),
            next: Boolean(
                document.querySelector('[data-testid="home-tour-continue"]'),
            ),
            done: Boolean(
                document.querySelector('[data-testid="home-tour-done"]'),
            ),
            focused:
                document.activeElement?.getAttribute("data-testid") ?? null,
        };
    });
}

async function waitForStep(page, step) {
    await page
        .locator(
            `[data-testid="home-tour-card"] [data-testid="home-tour-step-${step}"]`,
        )
        .waitFor({ timeout: 15000 });
    // The callout fades in after the hole settles.
    await page.waitForTimeout(450);
}

/** Spotlight ring around the step's target; callout clear of it. */
async function assertSpotlight(page, step, label) {
    const ring = await page
        .getByTestId("guided-flow-spotlight-ring")
        .boundingBox();
    const target = await page.getByTestId(TARGET[step]).first().boundingBox();
    assert(ring && target, `${label}: ring and target rendered`);
    const tolerance = 2;
    assert(
        ring.x <= target.x + tolerance &&
            ring.y <= target.y + tolerance &&
            ring.x + ring.width >= target.x + target.width - tolerance &&
            ring.y + ring.height >= target.y + target.height - tolerance,
        `${label}: ring ${JSON.stringify(ring)} around ${TARGET[step]} ${JSON.stringify(target)}`,
    );
    assert(
        ring.width <= target.width + 2 * 40 &&
            ring.height <= target.height + 2 * 40,
        `${label}: ring hugs its target`,
    );
    const callout = await inViewport(page, "home-tour-card", label);
    const caret = await page.getByTestId("home-tour-caret").count();
    if (caret) {
        // With a caret the callout sits beside the hole, not over it.
        const overlaps =
            callout.y < ring.y + ring.height - 1 &&
            callout.y + callout.height > ring.y + 1;
        assert(!overlaps, `${label}: callout clear of the spotlight`);
    }
    const scrolls = await page
        .getByTestId("home-tour-card")
        .evaluate((card) => {
            const scroller = card.querySelector("div");
            return scroller
                ? scroller.scrollHeight > scroller.clientHeight + 1
                : false;
        });
    return {
        ring,
        target,
        callout,
        caret: Boolean(caret),
        placement: callout.y > ring.y ? "below" : "above",
        calloutScrolls: scrolls,
    };
}

// The view each step registers, or one concentric with it: the switch's
// button is its pill plus an equal hit inset on every side.
const CENTRED_ON = {
    orb: "orb-primary",
    switch: "home-station-switch",
    "this-device": "home-card-this-device",
    nav: "floating-bottom-nav",
};

/**
 * The drawn spotlight (its ring) is centred on the step's target within
 * 1px, with the same padding on every side (within 1px): no side clipped
 * or shifted, e.g. the nav's bottom padding by the screen's bottom edge.
 */
async function assertSpotlightCentred(page, step, label) {
    const ring = await page
        .getByTestId("guided-flow-spotlight-ring")
        .boundingBox();
    const target = await page
        .getByTestId(CENTRED_ON[step])
        .first()
        .boundingBox();
    const padding = {
        left: target.x - ring.x,
        top: target.y - ring.y,
        right: ring.x + ring.width - (target.x + target.width),
        bottom: ring.y + ring.height - (target.y + target.height),
    };
    const offset = {
        x: ring.x + ring.width / 2 - (target.x + target.width / 2),
        y: ring.y + ring.height / 2 - (target.y + target.height / 2),
    };
    const sides = Object.values(padding);
    assert(
        Math.abs(offset.x) <= 1 &&
            Math.abs(offset.y) <= 1 &&
            Math.max(...sides) - Math.min(...sides) <= 1,
        `${label}: spotlight centred on ${CENTRED_ON[step]} with equal padding (offset ${JSON.stringify(offset)}, padding ${JSON.stringify(padding)})`,
    );
    return { offset, padding };
}

// What a click at the spotlit control's centre must reach: the control
// itself (or, for This Device, its card's header), never the callout or a
// blocker.
const CENTRE_OWNER = {
    orb: "orb-primary",
    switch: "home-station-switch",
    "this-device": "home-card-this-device",
    nav: "floating-bottom-nav",
};

/** The spotlit control's centre takes clicks (every step is usable). */
async function assertCentreUsable(page, step, label) {
    const box = await page.getByTestId(TARGET[step]).first().boundingBox();
    const owner = await page.evaluate(
        ({ x, y, owner }) =>
            document
                .elementFromPoint(x, y)
                ?.closest(`[data-testid="${owner}"]`)
                ?.getAttribute("data-testid") ?? null,
        {
            x: box.x + box.width / 2,
            y: box.y + box.height / 2,
            owner: CENTRE_OWNER[step],
        },
    );
    assert.equal(
        owner,
        CENTRE_OWNER[step],
        `${label}: control's centre usable`,
    );
}

async function switchChecked(page) {
    return page.getByTestId("home-station-switch").getAttribute("aria-checked");
}

async function clickCentre(page, testID) {
    const box = await page.getByTestId(testID).first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function overlayGone(page, label) {
    await page
        .getByTestId("home-tour-overlay")
        .waitFor({ state: "detached", timeout: 5000 });
    assert.equal(
        await page.getByTestId("home-tour-preparing").count(),
        0,
        `${label}: nothing left over Home`,
    );
}

/** The current page (title text, dots label) and what is stored. */
async function pagerState(page) {
    return page.evaluate(() => ({
        title:
            document.querySelector('[data-testid="onboarding-title"]')
                ?.textContent ?? null,
        dots:
            document
                .querySelector('[data-testid="onboarding-dots"]')
                ?.getAttribute("aria-label") ?? null,
        hasOnboarded: localStorage.getItem("hasOnboarded"),
        announced:
            document.querySelector('[aria-live="polite"]')?.textContent ?? null,
    }));
}

/**
 * A horizontal mouse drag of `dx` px across the page content (negative =
 * forward in this left-to-right layout), slow enough not to fling. `hold`
 * leaves the button down (mid-drag measurements); `from` starts it on an
 * element's centre; `settle` is the wait after the release (0: none).
 */
async function dragPager(
    page,
    dx,
    { hold = false, from = null, settle = 700 } = {},
) {
    const viewport = page.viewportSize();
    let x = viewport.width / 2;
    let y = viewport.height * 0.45;
    if (from) {
        const box = await page.getByTestId(from).boundingBox();
        x = box.x + box.width / 2;
        y = box.y + box.height / 2;
    }
    await page.mouse.move(x, y);
    await page.mouse.down();
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
        await page.mouse.move(x + (dx * i) / steps, y);
        await page.waitForTimeout(16);
    }
    // Come to rest before releasing: a release, not a fling.
    await page.waitForTimeout(150);
    await page.mouse.move(x + dx, y);
    if (hold) return;
    await page.mouse.up();
    // Past the page turn.
    if (settle) await page.waitForTimeout(settle);
}

/** Opacity of each dot's light (1 lit, 0 idle). */
async function dotLights(page) {
    return page.evaluate(() =>
        Array.from(
            document.querySelectorAll('[data-testid^="onboarding-dot-"]'),
        ).map((dot) => Number(getComputedStyle(dot).opacity)),
    );
}

/**
 * Tabs through the page and returns every element that took focus, with
 * whether it lies in an inert or hidden page.
 */
async function tabStops(page) {
    await page.evaluate(() => document.activeElement?.blur());
    const stops = [];
    for (let i = 0; i < 8; i++) {
        await page.keyboard.press("Tab");
        stops.push(
            await page.evaluate(() => {
                const element = document.activeElement;
                if (!element || element === document.body) return null;
                return {
                    testID: element.getAttribute("data-testid"),
                    text: element.textContent?.trim().slice(0, 40) ?? "",
                    hidden: Boolean(
                        element.closest('[inert], [aria-hidden="true"]'),
                    ),
                };
            }),
        );
    }
    return stops.filter(Boolean);
}

/**
 * Records, every animation frame until `stopFrames`, the current title's left
 * edge and the pager's opacity.
 */
async function recordFrames(page) {
    await page.evaluate(() => {
        const frames = [];
        window.__pagerFrames = frames;
        window.__pagerRecording = true;
        const tick = () => {
            const title = document.querySelector(
                '[data-testid="onboarding-title"]',
            );
            const pager = document.querySelector(
                '[data-testid="onboarding-welcome"], [data-testid="onboarding-privacy"], [data-testid="onboarding-notifications"]',
            );
            frames.push({
                x: title ? title.getBoundingClientRect().x : null,
                opacity: pager ? Number(getComputedStyle(pager).opacity) : 1,
            });
            if (window.__pagerRecording) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

async function stopFrames(page) {
    return page.evaluate(() => {
        window.__pagerRecording = false;
        return window.__pagerFrames;
    });
}

/** Left edge of the current page's title (where its page sits). */
async function titleX(page) {
    return (await page.getByTestId("onboarding-title").boundingBox()).x;
}

/** The lab's Home with the tour open on its first step (the orb). */
async function openTour(page, { width, height, skin, homeStation = "off" }) {
    await page.goto(
        labUrl({
            scenario: "home-states",
            viewport: "fit",
            chrome: "0",
            skin,
            homeStation,
            homeTour: "1",
        }),
    );
    await page.waitForSelector(READY_SELECTOR, { timeout: 120000 });
    await waitForStep(page, "orb");
    return { width, height };
}

async function stepIs(page, step, label) {
    assert.equal((await calloutState(page)).step, step, label);
}

/**
 * Targeted runs (never the onboarding verification; the web acceptance
 * sweep passes no arguments, so every section runs):
 * - `--only=aperture`: section 6 (the touch aperture) alone, reported as
 *   such (`aperture-report.json`, its own summary line);
 * - `--only=touch-probe`: the touch input diagnosis (`probeTouchInput`),
 *   no pass/fail claim (`touch-probe-report.json`).
 * Anything else is refused.
 */
const ONBOARDING_SCOPE = (() => {
    const args = parseArgs(process.argv);
    for (const [key, value] of Object.entries(args))
        if (key !== "only" || !["aperture", "touch-probe"].includes(value))
            throw new Error(
                "verify-onboarding.mjs: the only options are --only=aperture and --only=touch-probe",
            );
    return args.only ?? "all";
})();

/** Scroll offset of Home's own scroll view (the orb's scrolling ancestor). */
async function homeScrollTop(page) {
    return page.evaluate(() => {
        let element = document.querySelector('[data-testid="orb-primary"]');
        while (element && element !== document.body) {
            const style = getComputedStyle(element);
            if (
                /(auto|scroll)/.test(style.overflowY) &&
                element.scrollHeight > element.clientHeight
            )
                return element.scrollTop;
            element = element.parentElement;
        }
        return null;
    });
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * An upward touch drag from (x, y) by `distance` px as raw touch events
 * (`Input.dispatchTouchEvent`, as `page.touchscreen.tap` sends them):
 * touchStart, 16 touchMoves 16 ms apart, a 100 ms hold (no fling),
 * touchEnd. Chromium hands injected touches to its touch emulator, which
 * runs its own gesture detector, so a drag past the touch slop is meant to
 * become a touch scroll of what is under the finger (touch-action
 * honoured, pointercancel), whatever the platform's own gesture routing.
 * `probeTouchInput` checks that it does.
 */
async function injectedTouchDrag(cdp, x, y, { distance = 160 } = {}) {
    const at = (moved) => [{ x: Math.round(x), y: Math.round(y - moved) }];
    await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: at(0),
    });
    const steps = 16;
    for (let step = 1; step <= steps; step += 1) {
        await pause(16);
        await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: at((distance * step) / steps),
        });
    }
    await pause(100);
    await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
    });
}

/**
 * The same drag as `Input.synthesizeScrollGesture` with touch, the input
 * section 6 used before. In the Linux sandbox (headless Chromium) its
 * touches reach the page (touchstart, pointermoves, touchend) but no
 * touchmove, pointercancel or scroll follows, on Home with and without the
 * tour; consistent with crbug.com/40815748 (Aura makes touch scroll
 * gestures only for touches dispatched through the top-level window).
 * Kept for `probeTouchInput`'s comparison.
 */
function synthesizedTouchDrag(
    cdp,
    x,
    y,
    { distance = 160, speed = 600 } = {},
) {
    return cdp.send("Input.synthesizeScrollGesture", {
        x: Math.round(x),
        y: Math.round(y),
        yDistance: -distance,
        speed,
        gestureSourceType: "touch",
    });
}

/**
 * Touch diagnostics (numbers, event and pointer types and test IDs only).
 * Passive capture listeners, so they change no input handling: per event
 * type how many fired, were cancelable and were prevented by the page; the
 * pointer types seen and the vertical range the pointer moved over; which
 * elements scrolled (test ID, else tag). Read and reset by
 * `readTouchProbe`.
 */
async function installTouchProbe(page) {
    await page.evaluate(() => {
        const probe = { events: [], scrolled: {} };
        window.__touchProbe = probe;
        for (const type of [
            "touchstart",
            "touchmove",
            "touchend",
            "touchcancel",
            "pointerdown",
            "pointermove",
            "pointerup",
            "pointercancel",
            "wheel",
        ])
            window.addEventListener(
                type,
                (event) => {
                    if (probe.events.length < 400) probe.events.push(event);
                },
                { capture: true, passive: true },
            );
        document.addEventListener(
            "scroll",
            (event) => {
                const target =
                    event.target === document
                        ? "document"
                        : (event.target.getAttribute?.("data-testid") ??
                          event.target.tagName?.toLowerCase() ??
                          "other");
                probe.scrolled[target] = (probe.scrolled[target] ?? 0) + 1;
            },
            { capture: true, passive: true },
        );
    });
}

async function readTouchProbe(page) {
    return page.evaluate(() => {
        const probe = window.__touchProbe;
        const events = {};
        const pointerTypes = new Set();
        let top = null;
        let bottom = null;
        for (const event of probe.events) {
            const entry = (events[event.type] ??= {
                fired: 0,
                cancelable: 0,
                prevented: 0,
            });
            entry.fired += 1;
            if (event.cancelable) entry.cancelable += 1;
            if (event.defaultPrevented) entry.prevented += 1;
            if (event.pointerType) {
                pointerTypes.add(event.pointerType);
                top = Math.min(top ?? event.clientY, event.clientY);
                bottom = Math.max(bottom ?? event.clientY, event.clientY);
            }
        }
        const scrolled = probe.scrolled;
        probe.events = [];
        probe.scrolled = {};
        return {
            events,
            pointerTypes: [...pointerTypes].sort(),
            pointerY: top === null ? null : [top, bottom],
            scrolled,
        };
    });
}

/**
 * What a touch at (x, y) lands on: the element under it and its ancestors
 * up to Home's scroll view, those with a test ID, a touch-action or
 * pointer-events other than auto, or the scroller (its offsets); plus the
 * page's touch input model.
 */
async function touchHitChain(page, x, y) {
    return page.evaluate(
        ({ x, y }) => {
            const chain = [];
            let element = document.elementFromPoint(x, y);
            for (let depth = 0; element && depth < 80; depth += 1) {
                const style = getComputedStyle(element);
                const scroller =
                    /(auto|scroll)/.test(style.overflowY) &&
                    element.scrollHeight > element.clientHeight;
                const id = element.getAttribute("data-testid");
                if (
                    id ||
                    scroller ||
                    style.touchAction !== "auto" ||
                    style.pointerEvents !== "auto"
                )
                    chain.push({
                        id: id ?? element.tagName.toLowerCase(),
                        touchAction: style.touchAction,
                        pointerEvents: style.pointerEvents,
                        ...(scroller
                            ? {
                                  scrollTop: element.scrollTop,
                                  scrollHeight: element.scrollHeight,
                                  clientHeight: element.clientHeight,
                                  overscroll: style.overscrollBehaviorY,
                              }
                            : {}),
                    });
                if (scroller || chain.length >= 24) break;
                element = element.parentElement;
            }
            return {
                chain,
                maxTouchPoints: navigator.maxTouchPoints,
                coarsePointer: matchMedia("(pointer: coarse)").matches,
                touchEvents: "ontouchstart" in window,
            };
        },
        { x, y },
    );
}

/** The aperture's 320×568 touch context (current skin, Reduce Motion). */
async function newTouchContext(browser, { isMobile = false } = {}) {
    const context = await browser.newContext({
        viewport: { width: 320, height: 568 },
        reducedMotion: "reduce",
        hasTouch: true,
        isMobile,
        serviceWorkers: "block",
    });
    await context.addInitScript(() =>
        localStorage.setItem("appSkin", "current"),
    );
    return context;
}

/**
 * One touch drag from the orb's centre at 320×568 on the lab's Home,
 * without the tour (`tour: false`) or with it (`tour: true`), in a mobile
 * context if `isMobile`, with `drag` (default `injectedTouchDrag`). Used
 * as the aperture's input calibration (no tour: the drag must scroll Home)
 * and as diagnostic controls. Coded result only.
 */
async function apertureControlDrag(
    browser,
    { tour, isMobile = false, drag = injectedTouchDrag },
) {
    const context = await newTouchContext(browser, { isMobile });
    try {
        const page = await context.newPage();
        if (tour)
            await openTour(page, { width: 320, height: 568, skin: "current" });
        else {
            await page.goto(
                labUrl({
                    scenario: "home-states",
                    viewport: "fit",
                    chrome: "0",
                    skin: "current",
                    homeStation: "off",
                }),
            );
            await page.waitForSelector(READY_SELECTOR, { timeout: 120000 });
        }
        const orb = await page.getByTestId("orb-primary").first().boundingBox();
        const x = orb.x + orb.width / 2;
        const y = orb.y + orb.height / 2;
        const hit = await touchHitChain(page, x, y);
        await installTouchProbe(page);
        const start = await homeScrollTop(page);
        const cdp = await context.newCDPSession(page);
        await drag(cdp, x, y);
        await page.waitForTimeout(500);
        const moved = await homeScrollTop(page);
        return {
            tour,
            isMobile,
            scroll: [start, moved],
            hit,
            input: await readTouchProbe(page),
        };
    } catch (error) {
        return { tour, isMobile, error: classifyEvidenceError(error) };
    } finally {
        await context.close();
    }
}

/**
 * --- 6. The touchable hole never reaches past the visible one: on the
 *        orb's circle, the box's corners (where a neighbouring orb can
 *        sit) are blocked (`blocked`: how many such points hit-test to
 *        the tour: the box's four corners and two points just outside the
 *        circle on its diagonal, plus a 4 px grid over the neighbouring
 *        orbs inside the box but outside the circle), and a touch drag
 *        from a corner doesn't scroll Home, while one from the orb's
 *        centre does (a drag is not a tap: the tour stays put and the
 *        station off). The same drag must first scroll Home without the
 *        tour (input calibration), so "doesn't scroll" means blocked, not
 *        an input that scrolls nothing. Each drag's touch diagnostics go
 *        into the report; when the centre drag does not scroll Home, the
 *        failure also carries a mobile-context control.
 */
async function verifyTouchAperture(browser) {
    report.aperture = [];
    const width = 320;
    const height = 568;
    const tag = `aperture-${width}`;
    const calibration = await apertureControlDrag(browser, { tour: false });
    assert(
        !calibration.error && calibration.scroll[1] > calibration.scroll[0],
        `${tag}: input calibration: the touch drag scrolls Home without the tour; ${JSON.stringify(calibration)}`,
    );
    const context = await newTouchContext(browser);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openTour(page, { width, height, skin: "current" });
    const ring = await page
        .getByTestId("guided-flow-spotlight-ring")
        .boundingBox();
    const cx = ring.x + ring.width / 2;
    const cy = ring.y + ring.height / 2;
    const radius = ring.width / 2;
    const ownerAt = (x, y) =>
        page.evaluate(
            ({ x, y }) => {
                const element = document.elementFromPoint(x, y);
                // A blocker, or the callout over it: either way Home
                // doesn't get the touch.
                if (element?.closest('[data-testid="home-tour-overlay"]'))
                    return "tour";
                return (
                    element
                        ?.closest("[data-testid]")
                        ?.getAttribute("data-testid") ?? null
                );
            },
            { x, y },
        );
    const diagonal = (radius + 3) / Math.SQRT2;
    const corners = [
        [ring.x + 3, ring.y + 3],
        [ring.x + ring.width - 3, ring.y + 3],
        [ring.x + 3, ring.y + ring.height - 3],
        [ring.x + ring.width - 3, ring.y + ring.height - 3],
        [cx + diagonal, cy - diagonal],
        [cx - diagonal, cy + diagonal],
    ];
    // A neighbouring orb inside the box but outside the circle.
    for (const neighbour of ["home-orb-pool", "home-orb-left"]) {
        if ((await page.getByTestId(neighbour).count()) === 0) continue;
        const box = await page.getByTestId(neighbour).first().boundingBox();
        if (!box) continue;
        for (let x = box.x + 2; x < box.x + box.width - 2; x += 4)
            for (let y = box.y + 2; y < box.y + box.height - 2; y += 4)
                if (
                    x > ring.x &&
                    x < ring.x + ring.width &&
                    y > ring.y &&
                    y < ring.y + ring.height &&
                    Math.hypot(x - cx, y - cy) > radius + 2
                )
                    corners.push([x, y]);
    }
    for (const [x, y] of corners)
        assert.equal(
            await ownerAt(x, y),
            "tour",
            `${tag}: (${Math.round(x)}, ${Math.round(y)}) outside the circle is blocked`,
        );
    assert.equal(
        await ownerAt(cx, cy),
        "orb-primary",
        `${tag}: the orb's centre is usable`,
    );
    const cdp = await context.newCDPSession(page);
    const diagnostics = {
        calibration,
        ring: {
            x: Math.round(ring.x),
            y: Math.round(ring.y),
            size: Math.round(ring.width),
        },
        centreHit: await touchHitChain(page, cx, cy),
    };
    await installTouchProbe(page);
    const start = await homeScrollTop(page);
    assert.notEqual(start, null, `${tag}: Home scrolls at this size`);
    assert.equal(
        await ownerAt(ring.x + 3, ring.y + 3),
        "tour",
        `${tag}: the drag's corner is blocked`,
    );
    await injectedTouchDrag(cdp, ring.x + 3, ring.y + 3);
    await page.waitForTimeout(500);
    diagnostics.cornerInput = await readTouchProbe(page);
    assert.equal(
        await homeScrollTop(page),
        start,
        `${tag}: a drag from the corner doesn't scroll Home`,
    );
    await injectedTouchDrag(cdp, cx, cy);
    await page.waitForTimeout(500);
    const moved = await homeScrollTop(page);
    diagnostics.centreInput = await readTouchProbe(page);
    report.aperture.push({
        tag,
        blocked: corners.length,
        scroll: [start, moved],
        diagnostics,
    });
    if (!(moved > start)) {
        // Diagnosis only: a later look and a mobile-context control.
        await page.waitForTimeout(1000);
        diagnostics.centreScrollLate = await homeScrollTop(page);
        diagnostics.mobileControl = await apertureControlDrag(browser, {
            tour: true,
            isMobile: true,
        });
    }
    assert(
        moved > start,
        `${tag}: a drag from the orb's centre scrolls Home (${start} → ${moved}); diagnostics ${JSON.stringify(diagnostics)}`,
    );
    await stepIs(page, "orb", `${tag}: a drag is not a tap`);
    assert.equal(await switchChecked(page), "false", `${tag}: still OFF`);
    assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
    await context.close();
}

/** A plain scroll view (no app) for `probeTouchInput`: 504 of 1400 px shown. */
const TOUCH_PROBE_FIXTURE = `<!doctype html><html><body style="margin:0;overflow:hidden">
<div data-testid="probe-scroller" style="height:504px;overflow-y:auto">
<div style="height:1400px;background:linear-gradient(#ddd,#555)">
<div data-testid="probe-manipulation" style="margin:80px 60px 0;width:200px;height:200px;border-radius:50%;background:#8ac;touch-action:manipulation"></div>
</div></div></body></html>`;

/**
 * Touch input diagnosis (`--only=touch-probe`; no pass/fail claim): each
 * input (`synthesized` 600 px/s, `synthesized-slow` 200 px/s over 300 px,
 * `injected`) drags upward on the same targets, and the scroll offset
 * before and after plus the touch diagnostics are recorded:
 * - a plain scroll view without the app (`TOUCH_PROBE_FIXTURE`), from a
 *   plain point and from a `touch-action: manipulation` circle (as the
 *   orb is);
 * - the lab's Home without the tour (orb centre) and with it (orb centre,
 *   and the orb box's top-left corner, which the tour blocks).
 * An input that is refused (e.g. by the network guard's CDP allowlist) is
 * recorded with its coded error.
 */
async function probeTouchInput(browser) {
    const inputs = {
        synthesized: (cdp, x, y) => synthesizedTouchDrag(cdp, x, y),
        "synthesized-slow": (cdp, x, y) =>
            synthesizedTouchDrag(cdp, x, y, { distance: 300, speed: 200 }),
        injected: (cdp, x, y) => injectedTouchDrag(cdp, x, y),
    };
    const results = [];
    const record = (entry) => {
        results.push(entry);
        console.log(
            `TOUCH-PROBE ${entry.input} ${entry.target}: ${entry.error ?? `scroll ${entry.scroll?.join(" → ")}, pointercancel ${entry.touch?.events.pointercancel?.fired ?? 0}, touchmove ${entry.touch?.events.touchmove?.fired ?? 0}, pointermove ${entry.touch?.events.pointermove?.fired ?? 0}, pointer ${entry.touch?.pointerTypes.join("/") || "none"} y ${entry.touch?.pointerY?.map(Math.round).join("–") ?? "none"}`}`,
        );
    };
    const fixtureScroll = (page) =>
        page.evaluate(
            () =>
                document.querySelector('[data-testid="probe-scroller"]')
                    .scrollTop,
        );
    for (const [input, drag] of Object.entries(inputs)) {
        for (const [target, x, y] of [
            ["fixture-plain", 160, 420],
            ["fixture-manipulation", 160, 180],
        ]) {
            const context = await newTouchContext(browser);
            try {
                const page = await context.newPage();
                await page.setContent(TOUCH_PROBE_FIXTURE);
                await installTouchProbe(page);
                const start = await fixtureScroll(page);
                const cdp = await context.newCDPSession(page);
                await drag(cdp, x, y);
                await page.waitForTimeout(500);
                const moved = await fixtureScroll(page);
                record({
                    input,
                    target,
                    scroll: [start, moved],
                    touch: await readTouchProbe(page),
                });
            } catch (error) {
                record({ input, target, error: classifyEvidenceError(error) });
            } finally {
                await context.close();
            }
        }
        for (const tour of [false, true]) {
            const control = await apertureControlDrag(browser, { tour, drag });
            record({
                input,
                target: tour ? "home-tour-orb-centre" : "home-orb-centre",
                scroll: control.scroll,
                error: control.error,
                touch: control.input,
            });
        }
        const context = await newTouchContext(browser);
        try {
            const page = await context.newPage();
            await openTour(page, { width: 320, height: 568, skin: "current" });
            const ring = await page
                .getByTestId("guided-flow-spotlight-ring")
                .boundingBox();
            await installTouchProbe(page);
            const start = await homeScrollTop(page);
            const cdp = await context.newCDPSession(page);
            await drag(cdp, ring.x + 3, ring.y + 3);
            await page.waitForTimeout(500);
            const moved = await homeScrollTop(page);
            record({
                input,
                target: "home-tour-corner",
                scroll: [start, moved],
                touch: await readTouchProbe(page),
            });
        } catch (error) {
            record({
                input,
                target: "home-tour-corner",
                error: classifyEvidenceError(error),
            });
        } finally {
            await context.close();
        }
    }
    return results;
}

if (ONBOARDING_SCOPE === "touch-probe") {
    // Diagnosis (see ONBOARDING_SCOPE): no assertion, its own report.
    const probeBrowser = await launchGuardedChromium();
    let results = [];
    try {
        results = await probeTouchInput(probeBrowser);
    } catch (error) {
        failures.push(classifyEvidenceError(error));
    } finally {
        await probeBrowser.close();
    }
    writeEvidenceJson(join(output, "touch-probe-report.json"), {
        scope: "touch input diagnosis (--only=touch-probe), not a verification",
        results,
        failures,
    });
    console.log(
        `Touch input diagnosis ONLY (--only=touch-probe: no pass/fail claim): ${results.length} drags recorded; evidence ${output}`,
    );
    process.exit(failures.length ? 1 : 0);
}

if (ONBOARDING_SCOPE === "aperture") {
    // Targeted run (see ONBOARDING_SCOPE): section 6 only, its own report
    // and summary, then exit; the full run below never starts.
    const apertureBrowser = await launchGuardedChromium();
    try {
        await verifyTouchAperture(apertureBrowser);
    } catch (error) {
        failures.push(error.message);
    } finally {
        await apertureBrowser.close();
    }
    writeEvidenceJson(join(output, "aperture-report.json"), {
        scope: "aperture only (--only=aperture), not the onboarding verification",
        aperture: report.aperture ?? [],
        failures,
    });
    if (failures.length) {
        console.error(failures.join("\n"));
        process.exit(1);
    }
    console.log(
        `Onboarding touch aperture ONLY (--only=aperture: a targeted run, NOT the onboarding verification): at 320×568 a touch drag scrolls Home without the tour; with it the orb box's corners and neighbouring orbs are blocked, no corner drag scrolls Home, a centre drag does and is not a tap; evidence ${output}`,
    );
    process.exit(0);
}

const browser = await launchGuardedChromium();
try {
    // --- 1. First-launch pages (route /onboarding; web never routes here):
    // Welcome, Your privacy, Stay up to date. Reduce Motion everywhere, plus
    // one full-motion pass.
    const pageCases = [];
    for (const { width, height } of SIZES)
        for (const skin of SKINS)
            pageCases.push({ width, height, skin, motion: false });
    pageCases.push({ width: 390, height: 844, skin: "current", motion: true });
    // The browser granting notifications changes nothing on web.
    pageCases.push({
        width: 320,
        height: 568,
        skin: "current",
        motion: false,
        notificationsGranted: true,
    });
    for (const {
        width,
        height,
        skin,
        motion,
        notificationsGranted = false,
    } of pageCases) {
        {
            const tag = `${width}-${skin}${motion ? "-motion" : ""}${notificationsGranted ? "-browser-granted" : ""}`;
            const { context, page, errors } = await newPage(browser, {
                width,
                height,
                skin,
                reducedMotion: !motion,
                notificationsGranted,
            });
            if (notificationsGranted)
                // Headless Chromium keeps Notification.permission "denied";
                // the Permissions API reports the grant.
                assert.equal(
                    await page.evaluate(
                        async () =>
                            (
                                await navigator.permissions.query({
                                    name: "notifications",
                                })
                            ).state,
                    ),
                    "granted",
                    `${tag}: browser permission set up`,
                );
            await page.goto(new URL("/onboarding", BASE_URL).toString());
            const animated = [];
            {
                const step = "welcome";
                const [title, body] = WELCOME;
                const next = "onboarding-welcome-next";
                await page.getByTestId(next).waitFor({ timeout: 120000 });
                // Let the page fade in.
                await page.waitForTimeout(motion ? 1200 : 600);
                assert.equal(
                    await page.getByTestId("onboarding-title").innerText(),
                    title,
                    `${tag}: ${step} title`,
                );
                assert.equal(
                    await page.getByTestId("onboarding-body").innerText(),
                    body,
                    `${tag}: ${step} body`,
                );
                assert.equal(await page.getByTestId(next).innerText(), "Next");
                assert.equal(
                    await page
                        .getByTestId("onboarding-dots")
                        .getAttribute("aria-label"),
                    `Page 1 of ${PAGE_COUNT}`,
                    `${tag}: ${step} pager`,
                );
                assert.equal(
                    await page.getByTestId("floating-bottom-nav").count(),
                    0,
                    `${tag}: no bottom nav on ${step}`,
                );
                assert.equal(
                    await page
                        .locator('[data-testid^="onboarding-scene"]')
                        .count(),
                    0,
                    `${tag}: no 2.5 scene`,
                );
                await inViewport(page, next, `${tag} ${step}`);
                await noHorizontalOverflow(page, `${tag} ${step}`);
                const art = await checkPageArt(
                    page,
                    "welcome",
                    `${step}-${tag}`,
                );
                report.art.push({ tag, ...art });
                // Figma defines no motion for the art: still in both modes.
                const clip = art.panel;
                const first = await page.screenshot({ clip });
                await page.waitForTimeout(700);
                const second = await page.screenshot({ clip });
                const moved = !first.equals(second);
                assert.equal(moved, false, `${tag}: ${step} art is static`);
                const apca = await measureTextApca(
                    page,
                    `[data-testid="onboarding-${step}"]`,
                );
                recordApca(apca, `${step}-${tag}`);
                animated.push({ step, moved, ...summarizeApca(apca) });
                await page.screenshot({
                    path: join(output, `${step}-${tag}.png`),
                });
                await page.getByTestId(next).click();
            }
            await page
                .getByTestId("onboarding-privacy-accept")
                .waitFor({ timeout: 120000 });
            await page.waitForTimeout(400);
            assert.equal(
                await page
                    .getByTestId("onboarding-dots")
                    .getAttribute("aria-label"),
                `Page 2 of ${PAGE_COUNT}`,
                `${tag}: privacy pager`,
            );
            assert.equal(
                await page.evaluate(() => localStorage.getItem("hasOnboarded")),
                null,
                `${tag}: nothing stored before Your privacy`,
            );
            assert.equal(
                await page.getByTestId("floating-bottom-nav").count(),
                0,
                `${tag}: no bottom nav on Your privacy`,
            );
            assert.equal(
                await page.getByTestId("onboarding-title").innerText(),
                "Your privacy",
            );
            assert.equal(
                await page.getByTestId("onboarding-body").innerText(),
                PRIVACY_BODY,
            );
            assert.equal(
                await page.getByTestId("onboarding-privacy-accept").innerText(),
                "Accept and continue",
            );
            assert.equal(
                await page.getByTestId("onboarding-privacy-policy").innerText(),
                "Privacy Policy",
            );
            await inViewport(page, "onboarding-privacy-accept", tag);
            await inViewport(page, "onboarding-privacy-policy", tag);
            await noHorizontalOverflow(page, tag);
            report.art.push({
                tag,
                ...(await checkPageArt(page, "privacy", `privacy-${tag}`)),
            });
            const privacyApca = await measureTextApca(
                page,
                '[data-testid="onboarding-privacy"]',
            );
            recordApca(privacyApca, `privacy-${tag}`);
            await page.screenshot({ path: join(output, `privacy-${tag}.png`) });

            await page.getByTestId("onboarding-privacy-accept").click();
            await page
                .getByTestId("onboarding-notifications-not-now")
                .waitFor({ timeout: 10000 });
            await page.waitForTimeout(400);
            assert.equal(
                await page.getByTestId("onboarding-title").innerText(),
                "Stay up to date",
            );
            assert.equal(
                await page.getByTestId("onboarding-body").innerText(),
                NOTIFICATIONS_BODY,
            );
            assert.equal(
                await page
                    .getByTestId("onboarding-notifications-enable")
                    .innerText(),
                "Turn on notifications",
            );
            assert.equal(
                await page
                    .getByTestId("onboarding-notifications-not-now")
                    .innerText(),
                "Not now",
            );
            assert.equal(
                await page.getByTestId("floating-bottom-nav").count(),
                0,
                `${tag}: no bottom nav on Stay up to date`,
            );
            assert.equal(
                await page
                    .getByTestId("onboarding-dots")
                    .getAttribute("aria-label"),
                `Page 3 of ${PAGE_COUNT}`,
                `${tag}: notifications pager`,
            );
            await inViewport(page, "onboarding-notifications-enable", tag);
            await inViewport(page, "onboarding-notifications-not-now", tag);
            await noHorizontalOverflow(page, `${tag} notifications`);
            report.art.push({
                tag,
                ...(await checkPageArt(
                    page,
                    "notifications",
                    `notifications-${tag}`,
                )),
            });
            const stored = await page.evaluate(() => ({
                hasOnboarded: localStorage.getItem("hasOnboarded"),
                record: localStorage.getItem("conduit/onboarding:v1"),
            }));
            assert.equal(stored.hasOnboarded, "true", `${tag}: accepted`);
            assert(stored.record, `${tag}: versioned record written`);
            const notificationsApca = await measureTextApca(
                page,
                '[data-testid="onboarding-notifications"]',
            );
            recordApca(notificationsApca, `notifications-${tag}`);
            await page.screenshot({
                path: join(output, `notifications-${tag}.png`),
            });

            // Not now → Home; web starts no tour by itself.
            await page.getByTestId("onboarding-notifications-not-now").click();
            await page.getByTestId("home-screen").waitFor({ timeout: 30000 });
            await page.waitForTimeout(2500);
            assert.equal(
                await page.getByTestId("home-tour-overlay").count(),
                0,
                `${tag}: no automatic tour on web`,
            );
            assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
            report.pages.push({
                tag,
                animated,
                privacy: summarizeApca(privacyApca),
                notifications: summarizeApca(notificationsApca),
            });
            await context.close();
        }
    }

    // --- 1b. Swipes: gates, dots, announcement, focus, Reduce Motion.
    const swipeCases = [];
    for (const skin of SKINS)
        for (const motion of [false, true])
            swipeCases.push({ width: 390, height: 844, skin, motion });
    swipeCases.push({
        width: 320,
        height: 568,
        skin: "current",
        motion: false,
    });
    for (const { width, height, skin, motion } of swipeCases) {
        const tag = `swipe-${width}-${skin}${motion ? "-motion" : ""}`;
        const { context, page, errors } = await newPage(browser, {
            width,
            height,
            skin,
            reducedMotion: !motion,
        });
        await page.goto(new URL("/onboarding", BASE_URL).toString());
        await page
            .getByTestId("onboarding-welcome-next")
            .waitFor({ timeout: 120000 });
        await page.waitForTimeout(800);
        const steps = [];
        const expectPage = async (title, position, label) => {
            const state = await pagerState(page);
            assert.equal(state.title, title, `${tag}: ${label}: title`);
            assert.equal(
                state.dots,
                `Page ${position} of ${PAGE_COUNT}`,
                `${tag}: ${label}: dots`,
            );
            steps.push({ label, ...state });
            return state;
        };
        const restX = await titleX(page);
        await expectPage(WELCOME[0], 1, "start");
        // Nothing announced before a page change.
        assert.equal((await pagerState(page)).announced, "");

        // Only Welcome's buttons take keyboard focus.
        const welcomeStops = await tabStops(page);
        assert(
            welcomeStops.every((stop) => !stop.hidden),
            `${tag}: focus never lands on a hidden page (${JSON.stringify(welcomeStops)})`,
        );
        assert(
            welcomeStops.some(
                (stop) => stop.testID === "onboarding-welcome-next",
            ),
            `${tag}: Next is in the tab order`,
        );
        assert(
            !welcomeStops.some((stop) =>
                /Accept|Privacy Policy|notifications|Not now/.test(stop.text),
            ),
            `${tag}: the other pages' buttons are out of the tab order (${JSON.stringify(welcomeStops)})`,
        );

        // Back on Welcome: rubber band, stays.
        await dragPager(page, width * 0.6);
        await expectPage(WELCOME[0], 1, "back on Welcome");

        // Mid-drag: the page follows, the dots share the light.
        await dragPager(page, -width * 0.6, { hold: true });
        await page.waitForTimeout(100);
        const lights = await dotLights(page);
        assert(
            lights[0] > 0.2 &&
                lights[0] < 0.6 &&
                lights[1] > 0.4 &&
                lights[1] < 0.8,
            `${tag}: dots follow the drag (${lights})`,
        );
        await page.screenshot({ path: join(output, `${tag}-mid-drag.png`) });
        await page.mouse.up();
        await page.waitForTimeout(700);
        const afterSwipe = await expectPage(
            "Your privacy",
            2,
            "forward from Welcome",
        );
        assert.equal(afterSwipe.announced, `Page 2 of ${PAGE_COUNT}`);
        assert.deepEqual(
            (await dotLights(page)).map((level) => Math.round(level)),
            [0, 1, 0].slice(0, PAGE_COUNT),
            `${tag}: dots settle on page 2`,
        );
        assert(
            Math.abs((await titleX(page)) - restX) <= 1,
            `${tag}: Your privacy settles in place`,
        );

        // Your privacy, not accepted: no forward swipe, a rubber band.
        await dragPager(page, -width * 0.8, { hold: true });
        await page.waitForTimeout(100);
        const pulled = restX - (await titleX(page));
        assert(
            pulled > 4 && pulled <= width * 0.3 + 1,
            `${tag}: rubber band at Your privacy (${pulled}px)`,
        );
        await page.screenshot({
            path: join(output, `${tag}-privacy-rubber-band.png`),
        });
        await page.mouse.up();
        await page.waitForTimeout(700);
        let state = await expectPage("Your privacy", 2, "gated forward");
        assert.equal(state.hasOnboarded, null, `${tag}: nothing stored`);
        // A drag that starts and ends on Accept and continue is not a click.
        await dragPager(page, -60, { from: "onboarding-privacy-accept" });
        state = await expectPage("Your privacy", 2, "drag on Accept");
        assert.equal(
            state.hasOnboarded,
            null,
            `${tag}: a drag on Accept and continue accepts nothing`,
        );
        // Nor one that comes back to where it started (the release is over
        // the button again; the press-in may arrive after the drag began).
        {
            const box = await page
                .getByTestId("onboarding-privacy-accept")
                .boundingBox();
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            for (let i = 1; i <= 8; i++) await page.mouse.move(x - 8 * i, y);
            for (let i = 7; i >= 0; i--) {
                await page.mouse.move(x - 8 * i, y);
                await page.waitForTimeout(16);
            }
            await page.waitForTimeout(150);
            await page.mouse.up();
            await page.waitForTimeout(1200);
            assert.equal(
                (await pagerState(page)).hasOnboarded,
                null,
                `${tag}: a drag there and back on Accept and continue accepts nothing`,
            );
            // Wherever it settled, back on Your privacy.
            if ((await pagerState(page)).title !== "Your privacy") {
                await page.getByTestId("onboarding-welcome-next").click();
                await page.waitForTimeout(700);
            }
            await expectPage("Your privacy", 2, "drag there and back");
        }
        const privacyStops = await tabStops(page);
        assert(
            privacyStops.every((stop) => !stop.hidden) &&
                !privacyStops.some(
                    (stop) => stop.testID === "onboarding-welcome-next",
                ),
            `${tag}: only Your privacy is reachable (${JSON.stringify(privacyStops)})`,
        );

        // Back to Welcome, then Next: the button turns the page the same way.
        await dragPager(page, width * 0.6);
        state = await expectPage(WELCOME[0], 1, "back from Your privacy");
        assert.equal(state.announced, `Page 1 of ${PAGE_COUNT}`);
        // Frame by frame (robust to a slow machine): the current title's
        // offset from its resting place, and the pager's opacity.
        const offsets = (frames, ignore = []) =>
            frames.filter(
                (frame) =>
                    frame.x !== null &&
                    !ignore.some((x) => Math.abs(frame.x - x) <= 2),
            );
        const sliding = (frames, ignore) =>
            offsets(frames, ignore).filter(
                (frame) =>
                    Math.abs(frame.x - restX) > 4 &&
                    Math.abs(Math.abs(frame.x - restX) - width) > 4,
            );
        await recordFrames(page);
        await page.getByTestId("onboarding-welcome-next").click();
        await page.waitForTimeout(700);
        const turn = await stopFrames(page);
        const turnOpacity = Math.min(...turn.map((frame) => frame.opacity));
        if (motion)
            assert(
                sliding(turn).length > 0,
                `${tag}: Next slides the page (${JSON.stringify(turn.slice(0, 12))})`,
            );
        else
            assert(
                sliding(turn).length === 0 && turnOpacity < 0.95,
                `${tag}: Next crossfades in place with Reduce Motion (opacity ≥ ${turnOpacity}, ${JSON.stringify(turn.slice(0, 12))})`,
            );
        await expectPage("Your privacy", 2, "Next");

        // Swipes snap with Reduce Motion, slide otherwise.
        await dragPager(page, width * 0.6, { hold: true });
        await page.waitForTimeout(100);
        const heldX = await titleX(page);
        await recordFrames(page);
        await page.mouse.up();
        await page.waitForTimeout(700);
        const release = await stopFrames(page);
        if (motion)
            assert(
                sliding(release, [heldX]).length > 0,
                `${tag}: a swipe slides to its page (${JSON.stringify(release.slice(0, 12))})`,
            );
        else
            assert(
                sliding(release, [heldX]).length === 0,
                `${tag}: a swipe snaps with Reduce Motion (${JSON.stringify(release.slice(0, 12))})`,
            );
        const frames = {
            turn: turn.slice(0, 20),
            release: release.slice(0, 20),
        };
        await expectPage(WELCOME[0], 1, "back (release)");
        await page.getByTestId("onboarding-welcome-next").click();
        await page.waitForTimeout(700);

        // Another drag on Accept and continue (its release accepts nothing:
        // checked above), then at once a separate click on it, which must
        // go through: no cooldown after a swipe.
        const accept = await page
            .getByTestId("onboarding-privacy-accept")
            .boundingBox();
        await dragPager(page, -60, {
            from: "onboarding-privacy-accept",
            settle: 0,
        });
        // Accepted: Stay up to date, which never swipes forward.
        await page.mouse.click(
            accept.x + accept.width / 2,
            accept.y + accept.height / 2,
        );
        await page
            .getByTestId("onboarding-notifications-not-now")
            .waitFor({ timeout: 10000 });
        await page.waitForTimeout(700);
        state = await expectPage("Stay up to date", 3, "Accept and continue");
        assert.equal(state.hasOnboarded, "true");
        await dragPager(page, -width * 0.8);
        await expectPage("Stay up to date", 3, "forward on Stay up to date");
        assert.equal(
            await page.getByTestId("home-screen").count(),
            0,
            `${tag}: a swipe never leaves Stay up to date`,
        );
        // Back is always allowed, and forward past Your privacy once
        // accepted.
        await dragPager(page, width * 0.6);
        await expectPage("Your privacy", 2, "back from Stay up to date");
        await dragPager(page, -width * 0.6);
        await expectPage("Stay up to date", 3, "forward once accepted");
        await page.screenshot({ path: join(output, `${tag}-end.png`) });
        await noHorizontalOverflow(page, tag);
        assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
        report.swipes.push({ tag, steps, frames });
        await context.close();
    }

    // --- 2. Web More Info opens Learn more (the onboarding replay and the
    //        Home tour are native only).
    for (const skin of SKINS) {
        const tag = `more-info-390-${skin}`;
        const { context, page, errors } = await newPage(browser, {
            width: 390,
            height: 844,
            skin,
            reducedMotion: true,
        });
        await page.goto(new URL("/settings", BASE_URL).toString());
        const row = page.getByTestId("settings-more-info");
        await row.waitFor({ timeout: 120000 });
        assert.equal(await row.getAttribute("role"), "link", `${tag}: link`);
        // expo-linking opens Learn more in this tab (as before 2.6); serve
        // a stub instead of the live site.
        await page.route(`${LEARN_MORE}**`, (route) =>
            route.fulfill({
                status: 200,
                contentType: "text/html",
                body: "<p>Learn more (stub)</p>",
            }),
        );
        await row.click();
        await page.waitForURL(`${LEARN_MORE}**`, { timeout: 10000 });
        const opened = page.url();
        // Back in the app, Home shows no tour (none was queued).
        await page.goto(new URL("/", BASE_URL).toString());
        await page.getByTestId("home-screen").waitFor({ timeout: 60000 });
        await page.waitForTimeout(2500);
        assert.equal(
            await page.getByTestId("home-tour-overlay").count(),
            0,
            `${tag}: no tour on Home`,
        );
        assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
        report.moreInfo = [...(report.moreInfo ?? []), { tag, opened }];
        await context.close();
    }

    // --- 2b. An install onboarded by an earlier version, on web. Native
    // gives it the Home tour once (storage migration 3 → 4, unit-tested and
    // covered by maestro/flows/onboarding/upgrade-tour.yaml); web never had
    // onboarding or an automatic tour, so web stays as it was: Home, no
    // first-launch pages, no tour, nothing counted — before the record
    // exists (as an earlier version leaves storage) and with it.
    const EARLIER_INSTALL = { hasOnboarded: "true", storageVersion: "3" };
    const MIGRATED_RECORD = JSON.stringify({
        earlierInstallMigratedAt: "2026-11-02T10:00:00.000Z",
        tourAutoStarts: 0,
    });
    const earlierCases = [];
    for (const skin of SKINS)
        earlierCases.push({ skin, record: null, width: 390, height: 844 });
    earlierCases.push({
        skin: "current",
        record: MIGRATED_RECORD,
        width: 320,
        height: 568,
    });
    for (const { skin, record, width, height } of earlierCases) {
        const tag = `earlier-install-${width}-${skin}${record ? "-migrated" : ""}`;
        const { context, page, errors } = await newPage(browser, {
            width,
            height,
            skin,
            reducedMotion: true,
            storage: record
                ? { ...EARLIER_INSTALL, "conduit/onboarding:v1": record }
                : EARLIER_INSTALL,
        });
        await page.goto(new URL("/", BASE_URL).toString());
        await page.getByTestId("home-screen").waitFor({ timeout: 120000 });
        await page.waitForTimeout(2500);
        assert.equal(
            await page.locator('[data-testid^="onboarding-"]').count(),
            0,
            `${tag}: no first-launch pages`,
        );
        assert.equal(
            await page.getByTestId("home-tour-overlay").count(),
            0,
            `${tag}: no tour on web`,
        );
        // Reload (a second launch): still nothing, and no start counted.
        await page.reload();
        await page.getByTestId("home-screen").waitFor({ timeout: 120000 });
        await page.waitForTimeout(2500);
        assert.equal(
            await page.getByTestId("home-tour-overlay").count(),
            0,
            `${tag}: no tour on web after a reload`,
        );
        assert.equal(
            await page.evaluate(() =>
                localStorage.getItem("conduit/onboarding:v1"),
            ),
            record,
            `${tag}: onboarding record untouched on web`,
        );
        await page.screenshot({ path: join(output, `${tag}.png`) });
        // Web More Info still opens Learn more for this install (the native
        // onboarding replay never runs on web) and stores nothing.
        let learnMore = null;
        if (record) {
            await page.goto(new URL("/settings", BASE_URL).toString());
            const row = page.getByTestId("settings-more-info");
            await row.waitFor({ timeout: 120000 });
            await page.route(`${LEARN_MORE}**`, (route) =>
                route.fulfill({
                    status: 200,
                    contentType: "text/html",
                    body: "<p>Learn more (stub)</p>",
                }),
            );
            await row.click();
            await page.waitForURL(`${LEARN_MORE}**`, { timeout: 10000 });
            learnMore = page.url();
            assert.equal(
                await page.evaluate(() =>
                    localStorage.getItem("conduit/onboarding:v1"),
                ),
                record,
                `${tag}: More Info stored nothing`,
            );
        }
        assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
        report.earlierInstall = [
            ...(report.earlierInstall ?? []),
            { tag, record: record !== null, learnMore },
        ];
        await context.close();
    }

    // --- 3. Four steps over the lab fixture (local station OFF and ON).
    const labCases = [];
    for (const { width, height } of SIZES)
        for (const skin of SKINS)
            labCases.push({ width, height, skin, station: "off" });
    labCases.push({ width: 390, height: 844, skin: "current", station: "on" });
    // Full motion: the spotlight irises in (every other case: Reduce Motion).
    labCases.push({
        width: 390,
        height: 844,
        skin: "current",
        station: "off",
        motion: true,
    });
    labCases.push({
        width: 320,
        height: 568,
        skin: "classic-dark",
        station: "on",
    });
    for (const { width, height, skin, station, motion = false } of labCases) {
        const tag = `lab-${width}-${skin}-${station}${motion ? "-motion" : ""}`;
        const expected = station === "on" ? "true" : "false";
        const open = async (page) => {
            await page.goto(
                labUrl({
                    scenario: "home-states",
                    viewport: "fit",
                    chrome: "0",
                    skin,
                    homeStation: station,
                    homeTour: "1",
                }),
            );
            await page.waitForSelector(READY_SELECTOR, { timeout: 120000 });
            await waitForStep(page, "orb");
        };
        const { context, page, errors } = await newPage(browser, {
            width,
            height,
            skin,
            reducedMotion: !motion,
        });
        // The ring and overlay as first painted (iris vs crossfade).
        await context.addInitScript(() => {
            // Scrolls of the page or the lab host (overflow hidden, so only
            // a focus can scroll it): the tour must cause none. Home's own
            // scroll view may scroll (step 3 reveals its card).
            window.__hostScrolls = [];
            document.addEventListener(
                "scroll",
                (event) => {
                    const target = event.target;
                    if (
                        target === document ||
                        target?.getAttribute?.("data-testid") === "home-lab"
                    )
                        window.__hostScrolls.push(
                            target === document
                                ? `document ${window.scrollY}`
                                : `home-lab ${target.scrollTop}`,
                        );
                },
                true,
            );
            const tick = () => {
                const ring = document.querySelector(
                    '[data-testid="guided-flow-spotlight-ring"]',
                );
                if (ring && !window.__firstRing) {
                    const overlay = document.querySelector(
                        '[data-testid="home-tour-overlay"]',
                    );
                    window.__firstRing = {
                        width: ring.getBoundingClientRect().width,
                        animation: overlay
                            ? getComputedStyle(overlay).animationDuration
                            : null,
                    };
                }
                if (!window.__firstRing) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });
        await open(page);
        assert.equal(await switchChecked(page), expected, `${tag}: before`);
        {
            const first = await page.evaluate(() => window.__firstRing);
            const ring = await page
                .getByTestId("guided-flow-spotlight-ring")
                .boundingBox();
            // Reduce Motion: the hole starts on its target (no iris) and the
            // overlay crossfades in 150ms; otherwise it irises in from open.
            if (!motion) {
                assert.equal(first.animation, "0.15s", `${tag}: crossfade`);
                assert(
                    Math.abs(first.width - ring.width) <= 2,
                    `${tag}: no iris under Reduce Motion`,
                );
            } else
                assert(
                    first.width > ring.width * 2,
                    `${tag}: iris from open (${first.width} → ${ring.width})`,
                );
            report.motion.push({ tag, first, final: ring.width });
            assert.equal(
                (await calloutState(page)).focused,
                "home-tour-card",
                `${tag}: focus on the callout`,
            );
            // Focus stays in the callout; the nav is inert and hidden from
            // assistive technology; clicks on the scrim do nothing.
            const tabbed = [];
            for (let i = 0; i < 4; i++) {
                await page.keyboard.press("Tab");
                tabbed.push(
                    await page.evaluate(() =>
                        document.activeElement?.getAttribute("data-testid"),
                    ),
                );
            }
            assert.deepEqual(
                tabbed,
                [
                    "home-tour-skip",
                    "home-tour-continue",
                    "home-tour-skip",
                    "home-tour-continue",
                ],
                `${tag}: focus trapped in the callout`,
            );
            const nav = await page.evaluate(() => {
                const element = document.querySelector(
                    '[data-testid="floating-bottom-nav"]',
                );
                return {
                    hidden: element?.getAttribute("aria-hidden") === "true",
                    pointer: element
                        ? getComputedStyle(element).pointerEvents
                        : null,
                };
            });
            assert.deepEqual(
                nav,
                { hidden: true, pointer: "none" },
                `${tag}: nav inert`,
            );
            // The scrim takes clicks and does nothing (the spotlit orb is
            // usable: section 5).
            await page.mouse.click(8, height / 2);
            await page.waitForTimeout(300);
            assert.equal(
                (await calloutState(page)).step,
                "orb",
                `${tag}: scrim inert`,
            );
            assert.equal(await switchChecked(page), expected);
            await page.keyboard.press("Shift+Tab");
        }
        const steps = [];
        const order = ["orb", "switch", "this-device", "nav"];
        for (const [index, step] of order.entries()) {
            if (index > 0) {
                await page.getByTestId("home-tour-continue").click();
                await waitForStep(page, step);
            }
            const state = await calloutState(page);
            assert.deepEqual(
                [state.step, state.counter, state.title, state.body],
                [step, `${index + 1} of 4`, ...TOUR[step]],
                `${tag}: step ${index + 1}`,
            );
            assert.equal(state.skip, index < 3, `${tag}: Skip on 1–3`);
            assert.equal(state.done, index === 3, `${tag}: Done on 4`);
            // Step 1's focus was already checked before the Tab round.
            if (index > 0)
                assert.equal(state.focused, "home-tour-card", `${tag}: focus`);
            const spot = await assertSpotlight(page, step, `${tag} ${step}`);
            spot.centred = await assertSpotlightCentred(
                page,
                step,
                `${tag} ${step}`,
            );
            await assertCentreUsable(page, step, `${tag} ${step}`);
            if (step === "nav")
                assert.equal(spot.placement, "above", `${tag}: flips above`);
            if (step === "this-device") {
                // The whole card stays uncovered: the callout above it (at
                // 320×568, pinned to the top margin, it may reach into the
                // hole's padding, never the card).
                assert.equal(spot.placement, "above", `${tag}: card callout`);
                assert(
                    spot.callout.y + spot.callout.height <= spot.target.y + 0.5,
                    `${tag}: callout clear of the card (${JSON.stringify(spot.callout)} over ${JSON.stringify(spot.target)})`,
                );
            }
            recordApca(
                await measureTextApca(page, '[data-testid="home-tour-card"]'),
                `${tag}-${step}`,
            );
            await page.screenshot({
                path: join(output, `${tag}-${index + 1}-${step}.png`),
            });
            steps.push({ step, ...spot });
        }
        // Each step's callout takes focus without scrolling its host: a
        // scrolled host moves Home under a spotlight measured mid-scroll.
        assert.deepEqual(
            await page.evaluate(() => window.__hostScrolls),
            [],
            `${tag}: the tour scrolls neither the page nor the lab host`,
        );
        await page.getByTestId("home-tour-done").click();
        await overlayGone(page, tag);
        assert.equal(await switchChecked(page), expected, `${tag}: after Done`);

        // Skip at each of steps 1–3, and Escape, leave the station as it was.
        const exits = [];
        for (const [skipAt, exit] of [
            [0, "skip"],
            [1, "skip"],
            [2, "skip"],
            [1, "escape"],
        ]) {
            await open(page);
            for (let i = 0; i < skipAt; i++) {
                await page.getByTestId("home-tour-continue").click();
                await waitForStep(page, order[i + 1]);
            }
            if (exit === "escape") await page.keyboard.press("Escape");
            else await page.getByTestId("home-tour-skip").click();
            await overlayGone(page, `${tag} ${exit}@${skipAt + 1}`);
            assert.equal(
                await switchChecked(page),
                expected,
                `${tag}: ${exit} at step ${skipAt + 1}`,
            );
            exits.push(`${exit}@${skipAt + 1}`);
        }
        assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
        report.tours.push({ tag, steps, exits, station });
        await context.close();
    }

    // --- 4. The tour starts from the first-launch layout, whatever Home
    //        had left open (Home stays mounted while the user is in
    //        Settings). With Station settings open (and Cloud open instead
    //        of This Device) before the tour: at the start This Device is
    //        open and Station settings closed, and step 3 spotlights the
    //        card and places its callout exactly as on a fresh Home (at
    //        390 that is beside the card; left open, the card was taller
    //        than the screen and the callout covered it).
    report.reset = [];
    const stepThree = async ({ width, height, params, tag, stale }) => {
        const { context, page, errors } = await newPage(browser, {
            width,
            height,
            skin: "current",
            reducedMotion: true,
        });
        await page.goto(
            labUrl({
                scenario: "home-states",
                viewport: "fit",
                chrome: "0",
                skin: "current",
                homeStation: "off",
                homeTour: "1",
                ...params,
            }),
        );
        await page.waitForSelector(READY_SELECTOR, { timeout: 120000 });
        await waitForStep(page, "orb");
        const expandedOf = (testID) =>
            page.getByTestId(testID).first().getAttribute("aria-expanded");
        if (stale) {
            assert.equal(
                await expandedOf("home-station-settings-toggle"),
                "false",
                `${tag}: Station settings closed when the tour starts`,
            );
            assert.equal(
                await expandedOf("home-card-this-device-toggle"),
                "true",
                `${tag}: This Device open when the tour starts`,
            );
            if (params.homeCloud)
                assert.equal(
                    await expandedOf("home-card-cloud-toggle"),
                    "false",
                    `${tag}: Cloud closed when the tour starts`,
                );
        }
        for (const step of ["switch", "this-device"]) {
            await page.getByTestId("home-tour-continue").click();
            await waitForStep(page, step);
        }
        const spot = await assertSpotlight(
            page,
            "this-device",
            `${tag} this-device`,
        );
        await assertSpotlightCentred(page, "this-device", `${tag} this-device`);
        if (stale)
            await page.screenshot({
                path: join(output, `${tag}-3-this-device.png`),
            });
        await page.getByTestId("home-tour-continue").click();
        await waitForStep(page, "nav");
        await page.getByTestId("home-tour-done").click();
        await overlayGone(page, tag);
        assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
        await context.close();
        return spot;
    };
    for (const { width, height, cloud } of [
        { width: 390, height: 844, cloud: false },
        { width: 320, height: 568, cloud: false },
        { width: 390, height: 844, cloud: true },
    ]) {
        const tag = `reset-${width}${cloud ? "-cloud" : ""}`;
        const cloudParams = cloud ? { homeCloud: "owned" } : {};
        const fresh = await stepThree({
            width,
            height,
            params: cloudParams,
            tag: `${tag}-fresh`,
            stale: false,
        });
        const stale = await stepThree({
            width,
            height,
            params: {
                ...cloudParams,
                homeSettings: "1",
                ...(cloud ? { homeExpanded: "cloud" } : {}),
            },
            tag,
            stale: true,
        });
        for (const part of ["ring", "callout"])
            for (const key of ["x", "y", "width", "height"])
                assert(
                    Math.abs(stale[part][key] - fresh[part][key]) <= 2,
                    `${tag}: step 3 ${part}.${key} as on a fresh Home (${stale[part][key]} vs ${fresh[part][key]})`,
                );
        if (width === 390) {
            const overlaps =
                stale.callout.y < stale.ring.y + stale.ring.height - 1 &&
                stale.callout.y + stale.callout.height > stale.ring.y + 1;
            assert(!overlaps, `${tag}: step 3 callout clear of the card`);
        }
        report.reset.push({ tag, ring: stale.ring, callout: stale.callout });
    }

    // --- 5. Every spotlit control is usable: a click in the hole does what
    //        the control does and moves the tour on, once; the scrim and
    //        the rest of Home stay blocked.
    report.usable = [];
    const hintCount = (page, testID) => page.getByTestId(testID).count();
    const orbCentre = async (page) => {
        const orb = await page.getByTestId("orb-primary").first().boundingBox();
        return { x: orb.x + orb.width / 2, y: orb.y + orb.height / 2 };
    };
    for (const { width, height, skin } of [
        { width: 390, height: 844, skin: "current" },
        { width: 320, height: 568, skin: "classic-dark" },
    ]) {
        const tag = `usable-${width}-${skin}`;
        const { context, page, errors } = await newPage(browser, {
            width,
            height,
            skin,
            reducedMotion: true,
        });

        // The switch, on step 2: outside the hole nothing works (the orb is
        // a control too, but not spotlit); in it, a click turns the station
        // on and moves to step 3. A double click moves on once.
        await openTour(page, { width, height, skin });
        await page.getByTestId("home-tour-continue").click();
        await waitForStep(page, "switch");
        await page.mouse.click(8, height / 2);
        await clickCentre(page, "orb-primary");
        await page.waitForTimeout(700);
        await stepIs(page, "switch", `${tag}: scrim and orb blocked`);
        assert.equal(await switchChecked(page), "false", `${tag}: still OFF`);
        await page.getByTestId("home-station-switch").dblclick();
        await waitForStep(page, "this-device");
        await page.waitForTimeout(700);
        await stepIs(page, "this-device", `${tag}: switch moves on once`);
        assert.equal(await switchChecked(page), "true", `${tag}: switch on`);
        const spot = await assertSpotlight(
            page,
            "this-device",
            `${tag} this-device after the switch`,
        );
        // Turned on, the Personal Pairing card appears above This Device:
        // the card stays where step 3 put it and the hole follows it.
        await assertSpotlightCentred(
            page,
            "this-device",
            `${tag} this-device after the switch`,
        );
        await assertCentreUsable(page, "this-device", `${tag} card`);
        await page.screenshot({ path: join(output, `${tag}-switch.png`) });

        // This Device's header, on step 3: a click closes the card and moves
        // to the nav; the nav's tab on the last step finishes the tour.
        await page.getByTestId("home-card-this-device-toggle").first().click();
        await waitForStep(page, "nav");
        assert.equal(
            await page
                .getByTestId("home-card-this-device-toggle")
                .first()
                .getAttribute("aria-expanded"),
            "false",
            `${tag}: header closed the card`,
        );
        const nav = await page.evaluate(() => {
            const element = document.querySelector(
                '[data-testid="floating-bottom-nav"]',
            );
            return element ? getComputedStyle(element).pointerEvents : null;
        });
        assert.equal(nav, "auto", `${tag}: spotlit nav usable`);
        await assertSpotlightCentred(page, "nav", `${tag} nav after the card`);
        await page.getByTestId("nav-dashboard").click();
        await overlayGone(page, `${tag} nav`);

        // The Station settings disclosure inside the spotlit card, on step
        // 3: it opens and moves the tour on, once; the nav step then
        // measures afresh (its ring centred on the nav, the hole no longer
        // on the card).
        await openTour(page, { width, height, skin });
        for (const step of ["switch", "this-device"]) {
            await page.getByTestId("home-tour-continue").click();
            await waitForStep(page, step);
        }
        await clickCentre(page, "home-station-settings-toggle");
        await waitForStep(page, "nav");
        await page.waitForTimeout(700);
        await stepIs(page, "nav", `${tag}: Station settings moves on once`);
        assert.equal(
            await page
                .getByTestId("home-station-settings-toggle")
                .first()
                .getAttribute("aria-expanded"),
            "true",
            `${tag}: Station settings opened`,
        );
        await assertSpotlightCentred(
            page,
            "nav",
            `${tag} nav after Station settings`,
        );
        await page.keyboard.press("Escape");
        await overlayGone(page, `${tag} settings escape`);

        // The orb, on step 1: OFF, a click turns the station on and moves
        // to step 2; a click on the now LIVE switch only hints (no move).
        await openTour(page, { width, height, skin });
        await page.mouse.click(8, height / 2);
        await page.waitForTimeout(300);
        await stepIs(page, "orb", `${tag}: scrim blocked on step 1`);
        await clickCentre(page, "orb-primary");
        await waitForStep(page, "switch");
        await page.waitForFunction(
            () =>
                document
                    .querySelector('[data-testid="home-station-switch"]')
                    ?.getAttribute("aria-checked") === "true",
            undefined,
            { timeout: 5000 },
        );
        await clickCentre(page, "home-station-switch");
        await page.waitForTimeout(700);
        await stepIs(page, "switch", `${tag}: LIVE tap only asks for a hold`);
        assert.equal(await switchChecked(page), "true", `${tag}: still LIVE`);
        assert.equal(
            await hintCount(page, "home-station-switch-hint"),
            0,
            `${tag}: no hold hint beside the switch during the tour`,
        );
        assert.equal(
            await page.getByTestId("toast-message").count(),
            0,
            `${tag}: no hint toast queued during the tour`,
        );
        await page.keyboard.press("Escape");
        await overlayGone(page, `${tag} escape`);
        await page.waitForTimeout(500);
        assert.equal(
            await page.getByTestId("toast-message").count(),
            0,
            `${tag}: no stale hint after the tour`,
        );
        assert.equal(
            await hintCount(page, "home-station-switch-hint"),
            0,
            `${tag}: no hold hint after the tour`,
        );

        // The LIVE orb, on step 1: a click focuses its card and moves on
        // (no hold hint); a completed hold turns the station off and moves
        // on once, and its release neither turns it back on nor moves on
        // again; a hold that slides off the orb does nothing.
        await openTour(page, { width, height, skin, homeStation: "on" });
        await clickCentre(page, "orb-primary");
        await waitForStep(page, "switch");
        assert.equal(await switchChecked(page), "true", `${tag}: orb tap`);
        assert.equal(
            await hintCount(page, "orb-primary-hint"),
            0,
            `${tag}: no hold hint above the orb during the tour`,
        );
        await openTour(page, { width, height, skin, homeStation: "on" });
        const centre = await orbCentre(page);
        await page.mouse.move(centre.x, centre.y);
        await page.mouse.down();
        await page.waitForTimeout(400);
        await page.mouse.move(centre.x, height - 4, { steps: 4 });
        await page.waitForTimeout(1200);
        await page.mouse.up();
        await page.waitForTimeout(500);
        await stepIs(page, "orb", `${tag}: an interrupted orb hold`);
        assert.equal(await switchChecked(page), "true", `${tag}: still LIVE`);
        await page.mouse.move(centre.x, centre.y);
        await page.mouse.down();
        await waitForStep(page, "switch");
        assert.equal(await switchChecked(page), "false", `${tag}: orb held`);
        await page.mouse.up();
        await page.waitForTimeout(700);
        await stepIs(page, "switch", `${tag}: the release moves on no more`);
        assert.equal(
            await switchChecked(page),
            "false",
            `${tag}: the release doesn't turn it back on`,
        );
        assert.equal(
            await hintCount(page, "orb-primary-hint"),
            0,
            `${tag}: no hold hint after the orb hold`,
        );
        await page.screenshot({ path: join(output, `${tag}-orb-hold.png`) });
        await page.keyboard.press("Escape");
        await overlayGone(page, `${tag} orb escape`);

        assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
        report.usable.push({ tag, header: spot.ring });
        await context.close();
    }

    // --- 6. The touchable hole (verifyTouchAperture).
    await verifyTouchAperture(browser);
} catch (error) {
    failures.push(error.message);
} finally {
    await browser.close();
}

const minimum = report.apca.reduce(
    (low, entry) =>
        !low || entry.lc - entry.required < low.lc - low.required ? entry : low,
    null,
);
writeEvidenceJson(join(output, "report.json"), {
    ...report,
    failures,
    apcaMin: minimum,
});
if (failures.length) {
    console.error(failures.join("\n"));
    process.exit(1);
}
console.log(
    `Onboarding verified: Welcome + Your privacy + Stay up to date (copy, pager n of 3, art in its panel and still, no nav, no auto tour on web) at 320/390 in both skins; swipes (gates at Your privacy and Stay up to date, rubber band, dots follow, live announcement, focus on the current page only, Reduce Motion snap/crossfade vs slide) in both skins; web More Info opens Learn more (no tour); an earlier install on web gets Home with no pages and no tour (before and after its record) and More Info opens Learn more; four-step lab tour OFF and ON (copy, order, Skip 1–3, Done, Escape, station unchanged by Next/Done/Skip/Escape and scrim clicks, nav flip, focus trap, nav inert, Reduce Motion crossfade vs iris); spotlight centred with equal padding on every step; spotlit orb, switch, This Device card (header, Station settings) and nav usable (each moves the tour on once; scrim and other controls blocked; the touch hole follows the drawn circle, corners and neighbouring orbs blocked, a touch drag that scrolls Home without the tour doesn't from a corner and does from the orb's centre); no hold hint during or after the tour (LIVE switch, live orb); a completed orb hold moves on once and its release does nothing, a hold slid off the orb nothing; a tour over a Home left with Station settings or Cloud open starts from the first-launch layout (step 3 as on a fresh Home); ${report.apca.length} APCA samples, lowest margin ${minimum ? `Lc ${minimum.lc} (“${minimum.text}”, ${minimum.state})` : "n/a"}; evidence ${output}`,
);
