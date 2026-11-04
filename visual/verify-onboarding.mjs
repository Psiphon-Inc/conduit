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

// First launch + Home tour (web). Four
// first-launch pages — Welcome and What is Conduit? with the 2.5 animations
// (rendered, static under Reduce Motion, moving otherwise; page 2's orb
// fully inside the panel between the bands, logo inside), then Your
// privacy and Stay up to date. Web never had onboarding: it
// gets no first-launch pages, no automatic tour, and Settings › Support ›
// More Info keeps opening Learn more (its replay of these pages and the
// tour is native only). The pages are reached directly at /onboarding; the engine is
// verified on web through the visual lab's home-states fixture
// (`homeTour=1`): the same `HomeTour`, all four steps.
//
// Checks: page copy, the Your privacy / Stay up to date art (inside and
// centred in its panel, scaled with it, badge loaded, hidden from AT), no
// nav and actions on screen; web More Info opens
// Learn more and queues no tour; an install onboarded by an earlier version
// gets no pages and no tour on web (native gives it the tour once:
// maestro/flows/onboarding/upgrade-tour.yaml); tour copy (the 2026-10-28 revision),
// step order, counter, Skip on steps 1–3 and Done on the last, Escape =
// Skip, the station unchanged (OFF and ON, including clicks on the spotlit
// switch, orb and scrim), the ring around each target, callout inside the
// viewport (flip, no clipping at 320×568), focus on the callout each step
// and trapped in it, the nav inert and hidden while it shows, Reduce Motion
// (150ms crossfade, no iris) vs the full-motion iris, APCA of every text
// (lib.mjs thresholds), both skins at 320 and 390. Evidence:
// artifacts/conduit-2.6/onboarding/web/ (CONDUIT_EVIDENCE_ROOT/onboarding
// under the web acceptance sweep).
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
    "this-device": "home-card-this-device",
    nav: "floating-bottom-nav",
};
const WELCOME = [
    "Welcome to Conduit!",
    "Turn your device into an Internet Freedom beacon!\n\nYou can help people around the world break through restrictive networks and access the global internet securely through the Psiphon Network.",
];
const EXPLANATION = [
    "What is Conduit?",
    "Conduit is an open-source application that enables Psiphon users worldwide to bounce off your device and into the Psiphon Network.\n\nThe more Conduit Stations there are, the stronger Psiphon is and the more open the internet becomes.",
];
const PRIVACY_BODY =
    "We don’t collect personally identifiable information from Conduit users. All data passing through your station is encrypted and can’t be read by you or by Psiphon. People who connect can’t access your device.\n\nBy using Conduit, you accept our privacy policy.";
const LEARN_MORE = "https://conduit.psiphon.ca/en"; // LEARN_MORE_URL
const NOTIFICATIONS_BODY =
    "Turn on notifications so we can tell you about important updates to your Conduit station.";

const report = { pages: [], tours: [], apca: [], motion: [], art: [] };
const failures = [];

/**
 * `storage` seeds extra localStorage entries (AsyncStorage on web) once per
 * tab, before the app loads, like the skin.
 */
