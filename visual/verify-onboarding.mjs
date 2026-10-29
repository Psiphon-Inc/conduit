import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import {
    BASE_URL,
    READY_SELECTOR,
    ensureDir,
    labUrl,
    measureTextApca,
    packageEvidenceRoot,
    summarizeApca,
} from "./lib.mjs";

// first launch + Home tour (web). Web never had onboarding and gets
// no first-launch pages or automatic tour; the pages are reached directly at
// /onboarding and the tour through Settings › Support › More Info (replay on
// the real Home: the orb and the nav, since web has no local station). The
// four-step tour with the local-station steps (switch, This Device) runs on
// the visual lab's home-states fixture (`homeTour=1`), the same `HomeTour`.
//
// Checks: copy (the 2026-10-28 tour copy), step order, counter, Skip on
// steps 1–3 and Done on the last, Escape = Skip, the station unchanged (OFF
// and ON, including clicks on the spotlit switch and the scrim), spotlight
// ring around each target, callout inside the viewport (flip, no clipping at
// 320×568), focus on the callout each step and trapped in it, Home and nav
// hidden/inert while it shows, Reduce Motion (150ms crossfade, no iris), no
// automatic tour on web, APCA of every text (lib.mjs thresholds), both skins
// at 320 and 390. Evidence: artifacts/conduit-2.6/onboarding/web/
// (CONDUIT_EVIDENCE_ROOT/onboarding under the sweep).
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
        "Dashboard shows what your station has shared over time. Settings has your account, appearance and this tour. Laws differ by country, so check yours.",
    ],
};
// The element each step spotlights (the registered view or its button).
const TARGET = {
    orb: "orb-primary",
    switch: "home-station-switch",
    "this-device": "home-card-this-device",
    nav: "floating-bottom-nav",
};
const PRIVACY_BODY =
    "We don’t collect personally identifiable information from Conduit users. All data passing through your station is encrypted and can’t be read by you or by Psiphon. People who connect can’t access your device.\n\nBy using Conduit, you accept our privacy policy.";
const NOTIFICATIONS_BODY =
    "Turn on notifications so we can tell you about important updates to your Conduit station.";

const report = { pages: [], tours: [], apca: [], motion: [] };
const failures = [];

async function newPage(browser, { width, height, skin, reducedMotion }) {
    const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: reducedMotion ? "reduce" : "no-preference",
        serviceWorkers: "block",
    });
    await context.addInitScript((value) => {
        if (!sessionStorage.getItem("con182-seeded")) {
            localStorage.setItem("appSkin", value);
            sessionStorage.setItem("con182-seeded", "1");
        }
    }, skin);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    return { context, page, errors };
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