async function newPage(
    browser,
    { width, height, skin, reducedMotion, storage = {} },
) {
    const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: reducedMotion ? "reduce" : "no-preference",
        serviceWorkers: "block",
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
 * Your privacy / Stay up to date art (Figma `1621:12497` / `1626:12667`):
 * present, decorative (inside the panel that is hidden from assistive
 * technology), inside the illustration panel and centred in it, scaled
 * with it (207.5 of Figma's 268), the badge image loaded and inside the art.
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
        const image = badge?.querySelector("img");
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
    assert(
        Math.abs(art.height - (panel.height * 207.5) / 268) <= 1.5,
        `${label}: ${kind} art ${art.height} tall in a ${panel.height} panel`,
    );
    assert(badge && inside(badge, art), `${label}: ${kind} badge placement`);
    assert(geometry.badgeLoaded, `${label}: ${kind} badge image not loaded`);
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

/** Explanation-scene boxes once the orb has stopped moving (≤ 8 s). */
async function explanationGeometry(page) {
    const read = () =>
        page.getByTestId("onboarding-scene").evaluate((scene) => {
            const box = (element) => {
                const r = element.getBoundingClientRect();
                return { x: r.x, y: r.y, width: r.width, height: r.height };
            };
            const byId = (id) => scene.querySelector(`[data-testid="${id}"]`);
            return {
                panel: box(scene.parentElement),
                orb: box(byId("onboarding-scene-orb")),
                left: box(byId("onboarding-scene-band-left")),
                right: box(byId("onboarding-scene-band-right")),
                logo: box(scene.querySelector('img[src*="psiphon-logo"]')),
            };
        });
    let previous = await read();
    for (let i = 0; i < 27; i++) {
        await page.waitForTimeout(300);
        const next = await read();
        if (
            Math.abs(next.orb.x - previous.orb.x) < 0.5 &&
            Math.abs(next.orb.width - previous.orb.width) < 0.5
        )
            return next;
        previous = next;
    }
    return previous;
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
    // --- 1. First-launch pages (route /onboarding; web never routes here):
    // Welcome and What is Conduit? (the 2.5 animations), Your privacy, Stay
    // up to date. Reduce Motion everywhere, plus one full-motion pass.
    const pageCases = [];
    for (const { width, height } of SIZES)
        for (const skin of SKINS)
            pageCases.push({ width, height, skin, motion: false });
    pageCases.push({ width: 390, height: 844, skin: "current", motion: true });
    for (const { width, height, skin, motion } of pageCases) {
        {
            const tag = `${width}-${skin}${motion ? "-motion" : ""}`;
            const { context, page, errors } = await newPage(browser, {
                width,
                height,
                skin,
                reducedMotion: !motion,
            });
            await page.goto(new URL("/onboarding", BASE_URL).toString());
            const animated = [];
            for (const [step, [title, body], next] of [
                ["welcome", WELCOME, "onboarding-welcome-next"],
                ["explanation", EXPLANATION, "onboarding-explanation-next"],
            ]) {
                await page.getByTestId(next).waitFor({ timeout: 120000 });
                // Let the page fade and the scene's entry settle (the phone
                // fades in 1.4–2.2 s after the chains break).
                await page.waitForTimeout(motion ? 2600 : 600);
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
                    `Page ${step === "welcome" ? 1 : 2} of 4`,
                    `${tag}: ${step} pager`,
                );
                assert.equal(
                    await page.getByTestId("floating-bottom-nav").count(),
                    0,
                    `${tag}: no bottom nav on ${step}`,
                );
                await inViewport(page, next, `${tag} ${step}`);
                await noHorizontalOverflow(page, `${tag} ${step}`);
                // The 2.5 animation renders inside the illustration panel.
                const scene = await page
                    .getByTestId("onboarding-scene")
                    .evaluate((element) => {
                        const panel = element.parentElement;
                        const box = panel.getBoundingClientRect();
                        const logo = element.querySelector(
                            'img[src*="psiphon-logo"]',
                        );
                        let logoOpacity = 0;
                        if (logo) {
                            logoOpacity = 1;
                            for (
                                let n = logo;
                                n && n !== element;
                                n = n.parentElement
                            )
                                logoOpacity *= Number(
                                    getComputedStyle(n).opacity,
                                );
                        }
                        return {
                            svgs: element.querySelectorAll("svg").length,
                            panel: {
                                x: box.x,
                                y: box.y,
                                width: box.width,
                                height: box.height,
                            },
                            logoOpacity,
                        };
                    });
                assert(scene.svgs >= 3, `${tag}: ${step} scene drawn`);
                assert(
                    scene.panel.x >= 0 &&
                        scene.panel.x + scene.panel.width <= width + 0.5 &&
                        scene.panel.y >= 0,
                    `${tag}: ${step} panel fits`,
                );
                if (step === "explanation") {
                    assert(
                        scene.logoOpacity > 0.9,
                        `${tag}: the phone / Psiphon scene shows (${scene.logoOpacity})`,
                    );
                    // The orb springs from its Welcome size: once it rests,
                    // the whole story fits the panel — orb between the
                    // bands with margin, logo inside.
                    const fit = await explanationGeometry(page);
                    const tol = 0.5;
                    const { orb, left, right, logo, panel } = fit;
                    assert(
                        orb.x >= panel.x + 4 - tol &&
                            orb.y >= panel.y + 4 - tol &&
                            orb.x + orb.width <=
                                panel.x + panel.width - 4 + tol &&
                            orb.y + orb.height <=
                                panel.y + panel.height - 4 + tol,
                        `${tag}: orb inside the panel ${JSON.stringify(fit)}`,
                    );
                    assert(
                        orb.x >= left.x + left.width - tol &&
                            orb.x + orb.width <= right.x + tol,
                        `${tag}: orb between the bands ${JSON.stringify(fit)}`,
                    );
                    assert(
                        logo.x >= right.x - tol &&
                            logo.x + logo.width <=
                                panel.x + panel.width + tol &&
                            logo.y >= panel.y - tol &&
                            logo.y + logo.height <=
                                panel.y + panel.height + tol,
                        `${tag}: logo inside the panel ${JSON.stringify(fit)}`,
                    );
                    assert(
                        orb.height >= panel.height * 0.4,
                        `${tag}: the orb is still the hero (${orb.height} of ${panel.height})`,
                    );
                    report.geometry = [
                        ...(report.geometry ?? []),
                        { tag, ...fit },
                    ];
                }
                // Reduce Motion: a static frame. Full motion: it moves.
                const clip = scene.panel;
                const first = await page.screenshot({ clip });
                await page.waitForTimeout(700);
                const second = await page.screenshot({ clip });
                const moved = !first.equals(second);
                assert.equal(
                    moved,
                    motion,
                    `${tag}: ${step} ${motion ? "animates" : "is static under Reduce Motion"}`,
                );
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
                "Page 3 of 4",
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
                "Page 4 of 4",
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
            await clickCentre(page, "orb-primary");
            await page.mouse.click(8, height / 2);
            await page.waitForTimeout(300);
            assert.equal(
                (await calloutState(page)).step,
                "orb",
                `${tag}: spotlit orb and scrim inert`,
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
    `Onboarding verified: Welcome + What is Conduit? (2.5 animations drawn, static under Reduce Motion, moving otherwise, pager n of 4) + Your privacy + Stay up to date (copy, art in its panel, no nav, no auto tour on web) at 320/390 in both skins; web More Info opens Learn more (no tour); an earlier install on web gets Home with no pages and no tour (before and after its record) and More Info opens Learn more; four-step lab tour OFF and ON (copy, order, Skip 1–3, Done, Escape, spotlit switch/orb/scrim inert, station unchanged, nav flip, focus trap, nav inert, Reduce Motion crossfade vs iris); ${report.apca.length} APCA samples, lowest margin ${minimum ? `Lc ${minimum.lc} (“${minimum.text}”, ${minimum.state})` : "n/a"}; evidence ${output}`,
);