const browser = await chromium.launch();
try {
    // --- 1. First-launch pages (route /onboarding; web never routes here).
    for (const { width, height } of SIZES) {
        for (const skin of SKINS) {
            const tag = `${width}-${skin}`;
            const { context, page, errors } = await newPage(browser, {
                width,
                height,
                skin,
                reducedMotion: true,
            });
            await page.goto(new URL("/onboarding", BASE_URL).toString());
            await page
                .getByTestId("onboarding-privacy-accept")
                .waitFor({ timeout: 120000 });
            await page.waitForTimeout(400);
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
            await inViewport(page, "onboarding-notifications-enable", tag);
            await inViewport(page, "onboarding-notifications-not-now", tag);
            await noHorizontalOverflow(page, `${tag} notifications`);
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
                privacy: summarizeApca(privacyApca),
                notifications: summarizeApca(notificationsApca),
            });
            await context.close();
        }
    }

    // --- 2. Real web Home: More Info replay (orb + nav on web).
    for (const { width, height } of SIZES) {
        for (const skin of SKINS) {
            for (const reducedMotion of width === 390 && skin === "current"
                ? [true, false]
                : [true]) {
                const tag = `home-${width}-${skin}${reducedMotion ? "-reduced" : ""}`;
                const { context, page, errors } = await newPage(browser, {
                    width,
                    height,
                    skin,
                    reducedMotion,
                });
                await page.goto(new URL("/settings", BASE_URL).toString());
                await page
                    .getByTestId("settings-more-info")
                    .waitFor({ timeout: 120000 });
                // Watch the ring from the first frame it exists (iris check).
                const firstRing = page.evaluate(
                    () =>
                        new Promise((resolve) => {
                            const tick = () => {
                                const ring = document.querySelector(
                                    '[data-testid="guided-flow-spotlight-ring"]',
                                );
                                if (ring) {
                                    const overlay = document.querySelector(
                                        '[data-testid="home-tour-overlay"]',
                                    );
                                    resolve({
                                        width: ring.getBoundingClientRect()
                                            .width,
                                        animation: overlay
                                            ? getComputedStyle(overlay)
                                                  .animationDuration
                                            : null,
                                    });
                                } else requestAnimationFrame(tick);
                            };
                            tick();
                        }),
                );
                await page.getByTestId("settings-more-info").click();
                await waitForStep(page, "orb");
                assert.equal(
                    new URL(page.url()).pathname,
                    "/",
                    `${tag}: More Info returns to Home`,
                );
                const first = await firstRing;
                let state = await calloutState(page);
                assert.deepEqual(
                    [state.step, state.counter, state.title, state.body],
                    ["orb", "1 of 2", ...TOUR.orb],
                    `${tag}: step 1`,
                );
                assert(state.skip && state.next && !state.done);
                assert.equal(state.focused, "home-tour-card", `${tag}: focus`);
                const spot = await assertSpotlight(page, "orb", `${tag} orb`);
                // Reduce Motion: the hole starts on its target (no iris) and
                // the overlay crossfades in 150ms; otherwise it irises in.
                if (reducedMotion) {
                    assert.equal(first.animation, "0.15s", `${tag}: crossfade`);
                    assert(
                        Math.abs(first.width - spot.ring.width) <= 2,
                        `${tag}: no iris under Reduce Motion`,
                    );
                } else {
                    assert(
                        first.width > spot.ring.width * 2,
                        `${tag}: iris from open (${first.width} → ${spot.ring.width})`,
                    );
                }
                report.motion.push({ tag, first, final: spot.ring.width });

                // Home is hidden from assistive technology and inert; the
                // nav takes no input; focus stays in the callout.
                const inert = await page.evaluate(() => {
                    const home = document.querySelector(
                        '[data-testid="home-screen"]',
                    );
                    const nav = document.querySelector(
                        '[data-testid="floating-bottom-nav"]',
                    );
                    return {
                        homeHidden: Boolean(
                            home?.closest('[aria-hidden="true"]'),
                        ),
                        navHidden: nav?.getAttribute("aria-hidden") === "true",
                        navPointer: nav
                            ? getComputedStyle(nav).pointerEvents
                            : null,
                    };
                });
                assert.deepEqual(
                    inert,
                    { homeHidden: true, navHidden: true, navPointer: "none" },
                    `${tag}: background inert`,
                );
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
                // Clicks on the spotlit orb and on the scrim do nothing.
                await clickCentre(page, "orb-primary");
                await page.mouse.click(8, height / 2);
                await page.waitForTimeout(300);
                assert.equal((await calloutState(page)).step, "orb");
                const calloutApca = await measureTextApca(
                    page,
                    '[data-testid="home-tour-card"]',
                );
                recordApca(calloutApca, `${tag}-orb`);
                await page.screenshot({
                    path: join(output, `${tag}-1-orb.png`),
                });

                await page.getByTestId("home-tour-continue").click();
                await waitForStep(page, "nav");
                state = await calloutState(page);
                assert.deepEqual(
                    [state.step, state.counter, state.title, state.body],
                    ["nav", "2 of 2", ...TOUR.nav],
                    `${tag}: step 2`,
                );
                assert(!state.skip && !state.next && state.done);
                assert.equal(state.focused, "home-tour-card");
                const navSpot = await assertSpotlight(
                    page,
                    "nav",
                    `${tag} nav`,
                );
                assert.equal(
                    navSpot.placement,
                    "above",
                    `${tag}: above the nav`,
                );
                // The spotlit nav stays visible but can't be operated.
                await clickCentre(page, "nav-settings");
                await page.waitForTimeout(400);
                assert.equal(new URL(page.url()).pathname, "/");
                recordApca(
                    await measureTextApca(
                        page,
                        '[data-testid="home-tour-card"]',
                    ),
                    `${tag}-nav`,
                );
                await page.screenshot({
                    path: join(output, `${tag}-2-nav.png`),
                });
                await page.getByTestId("home-tour-done").click();
                await overlayGone(page, tag);
                assert.equal(
                    await page
                        .getByTestId("floating-bottom-nav")
                        .getAttribute("aria-hidden"),
                    null,
                    `${tag}: nav back after Done`,
                );

                // Replay again: Escape skips; again: Skip tour skips.
                for (const exit of ["escape", "skip"]) {
                    await page.getByTestId("nav-settings").click();
                    await page
                        .getByTestId("settings-more-info")
                        .waitFor({ timeout: 30000 });
                    await page.getByTestId("settings-more-info").click();
                    await waitForStep(page, "orb");
                    if (exit === "escape") await page.keyboard.press("Escape");
                    else await page.getByTestId("home-tour-skip").click();
                    await overlayGone(page, `${tag} ${exit}`);
                }
                assert.equal(errors.length, 0, `${tag}: ${errors.join("; ")}`);
                report.tours.push({
                    tag,
                    steps: ["orb", "nav"],
                    orb: spot,
                    nav: navSpot,
                    apca: summarizeApca(calloutApca),
                });
                await context.close();
            }
        }
    }

    // --- 3. Four steps over the lab fixture (local station OFF and ON).
    const labCases = [];
    for (const { width, height } of SIZES)
        for (const skin of SKINS)
            labCases.push({ width, height, skin, station: "off" });
    labCases.push({ width: 390, height: 844, skin: "current", station: "on" });
    labCases.push({
        width: 320,
        height: 568,
        skin: "classic-dark",
        station: "on",
    });
    for (const { width, height, skin, station } of labCases) {
        const tag = `lab-${width}-${skin}-${station}`;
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
            reducedMotion: true,
        });
        await open(page);
        assert.equal(await switchChecked(page), expected, `${tag}: before`);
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
            assert.equal(state.focused, "home-tour-card", `${tag}: focus`);
            const spot = await assertSpotlight(page, step, `${tag} ${step}`);
            if (step === "switch") {
                // The spotlit switch is explained, never operated.
                await clickCentre(page, "home-station-switch");
                await page.waitForTimeout(700);
                assert.equal(
                    await switchChecked(page),
                    expected,
                    `${tag}: spotlit switch inert`,
                );
            }
            if (step === "nav")
                assert.equal(spot.placement, "above", `${tag}: flips above`);
            recordApca(
                await measureTextApca(page, '[data-testid="home-tour-card"]'),
                `${tag}-${step}`,
            );
            await page.screenshot({
                path: join(output, `${tag}-${index + 1}-${step}.png`),
            });
            steps.push({ step, ...spot });
        }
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
writeFileSync(
    join(output, "report.json"),
    JSON.stringify({ ...report, failures, apcaMin: minimum }, null, 2),
);
if (failures.length) {
    console.error(failures.join("\n"));
    process.exit(1);
}
console.log(
    `Onboarding verified: Your privacy + Stay up to date (copy, no nav, no auto tour on web) at 320/390 in both skins; More Info replay on web Home (orb + nav, focus trap, inert background, Escape/Skip/Done, Reduce Motion crossfade vs iris); four-step lab tour OFF and ON (copy, order, Skip 1–3, Done, Escape, spotlit switch inert, station unchanged, nav flip); ${report.apca.length} APCA samples, lowest margin ${minimum ? `Lc ${minimum.lc} (“${minimum.text}”, ${minimum.state})` : "n/a"}; evidence ${output}`,
);
