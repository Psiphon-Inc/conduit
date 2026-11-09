import assert from "node:assert/strict";
import { join } from "node:path";
import { PNG } from "pngjs";

import { writeEvidenceJson } from "./evidence-text-redaction.mjs";
import {
    APCA_CONTROL_SELECTOR,
    BASE_URL,
    PACKAGE_EVIDENCE_ROOT,
    READY_SELECTOR,
    apcaRequirementFields,
    describeApcaExceptions,
    ensureDir,
    labUrl,
    lightSurfaceException,
    summarizeApca,
    summarizeApcaExceptions,
} from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

// Home state matrix. The real web Home is verified directly (header, logo,
// Home cards, promotion, 600 clamp). Android-only local-station states (LIVE/
// OFF, rollback, This Device settings/confirmation — asked only with connected
// peers) render the same components
// in `/orb-lab?scenario=home-states` against a fixture station. APCA measures
// each Home text element's computed colour against its actual composited
// background pixels (text hidden), not token presence.
// The orb scene is fixed (never scrolls or clips), only the
// feed scrolls over it; Home feed: Home card on top, then
// Personal Pairing (when peers), This Device, Cloud.
// The Figma orb composition (centre 176 / left 73 / pool 53 px, sizes and
// offsets from `Orbs` 1406:20497), LIVE/OFF orb paint, Cloud orb only when
// owned, orb tap → station card focus (expand, collapse others, scroll into
// view, PERSONAL emphasis from the pool orb), no “Tap to Turn On”, and APCA on
// the purple → peach sky in both skins.
// Connection lights restored: 2.5's flying lights, one per
// connected peer (clamped to 12) at each orb, replace the orbiting marks.
const output = ensureDir(join(PACKAGE_EVIDENCE_ROOT, "home"));
const WIDTHS = [320, 390, 1280, 1440];
const SKINS = ["current", "classic-dark"];
const report = {
    apca: [],
    // Lowest Lc per measured state (state labels carry width and skin).
    apcaMin: [],
    geometry: [],
    states: [],
    orbs: [],
    lights: [],
    syncRow: [],
};

function hexToRgb(value) {
    const match = /rgba?\(([^)]+)\)/.exec(value);
    assert(match, `Unparseable colour ${value}`);
    const [r, g, b, a = "1"] = match[1].split(",").map((part) => part.trim());
    return { rgb: [Number(r), Number(g), Number(b)], alpha: Number(a) };
}

/** APCA-W3 0.0.98G contrast (Lc) for opaque sRGB text on background. */
function apca(text, background) {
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

function medianColor(png) {
    const channels = [[], [], []];
    for (let i = 0; i < png.data.length; i += 4) {
        for (let c = 0; c < 3; c++) channels[c].push(png.data[i + c]);
    }
    return channels.map((values) => {
        values.sort((a, b) => a - b);
        return values[Math.floor(values.length / 2)];
    });
}

/** Lc for every visible text element under `rootSelector`. */
async function measureApca(page, rootSelector, label) {
    const handles = await page.$$(`${rootSelector} [dir="auto"]`);
    const results = [];
    for (const handle of handles) {
        const info = await handle.evaluate((element, controlSelector) => {
            const own = Array.from(element.childNodes)
                .filter((node) => node.nodeType === Node.TEXT_NODE)
                .map((node) => node.textContent)
                .join("")
                .trim();
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            let opacity = 1;
            for (let node = element; node; node = node.parentElement) {
                opacity *= Number(getComputedStyle(node).opacity);
            }
            const insideNav = Boolean(
                element.closest('[data-testid="floating-bottom-nav"]'),
            );
            // Lc 30 only when the nearest control is disabled (lib.mjs).
            const control = element.closest(controlSelector);
            const disabled = Boolean(
                control &&
                    (control.disabled === true ||
                        control.getAttribute("aria-disabled") === "true"),
            );
            return {
                text: own,
                color: style.color,
                fontSize: Number.parseFloat(style.fontSize),
                visible:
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
                insideNav,
                disabled,
            };
        }, APCA_CONTROL_SELECTOR);
        if (!info.text || !info.visible || info.insideNav) continue;
        // Classic Light glass cards carry the accepted Lc 55 floor
        // (lib.mjs); the sub-page backdrop exception never applies on Home.
        info.surfaceException = await lightSurfaceException(handle);
        const foreground = hexToRgb(info.color);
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
        const background = medianColor(
            PNG.sync.read(await page.screenshot({ clip })),
        );
        await handle.evaluate((element) => {
            element.style.color = element.dataset.apcaColor ?? "";
        });
        const lc = Math.abs(apca(foreground.rgb, background));
        const requirement = apcaRequirementFields(info);
        const { required } = requirement;
        const entry = {
            state: label,
            text: info.text.slice(0, 48),
            fontSize: info.fontSize,
            color: info.color,
            background: `rgb(${background.join(", ")})`,
            lc: Math.round(lc * 10) / 10,
            ...requirement,
        };
        results.push(entry);
        report.apca.push(entry);
        assert.equal(
            foreground.alpha,
            1,
            `${label}: text colour must be opaque (${info.text})`,
        );
        assert(
            info.opacity > 0.999,
            `${label}: no opacity on text (${info.text}: ${info.opacity})`,
        );
        assert(
            lc >= required,
            `${label}: APCA Lc ${lc.toFixed(1)} < ${required} for “${info.text}” ${info.color} on ${entry.background}`,
        );
    }
    assert(results.length > 0, `${label}: no text measured`);
    report.apcaMin.push({ state: label, ...summarizeApca(results) });
    return results;
}

async function labPage(
    browser,
    { width, height = 844, skin, reduced = true, params },
) {
    const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: reduced ? "reduce" : "no-preference",
        serviceWorkers: "block",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(
        labUrl({
            scenario: "home-states",
            viewport: "fit",
            chrome: "0",
            skin,
            ...params,
        }),
    );
    // `play=1` runs live motion, so the lab never reports a settled frame.
    if (params.play !== "1") await page.waitForSelector(READY_SELECTOR);
    await page.getByTestId("home-lab").waitFor();
    await page.getByTestId("home-station-switch").waitFor();
    return { page, context, errors };
}

/** Figma `Orbs` geometry (homeOrbGeometry.ts): diameters and centre offsets. */
const ORB_SPEC = {
    "orb-primary": { diameter: 175.75, dx: 157.875 - 146.355 - 5.64 },
    "home-orb-left": { diameter: 73, dx: 36.5 - 146.355 - 5.64 },
    "home-orb-pool": { diameter: 53.11, dx: 266.16 - 146.355 - 5.64 },
};

/** Orb composition present with Figma sizes, centred in the 600 clamp. */
async function assertOrbComposition(page, { width, cloud, label }) {
    const expected = ["orb-primary", "home-orb-pool"];
    if (cloud) expected.splice(1, 0, "home-orb-left");
    assert.equal(
        await page.getByTestId("home-orb-left").count(),
        cloud ? 1 : 0,
        `${label}: Cloud orb only when Cloud is owned`,
    );
    // Home content is the 600 clamp centred in the window.
    const contentCentre = width / 2;
    const boxes = {};
    for (const id of expected) {
        const box = await page.getByTestId(id).boundingBox();
        assert(box, `${label}: ${id} rendered`);
        const spec = ORB_SPEC[id];
        assert(
            Math.abs(box.width - spec.diameter) <= 1.5 &&
                Math.abs(box.height - spec.diameter) <= 1.5,
            `${label}: ${id} is ${spec.diameter}px (got ${box.width}×${box.height})`,
        );
        assert(
            Math.abs(box.x + box.width / 2 - (contentCentre + spec.dx)) <= 1.5,
            `${label}: ${id} horizontal position follows Figma`,
        );
        boxes[id] = box;
    }
    const header = await page.getByTestId("home-header").boundingBox();
    const centre = boxes["orb-primary"];
    // 34 below the header + (114.85 − 87.875) inside the composition.
    assert(
        Math.abs(centre.y - (header.y + header.height + 34 + 26.975)) <= 2,
        `${label}: centre orb sits below the header as in Figma`,
    );
    // The retired orb hint stays gone (exact, case-sensitive: the This
    // Device card's “Tap to turn on” is its 2026-10-28 replacement).
    assert.equal(
        await page.getByText("Tap to Turn On", { exact: true }).count(),
        0,
        `${label}: no retired “Tap to Turn On” orb hint`,
    );
    // The orb scene is a fixed layer outside the cards'
    // scroll view, and the only containers that clip it span the whole
    // viewport width and start above the header, so the glow (52px beyond
    // each rim) continues under the header and is cut only at screen edges.
    const clip = await page.evaluate(() => {
        const scene = document.querySelector('[data-testid="home-orbs"]');
        const layer = document.querySelector('[data-testid="home-orb-layer"]');
        const header = document
            .querySelector('[data-testid="home-header"]')
            .getBoundingClientRect();
        const out = {
            inScroll: false,
            clippedBy: layer?.contains(scene) ? null : "no fixed orb layer",
        };
        for (let node = scene?.parentElement; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (["auto", "scroll"].includes(style.overflowY))
                out.inScroll = true;
            if (style.overflowX === "visible" && style.overflowY === "visible")
                continue;
            const box = node.getBoundingClientRect();
            if (
                box.left > 0.5 ||
                box.right < window.innerWidth - 0.5 ||
                box.top > header.top + 0.5
            )
                out.clippedBy ??= `${node.dataset.testid ?? node.tagName} ${Math.round(box.left)},${Math.round(box.top)}–${Math.round(box.right)}`;
        }
        return out;
    });
    assert.deepEqual(
        clip,
        { inScroll: false, clippedBy: null },
        `${label}: orb scene is fixed and clipped only at the screen edges`,
    );
    report.orbs.push({ state: label, boxes });
    return boxes;
}

/**
 * Connection lights (restored from 2.5): one 2.5 flying light per connected peer at each orb, clamped
 * to 12, in place of the earlier orbiting peer marks. Lab stills pin the light
 * clock, so per-orb counts and which lights are visible are deterministic.
 */
async function assertOrbLights(page, expected, label) {
    const lights = await page.evaluate((ids) => {
        const result = {};
        for (const id of ids) {
            const nodes = Array.from(
                document.querySelectorAll(`[data-testid^="${id}-light-"]`),
            );
            result[id] = {
                count: nodes.length,
                visible: nodes.filter(
                    (node) => Number(getComputedStyle(node).opacity) > 0.5,
                ).length,
            };
        }
        result.marks = document.querySelectorAll(
            '[data-testid$="-marks"]',
        ).length;
        return result;
    }, Object.keys(expected));
    for (const [id, count] of Object.entries(expected)) {
        assert.equal(
            lights[id].count,
            count,
            `${label}: ${id} draws ${count} connection lights (got ${lights[id].count})`,
        );
        if (count > 0)
            assert(
                lights[id].visible > 0,
                `${label}: ${id} shows at least one of its lights`,
            );
    }
    assert.equal(lights.marks, 0, `${label}: no orbiting peer marks`);
    report.lights.push({ state: label, lights });
    return lights;
}

/** Each light's transform, to tell flying lights from still ones. */
async function lightTransforms(page) {
    return page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid*="-light-"]')).map(
            (node) => getComputedStyle(node).transform,
        ),
    );
}

/** Global Personal Pairing card: numbers, label and its feed slot. */
async function assertPersonalPairingCard(page, { label, text, announce }) {
    const card = page.getByTestId("home-personal-pairing");
    await card.waitFor();
    assert.match(
        (await page.getByTestId("home-personal-pairing-total").innerText())
            .replace(/\s+/g, " ")
            .trim(),
        text,
        `${label}: Personal Pairing n / m`,
    );
    assert.equal(await card.getAttribute("aria-label"), announce);
    assert.equal(await card.getAttribute("role"), "button");
    const box = await card.boundingBox();
    const device = await page
        .getByTestId("home-card-this-device")
        .boundingBox();
    assert(
        box.y + box.height <= device.y,
        `${label}: Personal Pairing card above This Device`,
    );
    if ((await page.getByTestId("home-cards").count()) > 0) {
        const top = await page.getByTestId("home-cards").boundingBox();
        assert(
            top.y + top.height <= box.y,
            `${label}: Personal Pairing card below the Home card`,
        );
    }
}

/** Press and hold the LIVE switch with the pointer for `ms`. */
async function holdSwitch(page, ms, label = null) {
    const box = await page.getByTestId("home-station-switch").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(Math.min(ms, 200));
    if (label) {
        // The hold fill covers the LIVE pill itself (behind its label and
        // track), clear of the PP button, and grows from the leading edge.
        const fill = await page
            .getByTestId("home-station-switch-hold")
            .boundingBox();
        const pill = await page
            .getByTestId("home-station-switch-track")
            .evaluate((track) => {
                const r = track.parentElement.getBoundingClientRect();
                return {
                    top: r.top,
                    bottom: r.bottom,
                    left: r.left,
                    right: r.right,
                };
            });
        const pp = await page.getByTestId("home-pairing-button").boundingBox();
        assert(
            Math.abs(fill.y - pill.top) <= 1.5 &&
                Math.abs(fill.y + fill.height - pill.bottom) <= 1.5 &&
                Math.abs(fill.x - pill.left) <= 1.5 &&
                Math.abs(fill.x + fill.width - pill.right) <= 1.5,
            `${label}: hold fill covers the pill (fill ${fill.x},${fill.y} ${fill.width}×${fill.height}, pill ${JSON.stringify(pill)})`,
        );
        assert(
            fill.x + fill.width <= pp.x || fill.x >= pp.x + pp.width,
            `${label}: hold fill clear of the PP button`,
        );
        const grown = await page
            .getByTestId("home-station-switch-hold")
            .evaluate((element) => {
                const inner = element.firstElementChild.getBoundingClientRect();
                const outer = element.getBoundingClientRect();
                return {
                    fraction: inner.width / outer.width,
                    fromLeft: Math.abs(inner.left - outer.left) < 1,
                };
            });
        assert(grown.fromLeft, `${label}: hold fill grows from the left`);
        assert(
            grown.fraction > 0,
            `${label}: hold fill visible while held (${grown.fraction})`,
        );
    }
    await page.waitForTimeout(Math.max(0, ms - 200));
    await page.mouse.up();
    await page.waitForTimeout(150);
}

/**
 * Web's Home Cloud cards are not dismissible: no X, and the title spans the
 * card with no space reserved for one.
 */
async function assertUndismissibleCloudCard(page, cardTestID, label) {
    const card = page.getByTestId(cardTestID);
    await card.waitFor();
    assert.equal(
        await page.getByTestId("dismiss-hosted-promotion").count(),
        0,
        `${label}: web Cloud card has no X`,
    );
    const titlePadding = await card
        .getByRole("heading")
        .evaluate((node) => getComputedStyle(node).paddingRight);
    assert.equal(titlePadding, "0px", `${label}: no space reserved for an X`);
}

/**
 * The anchored “Hold to turn off” hint: beside the switch (to its left,
 * centred on it) or above the orb (centred on it), inside the viewport.
 */
async function assertHoldHint(page, { anchor, hint, side, label }) {
    const bubble = page.getByTestId(hint);
    await bubble.waitFor();
    assert.equal(await bubble.innerText(), "Hold to turn off");
    // Wait out the fade-in so the measured box is the placed one.
    await page.waitForTimeout(250);
    const box = await bubble.boundingBox();
    const target =
        side === "left"
            ? await page
                  .getByTestId("home-station-switch-track")
                  .evaluate((track) => {
                      const r = track.parentElement.getBoundingClientRect();
                      return {
                          x: r.left,
                          y: r.top,
                          width: r.width,
                          height: r.height,
                      };
                  })
            : await page.getByTestId(anchor).boundingBox();
    const viewport = page.viewportSize();
    assert(
        box.x >= 0 &&
            box.y >= 0 &&
            box.x + box.width <= viewport.width &&
            box.y + box.height <= viewport.height,
        `${label}: hint inside the viewport (${JSON.stringify(box)})`,
    );
    if (side === "left") {
        assert(
            box.x + box.width <= target.x,
            `${label}: hint left of the switch (hint ends ${box.x + box.width}, pill starts ${target.x})`,
        );
        assert(
            Math.abs(box.y + box.height / 2 - (target.y + target.height / 2)) <=
                1.5,
            `${label}: hint centred on the switch`,
        );
    } else {
        assert(
            box.y + box.height <= target.y,
            `${label}: hint above the orb (hint ends ${box.y + box.height}, orb top ${target.y})`,
        );
        assert(
            Math.abs(box.x + box.width / 2 - (target.x + target.width / 2)) <=
                1.5,
            `${label}: hint centred over the orb`,
        );
    }
    return box;
}

/** Hold the main orb with the pointer for `ms`; returns the ring's fill mid-hold. */
async function holdOrb(page, ms) {
    const orb = await page.getByTestId("orb-primary").boundingBox();
    await page.mouse.move(orb.x + orb.width / 2, orb.y + orb.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(Math.min(ms, 450));
    const ring = await ringFill(page);
    await page.waitForTimeout(Math.max(0, ms - 450));
    await page.mouse.up();
    await page.waitForTimeout(150);
    return ring;
}

/** The orb hold ring: shown, and how full (0–1, from its dash offset). */
async function ringFill(page) {
    return page.getByTestId("orb-primary-hold-ring").evaluate((ring) => {
        const circle =
            ring.querySelector('[data-testid="orb-primary-hold-progress"]') ??
            ring.querySelectorAll("circle")[1];
        const r = Number(circle.getAttribute("r"));
        const offset = Number(circle.getAttribute("stroke-dashoffset") ?? 0);
        return {
            visible: Number(getComputedStyle(ring).opacity) > 0,
            fill: 1 - offset / (2 * Math.PI * r),
        };
    });
}

async function openModalCount(page) {
    return page.locator('[aria-modal="true"], [role="dialog"]').count();
}

async function orbLabel(page, id) {
    return page.getByTestId(id).getAttribute("aria-label");
}

async function switchChecked(page) {
    return page.getByTestId("home-station-switch").getAttribute("aria-checked");
}

const browser = await launchGuardedChromium();
try {
    // --- Lab state matrix: widths × skins --------------------------------
    for (const width of WIDTHS) {
        for (const skin of SKINS) {
            const tag = `${width}-${skin}`;
            // Default: station OFF, dim orb, This Device 0/configured, no Cloud,
            // Set up card without an X, nav present.
            const off = await labPage(browser, { width, skin, params: {} });
            const { page } = off;
            assert.equal(await switchChecked(page), "false");
            await page.getByText("OFF", { exact: true }).waitFor();
            assert.equal(await page.getByTestId("home-card-cloud").count(), 0);
            assert.equal(await page.getByTestId("home-stats-sync").count(), 0);
            await assertUndismissibleCloudCard(
                page,
                "home-hosted-promotion",
                `promotion-${tag}`,
            );
            await page.getByTestId("floating-bottom-nav").waitFor();
            // Global Personal Pairing card: only with
            // personal peers connected, so none while the station is off.
            assert.equal(
                await page.getByTestId("home-personal-pairing").count(),
                0,
                "No Personal Pairing card with 0 personal peers",
            );
            const header = await page.getByTestId("home-header").boundingBox();
            const logo = await page.getByTestId("home-logo").boundingBox();
            // The lab stage sits 1px below the page top; measure within it.
            const stage = await page.getByTestId("home-lab").boundingBox();
            assert.equal(Math.round(header.height), 56);
            assert.equal(Math.round(header.y - stage.y), 8);
            assert.equal(Math.round(logo.width), 106);
            assert.equal(Math.round(logo.height), 24);
            assert(header.width <= 600.5, "600 clamp");
            assert(
                Math.abs(header.x + header.width / 2 - width / 2) <= 1,
                "Header centred within the 600 clamp",
            );
            // Home feed: the Cloud CTA takes the top slot
            // right below the orb stage, This Device follows 12 below it.
            const cards = await page.getByTestId("home-cards").boundingBox();
            const stageBox = await page
                .getByTestId("home-orb-stage")
                .boundingBox();
            const device = await page
                .getByTestId("home-card-this-device")
                .boundingBox();
            assert(
                Math.abs(cards.y - (stageBox.y + stageBox.height)) <= 1,
                `${tag}: Home card at the top of the feed (card ${cards.y}, stage end ${stageBox.y + stageBox.height})`,
            );
            const cardsGap = Math.round(device.y - (cards.y + cards.height));
            assert.equal(cardsGap, 12, `${tag}: This Device 12 below it`);
            report.geometry.push({
                state: `lab-off-${tag}`,
                header,
                logo,
                cardsGap,
            });
            await assertOrbComposition(page, {
                width,
                cloud: false,
                label: `lab-off-${tag}`,
            });
            await assertOrbLights(
                page,
                { "orb-primary": 0, "home-orb-pool": 0 },
                `lab-off-${tag}`,
            );
            // This Device decision: while off, the main
            // orb and the card's “Tap to turn on” (in place of the count)
            // turn the station on; the header switch still toggles.
            assert.equal(
                await orbLabel(page, "orb-primary"),
                "This Device station, off. Tap to turn on.",
            );
            assert.match(await orbLabel(page, "home-orb-pool"), /, off, /);
            // The CTA sits above the cards, so This Device keeps its normal
            // default (open; fewest taps).
            await page.getByTestId("home-this-device-public").waitFor();
            const turnOn = page.getByTestId("home-this-device-turn-on");
            assert.equal(await turnOn.innerText(), "Tap to turn on");
            assert.equal(await turnOn.getAttribute("role"), "button");
            assert.equal(
                await page.getByTestId("home-this-device-total").count(),
                0,
                `${tag}: no count while off`,
            );
            await measureApca(page, '[data-testid="home-lab"]', `off-${tag}`);
            await page.screenshot({ path: join(output, `lab-off-${tag}.png`) });
            // “Tap to turn on”: optimistic LIVE at once, settles on report.
            await turnOn.click();
            assert.equal(await switchChecked(page), "true");
            await page.getByText("LIVE", { exact: true }).waitFor();
            await page.getByTestId("home-this-device-total").waitFor();
            assert.equal(await turnOn.count(), 0, "No turn-on once live");
            // Hold to turn off: a tap while LIVE only
            // hints “Hold to turn off”, beside the switch; a ≥ 1 s hold
            // turns it off.
            await page.getByTestId("home-station-switch").click();
            await page.getByText("Hold to turn off", { exact: true }).waitFor();
            await assertHoldHint(page, {
                hint: "home-station-switch-hint",
                side: "left",
                label: `switch-hint-${tag}`,
            });
            await page.screenshot({
                path: join(output, `lab-switch-hint-${tag}.png`),
            });
            assert.equal(
                await page.getByTestId("toast-message").count(),
                0,
                `${tag}: the hint replaces the bottom toast`,
            );
            await page.waitForTimeout(300);
            assert.equal(await switchChecked(page), "true", "Tap keeps LIVE");
            // Any touch dismisses it.
            await page.mouse.click(
                4,
                Math.round((await page.viewportSize()).height / 2),
            );
            await page
                .getByTestId("home-station-switch-hint")
                .waitFor({ state: "detached" });
            if (width === 390) {
                // Keyboard: a quick Space hints; holding Space turns off.
                await page.getByTestId("home-station-switch").focus();
                await page.keyboard.press("Space");
                await page.waitForTimeout(300);
                assert.equal(await switchChecked(page), "true", "Quick Space");
                await page.keyboard.down("Space");
                await page.waitForTimeout(1300);
                await page.keyboard.up("Space");
                assert.equal(
                    await switchChecked(page),
                    "false",
                    "Held Space turns off",
                );
                await page.getByText("OFF", { exact: true }).waitFor();
                await turnOn.click();
                await page.getByText("LIVE", { exact: true }).waitFor();
            }
            // Early release cancels; the full hold turns off.
            await holdSwitch(page, 400, `hold-${tag}`);
            assert.equal(await switchChecked(page), "true", "Early release");
            await holdSwitch(page, 1300);
            assert.equal(await switchChecked(page), "false");
            await page.getByText("OFF", { exact: true }).waitFor();
            await turnOn.waitFor();
            // The off main orb turns the station on (no modal); its card
            // stays as it is.
            // Click the toggle on its title: “Tap to turn on” (a sibling
            // button over the row) takes the right-hand side while off.
            await page
                .getByTestId("home-card-this-device-toggle")
                .click({ position: { x: 24, y: 28 } });
            await page
                .getByTestId("home-this-device-public")
                .waitFor({ state: "detached" });
            await page.getByTestId("orb-primary").click();
            assert.equal(await switchChecked(page), "true", "Off orb turns on");
            assert.equal(await openModalCount(page), 0, "Orb opens no modal");
            await page.waitForTimeout(500);
            assert.equal(await switchChecked(page), "true");
            await page.getByText("LIVE", { exact: true }).waitFor();
            await page.waitForTimeout(300);
            // Live, the main orb is no toggle: it shines and focuses its card.
            assert.match(
                await orbLabel(page, "orb-primary"),
                /^This Device station, live, \d+ connected\. Shows its card\.$/,
            );
            await page.getByTestId("orb-primary").click();
            // The tap also says how to turn off: above the orb.
            await assertHoldHint(page, {
                anchor: "orb-primary",
                hint: "orb-primary-hint",
                side: "above",
                label: `orb-hint-${tag}`,
            });
            await page.getByTestId("home-this-device-public").waitFor();
            assert.equal(
                await switchChecked(page),
                "true",
                "Live orb no toggle",
            );
            // Orbs follow LIVE: centre and pool bright (600ms, reduced 150ms).
            assert.match(await orbLabel(page, "orb-primary"), /, live, /);
            assert.match(await orbLabel(page, "home-orb-pool"), /, live, /);
            await measureApca(page, '[data-testid="home-lab"]', `on-${tag}`);
            await page.screenshot({ path: join(output, `lab-on-${tag}.png`) });
            // LIVE with 4 personal peers (fixture, cap 5): the Personal
            // Pairing card takes the second feed slot, after the Home card
            // and before This Device.
            await assertPersonalPairingCard(page, {
                label: `on-${tag}`,
                text: /^4\s*\/\s*5$/,
                announce:
                    "Personal Pairing: 4 of 5 personal connections across your stations. Opens Personal Pairing.",
            });
            // Without Cloud the pool orb focuses This Device's PERSONAL tile.
            assert.match(
                await orbLabel(page, "home-orb-pool"),
                /Shows the This Device card\.$/,
            );
            // This Device is open (the orb tap above opened it); the pool
            // orb keeps it open, emphasised; the Home card stays above it in
            // the feed, never overlapping.
            await page.getByTestId("home-orb-pool").click();
            await page
                .getByTestId("home-this-device-personal-emphasis")
                .waitFor();
            await page.waitForTimeout(400);
            const expandedCards = await page
                .getByTestId("home-card-this-device")
                .boundingBox();
            const topCard = await page.getByTestId("home-cards").boundingBox();
            assert(
                topCard.y + topCard.height + 11.5 <= expandedCards.y,
                `${tag}: Home card above the open station card (card end ${topCard.y + topCard.height}, This Device ${expandedCards.y})`,
            );
            report.geometry.push({
                state: `lab-on-expanded-${tag}`,
                stationCards: expandedCards,
                homeCards: topCard,
            });
            await off.context.close();

            // Only the feed scrolls: with This Device's settings open the
            // content overflows; scrolling moves the feed over the fixed
            // orbs (scene and orb buttons stay put; the buttons stay over
            // the orbs); the Home card leads the feed.
            const tall = await labPage(browser, {
                width,
                skin,
                params: {
                    homeStation: "on",
                    homeExpanded: "this-device",
                    homeSettings: "1",
                },
            });
            const boxes = async () => ({
                scene: await tall.page.getByTestId("home-orbs").boundingBox(),
                orb: await tall.page.getByTestId("orb-primary").boundingBox(),
                cards: await tall.page
                    .getByTestId("home-card-this-device")
                    .boundingBox(),
                home: await tall.page.getByTestId("home-cards").boundingBox(),
            });
            const top = await boxes();
            assert(
                top.home.y + top.home.height + 11.5 <= top.cards.y,
                `${tag}: tall Home card in flow above the cards`,
            );
            await tall.page.mouse.move(width / 2, 600);
            await tall.page.mouse.wheel(0, 160);
            await tall.page.waitForTimeout(400);
            const scrolled = await boxes();
            const moved = top.cards.y - scrolled.cards.y;
            assert(moved > 100, `${tag}: cards scroll (moved ${moved})`);
            assert(
                Math.abs(scrolled.home.y - (top.home.y - moved)) <= 1,
                `${tag}: Home card scrolls with the feed`,
            );
            for (const key of ["scene", "orb"])
                assert(
                    Math.abs(scrolled[key].y - top[key].y) <= 0.5 &&
                        Math.abs(scrolled[key].x - top[key].x) <= 0.5,
                    `${tag}: ${key} fixed while the cards scroll (${top[key].y} → ${scrolled[key].y})`,
                );
            // Where a feed card now covers the centre orb, a tap hits it.
            const hit = await tall.page.evaluate(
                ({ x, y }) =>
                    document
                        .elementFromPoint(x, y)
                        ?.closest('[data-testid="home-feed"]') != null,
                {
                    x: scrolled.orb.x + scrolled.orb.width / 2,
                    y: Math.max(
                        scrolled.home.y + 8,
                        scrolled.orb.y + scrolled.orb.height - 8,
                    ),
                },
            );
            assert(hit, `${tag}: a card over an orb takes the tap`);
            // Card text over the orbs (seen through the card glass).
            await measureApca(
                tall.page,
                '[data-testid="home-feed"]',
                `tall-scrolled-${tag}`,
            );
            await tall.page.screenshot({
                path: join(output, `lab-tall-scrolled-${tag}.png`),
            });
            report.geometry.push({ state: `lab-tall-${tag}`, top, scrolled });
            await tall.context.close();

            // Native start failure report: immediate rollback + explanatory toast,
            // well before the 1.5s lab deadline backstop.
            const failure = await labPage(browser, {
                width,
                skin,
                params: { homeFailure: "native" },
            });
            await failure.page.getByTestId("home-station-switch").click();
            const clickedAt = Date.now();
            assert.equal(await switchChecked(failure.page), "true");
            await failure.page
                .getByText("Your station couldn’t turn on. Try again.")
                .waitFor({ timeout: 4000 });
            assert.equal(await switchChecked(failure.page), "false");
            assert(
                Date.now() - clickedAt < 1400,
                "Native failure rolls back before the deadline",
            );
            await failure.page.screenshot({
                path: join(output, `lab-failure-rollback-${tag}.png`),
            });
            await failure.context.close();

            // Cloud owned: fixed 198 capacity, one card open at a time, no Home card.
            const cloud = await labPage(browser, {
                width,
                skin,
                height: 1100,
                params: {
                    homeStation: "on",
                    homeCloud: "owned",
                    homeSettings: "1",
                },
            });
            await cloud.page.getByTestId("home-card-cloud").waitFor();
            // This Device 4 / 5 + Cloud 35 / 99 personal (no Home card here).
            await assertPersonalPairingCard(cloud.page, {
                label: `cloud-${tag}`,
                text: /^39\s*\/\s*104$/,
                announce:
                    "Personal Pairing: 39 of 104 personal connections across your stations. Opens Personal Pairing.",
            });
            assert.equal(await cloud.page.getByTestId("home-cards").count(), 0);
            await assertOrbComposition(cloud.page, {
                width,
                cloud: true,
                label: `lab-cloud-${tag}`,
            });
            assert.equal(
                await orbLabel(cloud.page, "home-orb-left"),
                "Cloud station, live, 87 connected. Shows its card.",
            );
            assert.equal(
                await orbLabel(cloud.page, "orb-primary"),
                "This Device station, live, 22 connected. Shows its card.",
            );
            // Pool → the station with the most personal peers: Cloud 35 vs This Device 4.
            assert.equal(
                await orbLabel(cloud.page, "home-orb-pool"),
                "Personal sharing, live, 39 personal connected. Shows the Cloud card.",
            );
            // One light per peer, clamped to 12: This Device 22, Cloud 87,
            // personal peers of both stations 39 (4 + 35) at the pool.
            await assertOrbLights(
                cloud.page,
                {
                    "orb-primary": 12,
                    "home-orb-left": 12,
                    "home-orb-pool": 12,
                },
                `lab-cloud-${tag}`,
            );
            assert.match(
                await cloud.page.getByTestId("home-cloud-total").innerText(),
                /87\s*\/\s*198/,
            );
            assert.match(
                await cloud.page
                    .getByTestId("home-this-device-public")
                    .innerText(),
                /18\s*\/\s*25/,
            );
            assert.match(
                await cloud.page
                    .getByTestId("home-this-device-personal")
                    .innerText(),
                /4\s*\/\s*5/,
            );
            assert.match(
                await cloud.page
                    .getByTestId("home-bandwidth-helper")
                    .innerText(),
                /about 60 MB\/s/,
                "(25 + 5) × 2 MB/s",
            );
            await measureApca(
                cloud.page,
                '[data-testid="home-lab"]',
                `on-cloud-settings-${tag}`,
            );
            await cloud.page.screenshot({
                path: join(output, `lab-on-cloud-settings-${tag}.png`),
            });
            // Cloud orb tap focuses the Cloud card: expands it, collapses
            // This Device (single open card), no modal.
            await cloud.page.getByTestId("home-orb-left").click();
            await cloud.page.getByTestId("home-cloud-public").waitFor();
            await cloud.page
                .getByTestId("home-this-device-public")
                .waitFor({ state: "detached" });
            assert.equal(await openModalCount(cloud.page), 0);
            await cloud.page
                .getByText(/fixed limit of 99 public and 99 personal/)
                .waitFor();
            assert.equal(
                await cloud.page.getByTestId("home-public-peers").count(),
                0,
            );
            await measureApca(
                cloud.page,
                '[data-testid="home-lab"]',
                `cloud-expanded-${tag}`,
            );
            await cloud.page.screenshot({
                path: join(output, `lab-cloud-expanded-${tag}.png`),
            });
            // Centre orb → This Device again; pool orb → the Cloud card (more
            // personal peers) with its PERSONAL tile emphasised.
            await cloud.page.getByTestId("orb-primary").click();
            await cloud.page.getByTestId("home-this-device-public").waitFor();
            await cloud.page
                .getByTestId("home-cloud-public")
                .waitFor({ state: "detached" });
            await cloud.page.getByTestId("home-orb-pool").click();
            await cloud.page
                .getByTestId("home-cloud-personal-emphasis")
                .waitFor();
            await cloud.page
                .getByTestId("home-this-device-public")
                .waitFor({ state: "detached" });
            await cloud.page.screenshot({
                path: join(output, `lab-pool-focus-${tag}.png`),
            });
            await cloud.page
                .getByTestId("home-cloud-personal-emphasis")
                .waitFor({ state: "detached", timeout: 4000 });
            await cloud.context.close();

            // The real StatsSyncStatusRow is the expanded Cloud card's foot
            // caption: inside the card, after the
            // PUBLIC/PERSONAL tiles, nothing under the feed. Text is solid in
            // both states (APCA ≥ 75 on the card surface, no text opacity);
            // while syncing only the dot pulses. `tall`: the same Home in a
            // 640px-high viewport, where the feed scrolls; at Home's end the
            // caption still settles clear of the nav.
            for (const { sync, tall } of [
                { sync: "updated", tall: false },
                { sync: "syncing", tall: false },
                { sync: "updated", tall: true },
            ]) {
                const row = await labPage(browser, {
                    width,
                    ...(tall ? { height: 640 } : {}),
                    skin,
                    reduced: false,
                    params: {
                        homeStation: "on",
                        homeCloud: "owned",
                        homeExpanded: "cloud",
                        homeSync: sync,
                    },
                });
                const label = `sync-row-${sync}${tall ? "-tall" : ""}-${tag}`;
                const rowLocator = row.page.getByTestId("home-stats-sync");
                assert.equal(
                    await rowLocator.count(),
                    1,
                    `${label}: one sync caption`,
                );
                assert.equal(
                    await row.page
                        .getByTestId("home-card-cloud")
                        .getByTestId("home-stats-sync")
                        .count(),
                    1,
                    `${label}: the caption is inside the Cloud card`,
                );
                // Scroll Home to its end: the Cloud card is the last scroll
                // content, so this is where the caption settles nearest the nav.
                await rowLocator.evaluate((element) => {
                    for (let node = element; node; node = node.parentElement) {
                        const { overflowY } = getComputedStyle(node);
                        if (
                            ["auto", "scroll"].includes(overflowY) &&
                            node.scrollHeight > node.clientHeight
                        ) {
                            node.scrollTop = node.scrollHeight;
                            return;
                        }
                    }
                });
                await row.page.waitForTimeout(400);
                const rowBox = await rowLocator.boundingBox();
                const cardBox = await row.page
                    .getByTestId("home-card-cloud")
                    .boundingBox();
                const personalBox = await row.page
                    .getByTestId("home-cloud-personal")
                    .boundingBox();
                const navBox = await row.page
                    .getByTestId("floating-bottom-nav")
                    .boundingBox();
                assert(
                    rowBox && cardBox && personalBox && navBox,
                    `${label}: caption, Cloud card, tiles and nav rendered`,
                );
                assert(
                    rowBox.y >= personalBox.y + personalBox.height &&
                        rowBox.y + rowBox.height <=
                            cardBox.y + cardBox.height &&
                        rowBox.x >= cardBox.x &&
                        rowBox.x + rowBox.width <= cardBox.x + cardBox.width,
                    `${label}: caption under the tiles, within the card (row ${JSON.stringify(rowBox)}, card ${JSON.stringify(cardBox)})`,
                );
                assert(
                    rowBox.y + rowBox.height <= navBox.y,
                    `${label}: caption clear of the bottom nav (row bottom ${rowBox.y + rowBox.height}, nav ${navBox.y})`,
                );
                report.geometry.push({
                    state: label,
                    row: rowBox,
                    card: cardBox,
                    nav: navBox,
                });
                assert.match(
                    await row.page
                        .getByTestId("home-stats-sync-updated")
                        .innerText(),
                    /^Updated /,
                    `${label}: Updated text`,
                );
                assert.equal(
                    await row.page
                        .getByTestId("home-stats-sync-syncing")
                        .count(),
                    sync === "syncing" ? 1 : 0,
                    `${label}: Syncing text only while syncing`,
                );
                assert.equal(
                    await row.page.getByTestId("home-stats-sync-dot").count(),
                    sync === "syncing" ? 1 : 0,
                    `${label}: activity dot only while syncing`,
                );
                // Sample across the pulse period: the text never fades.
                for (const delay of [0, 300, 600]) {
                    await row.page.waitForTimeout(delay ? 300 : 0);
                    const entries = await measureApca(
                        row.page,
                        '[data-testid="home-stats-sync"]',
                        `${label}-${delay}ms`,
                    );
                    assert.equal(
                        entries.length,
                        sync === "syncing" ? 2 : 1,
                        `${label}: every row text measured`,
                    );
                    report.syncRow.push(
                        ...entries.map((entry) => ({
                            sync,
                            tall,
                            width,
                            skin,
                            ...entry,
                        })),
                    );
                }
                await row.page.screenshot({
                    path: join(output, `lab-${label}.png`),
                });
                assert.deepEqual(row.errors, [], `${label}: no page errors`);
                await row.context.close();
            }

            // Collapsed Cloud card: one row, no caption, and nothing under
            // the feed either.
            {
                const collapsed = await labPage(browser, {
                    width,
                    skin,
                    params: {
                        homeStation: "on",
                        homeCloud: "owned",
                        homeExpanded: "none",
                    },
                });
                await collapsed.page.getByTestId("home-card-cloud").waitFor();
                assert.equal(
                    await collapsed.page.getByTestId("home-stats-sync").count(),
                    0,
                    `collapsed-cloud-${tag}: no sync caption`,
                );
                await collapsed.context.close();
            }

            // Signed out with Cloud history: Primary Sign in card that says
            // why it appears, without an X on web; no Cloud card.
            const signedOut = await labPage(browser, {
                width,
                skin,
                params: { homeCloud: "signed-out" },
            });
            await signedOut.page.getByTestId("home-cloud-sign-in").waitFor();
            await signedOut.page
                .getByText("Sign in to Conduit Cloud")
                .waitFor();
            await signedOut.page
                .getByText("You were signed in on this device before.", {
                    exact: true,
                })
                .waitFor();
            await assertUndismissibleCloudCard(
                signedOut.page,
                "home-cloud-sign-in",
                `signed-out-${tag}`,
            );
            assert.equal(
                await signedOut.page.getByTestId("home-card-cloud").count(),
                0,
            );
            assert.equal(
                await signedOut.page.getByTestId("home-stats-sync").count(),
                0,
                "signed out: no sync caption",
            );
            await measureApca(
                signedOut.page,
                '[data-testid="home-lab"]',
                `signed-out-${tag}`,
            );
            await signedOut.page.screenshot({
                path: join(output, `lab-signed-out-${tag}.png`),
            });
            await signedOut.context.close();

            // A stored dismissal (from native, or saved before web's cards
            // lost the X) is ignored on web: both cards still show, no X.
            for (const [cardTestID, params] of [
                ["home-hosted-promotion", { homePromotion: "dismissed" }],
                [
                    "home-cloud-sign-in",
                    { homePromotion: "dismissed", homeCloud: "signed-out" },
                ],
            ]) {
                const dismissed = await labPage(browser, {
                    width,
                    skin,
                    params,
                });
                await assertUndismissibleCloudCard(
                    dismissed.page,
                    cardTestID,
                    `stored-dismissal-${cardTestID}-${tag}`,
                );
                await dismissed.page.screenshot({
                    path: join(
                        output,
                        `lab-stored-dismissal-${cardTestID}-${tag}.png`,
                    ),
                });
                await dismissed.context.close();
            }

            // Pairing modal: centred, copy toast above the modal, Escape closes
            // and focus returns to the PP button.
            const pairing = await labPage(browser, { width, skin, params: {} });
            await pairing.page.getByTestId("home-pairing-button").click();
            const modal = pairing.page.getByTestId("pairing-modal");
            await modal.waitFor();
            await pairing.page.waitForTimeout(400);
            const panel = await modal.boundingBox();
            assert(panel.width <= 400.5, "Modal max width 400 on web");
            assert(
                Math.abs(panel.x + panel.width / 2 - width / 2) <= 1.5,
                "Modal centred horizontally",
            );
            assert(
                Math.abs(panel.y + panel.height / 2 - 844 / 2) <= 2,
                "Modal centred vertically",
            );
            await pairing.page.getByTestId("pairing-modal-copy").click();
            const toast = pairing.page.getByText("Pairing link copied");
            await toast.waitFor();
            const toastBox = await toast.boundingBox();
            const topmostIsToast = await pairing.page.evaluate(
                ({ x, y }) =>
                    document
                        .elementFromPoint(x, y)
                        ?.textContent?.includes("Pairing link copied") ?? false,
                {
                    x: toastBox.x + toastBox.width / 2,
                    y: toastBox.y + toastBox.height / 2,
                },
            );
            assert(topmostIsToast, "Toast renders above the modal");
            await measureApca(
                pairing.page,
                '[data-testid="pairing-modal"]',
                `pairing-modal-${tag}`,
            );
            await pairing.page.screenshot({
                path: join(output, `lab-pairing-modal-${tag}.png`),
            });
            await pairing.page.keyboard.press("Escape");
            await modal.waitFor({ state: "detached" });
            assert.equal(
                await pairing.page.evaluate(
                    () => document.activeElement?.dataset?.testid ?? null,
                ),
                "home-pairing-button",
                "Focus returns to the PP button",
            );
            await pairing.context.close();
            report.states.push({ tag, ok: true });
        }
    }

    // --- Slider release → restart confirmation → cancel/confirm (390, light).
    {
        const { page, context } = await labPage(browser, {
            width: 390,
            height: 1100,
            skin: "current",
            params: {
                homeStation: "on",
                homeSettings: "1",
                homeExpanded: "this-device",
            },
        });
        const value = page.getByTestId("home-public-peers-value");
        assert.equal(await value.innerText(), "Up to 25");
        const track = await page
            .getByTestId("home-public-peers-track")
            .boundingBox();
        const y = track.y + track.height / 2;
        await page.mouse.move(track.x + track.width - 10, y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step++)
            await page.mouse.move(track.x + track.width - 10 - step * 15, y);
        const preview = await value.innerText();
        assert.notEqual(preview, "Up to 25", "Live preview while dragging");
        await page.mouse.up();
        const confirm = page.getByTestId("runtime-settings-confirm");
        await confirm.waitFor();
        await page.waitForTimeout(400);
        await page.screenshot({
            path: join(output, "lab-restart-confirmation-390-current.png"),
        });
        await page.getByTestId("runtime-settings-cancel").click();
        await confirm.waitFor({ state: "detached" });
        assert.equal(await value.innerText(), "Up to 25", "Cancel restores");
        await page.mouse.move(track.x + track.width - 10, y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step++)
            await page.mouse.move(track.x + track.width - 10 - step * 15, y);
        await page.mouse.up();
        const applied = await value.innerText();
        await confirm.waitFor();
        await confirm.click();
        await confirm.waitFor({ state: "detached", timeout: 5000 });
        assert.equal(await value.innerText(), applied, "Confirm keeps value");
        report.states.push({ tag: "slider-confirm-cancel", applied, preview });
        await context.close();
    }

    // --- running with zero connected peers → release applies with no
    // restart prompt (the owner only asks when peers are connected).
    {
        const { page, context } = await labPage(browser, {
            width: 390,
            height: 1100,
            skin: "current",
            params: {
                homeStation: "on",
                homeSettings: "1",
                homePeers: "0",
                homeExpanded: "this-device",
            },
        });
        const value = page.getByTestId("home-public-peers-value");
        assert.equal(await value.innerText(), "Up to 25");
        const track = await page
            .getByTestId("home-public-peers-track")
            .boundingBox();
        const y = track.y + track.height / 2;
        await page.mouse.move(track.x + track.width - 10, y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step++)
            await page.mouse.move(track.x + track.width - 10 - step * 15, y);
        await page.mouse.up();
        await page.waitForTimeout(700);
        assert.equal(
            await page.getByTestId("runtime-settings-confirm").count(),
            0,
            "Zero connected peers: no restart prompt",
        );
        const applied = await value.innerText();
        assert.notEqual(applied, "Up to 25", "Zero peers: release applied");
        await page.screenshot({
            path: join(output, "lab-zero-peers-applied-390-current.png"),
        });
        report.states.push({ tag: "slider-zero-peers-no-prompt", applied });
        await context.close();
    }

    // --- orb tap scrolls the focused card into view (short viewport).
    for (const skin of SKINS) {
        const { page, context } = await labPage(browser, {
            width: 390,
            height: 640,
            skin,
            params: { homeStation: "on", homeCloud: "owned" },
        });
        await page.getByTestId("home-orb-left").click();
        await page.getByTestId("home-cloud-public").waitFor();
        await page.waitForTimeout(700);
        const card = await page.getByTestId("home-card-cloud").boundingBox();
        const nav = await page.getByTestId("floating-bottom-nav").boundingBox();
        const header = await page.getByTestId("home-header").boundingBox();
        assert(
            card.y >= header.y + header.height - 1 &&
                card.y + card.height <= nav.y + 1,
            `${skin}: focused Cloud card scrolled fully into view (${card.y}–${card.y + card.height}, nav ${nav.y})`,
        );
        report.states.push({ tag: `orb-focus-scroll-${skin}`, card, nav });
        await page.screenshot({
            path: join(output, `lab-orb-focus-scroll-390x640-${skin}.png`),
        });
        await context.close();
    }

    // --- Connection lights: n peers → n lights under the
    // cap; they fly (2.5 motion) and hold still under Reduce Motion.
    for (const skin of SKINS) {
        const { page, context } = await labPage(browser, {
            width: 390,
            skin,
            params: { homeStation: "on", homePeers: "3" },
        });
        // 3 peers on This Device (all personal in the fixture): 3 at the
        // centre, the same 3 at the pool; no Cloud, no left orb.
        await assertOrbLights(
            page,
            { "orb-primary": 3, "home-orb-pool": 3 },
            `lights-under-cap-${skin}`,
        );
        await page.screenshot({
            path: join(output, `lab-lights-under-cap-390-${skin}.png`),
            clip: { x: 0, y: 0, width: 390, height: 420 },
        });
        await context.close();
    }
    for (const reduced of [false, true]) {
        const tag = reduced ? "reduced" : "flying";
        const { page, context } = await labPage(browser, {
            width: 390,
            skin: "current",
            reduced,
            params: { homeStation: "on", homeCloud: "owned", play: "1" },
        });
        await page.getByTestId("orb-primary-light-11").waitFor({
            state: "attached",
        });
        await page.waitForTimeout(1200);
        const before = await lightTransforms(page);
        await page.waitForTimeout(500);
        const after = await lightTransforms(page);
        assert.equal(before.length, 36, `${tag}: 12 lights at each orb`);
        const moved = before.filter((value, index) => value !== after[index]);
        if (reduced)
            assert.equal(
                moved.length,
                0,
                "Reduce Motion: the lights stay (one per peer) but hold still",
            );
        else
            assert(
                moved.length > before.length / 2,
                `Lights fly (${moved.length}/${before.length} moved in 500ms)`,
            );
        await page.screenshot({
            path: join(output, `lab-lights-${tag}-390-current.png`),
            clip: { x: 0, y: 0, width: 390, height: 420 },
        });
        report.states.push({
            tag: `lights-${tag}`,
            moved: moved.length,
            total: before.length,
        });
        await context.close();
    }

    // --- Orb hold: holding the live main orb turns the station off, with a
    // ring filling around it (Reduce Motion: full at once); letting go
    // early keeps it live. The switch and the orb share the hold time.
    for (const skin of SKINS) {
        for (const reduced of [false, true]) {
            const tag = `${skin}-${reduced ? "reduced" : "motion"}`;
            const { page, context } = await labPage(browser, {
                width: 390,
                skin,
                reduced,
                params: { homeStation: "on", homeExpanded: "none" },
            });
            await page.waitForTimeout(400);
            const early = await holdOrb(page, 500);
            assert(early.visible, `${tag}: ring shows while held`);
            if (reduced)
                assert(
                    early.fill > 0.99,
                    `${tag}: Reduce Motion shows the ring full at once (${early.fill})`,
                );
            else
                assert(
                    early.fill > 0.2 && early.fill < 0.8,
                    `${tag}: ring fills over the hold (${early.fill} at ~450ms)`,
                );
            assert.equal(await switchChecked(page), "true", `${tag}: early`);
            assert.equal(
                (await ringFill(page)).visible,
                false,
                `${tag}: ring hidden after release`,
            );
            // Mid-hold evidence.
            const orb = await page.getByTestId("orb-primary").boundingBox();
            await page.mouse.move(
                orb.x + orb.width / 2,
                orb.y + orb.height / 2,
            );
            await page.mouse.down();
            await page.waitForTimeout(550);
            await page.screenshot({
                path: join(output, `lab-orb-hold-${tag}.png`),
                clip: { x: 0, y: 0, width: 390, height: 420 },
            });
            await page.waitForTimeout(800);
            await page.mouse.up();
            await page.waitForTimeout(400);
            assert.equal(
                await switchChecked(page),
                "false",
                `${tag}: full orb hold turns off`,
            );
            assert.equal(
                await orbLabel(page, "orb-primary"),
                "This Device station, off. Tap to turn on.",
                `${tag}: the release after a completed hold doesn't turn it back on`,
            );
            report.states.push({ tag: `orb-hold-${tag}`, early });
            await context.close();
        }
    }

    // --- Waiting for the first peer: “Waiting for people to connect…” on
    // This Device and a slow ripple from the orb (Reduce Motion: a still
    // halo); both go once someone connects.
    for (const skin of SKINS) {
        for (const reduced of [false, true]) {
            const tag = `${skin}-${reduced ? "reduced" : "motion"}`;
            const { page, context } = await labPage(browser, {
                width: 390,
                skin,
                reduced,
                params: { homeStation: "on", homePeers: "0", play: "1" },
            });
            const line = page.getByTestId("home-this-device-waiting");
            await line.waitFor();
            assert.equal(
                await line.innerText(),
                "Waiting for people to connect…",
            );
            const ripple = page.getByTestId("orb-primary-ripple");
            await ripple.waitFor({ state: "attached" });
            const scaleOf = () =>
                ripple.evaluate(
                    (element) => getComputedStyle(element).transform,
                );
            const first = await scaleOf();
            await page.waitForTimeout(600);
            const second = await scaleOf();
            if (reduced) assert.equal(first, second, `${tag}: still halo`);
            else assert.notEqual(first, second, `${tag}: ripple moves`);
            await measureApca(
                page,
                '[data-testid="home-card-this-device"]',
                `waiting-${tag}`,
            );
            await page.screenshot({
                path: join(output, `lab-waiting-${tag}.png`),
            });
            report.states.push({ tag: `waiting-${tag}` });
            await context.close();
        }
        const busy = await labPage(browser, {
            width: 390,
            skin,
            params: { homeStation: "on", homePeers: "3" },
        });
        assert.equal(
            await busy.page.getByTestId("home-this-device-waiting").count(),
            0,
            `${skin}: no waiting line with peers connected`,
        );
        assert.equal(
            await busy.page.getByTestId("orb-primary-ripple").count(),
            0,
            `${skin}: no ripple once the first light flies`,
        );
        await busy.context.close();
    }

    // --- orb motion — 600ms off→live transition and a tap shine
    // (not reduced); Reduce Motion is covered by every other state.
    {
        const { page, context } = await labPage(browser, {
            width: 390,
            skin: "current",
            reduced: false,
            params: { homeCloud: "owned", homeStation: "on" },
        });
        await page.getByTestId("orb-primary").click();
        await page.waitForTimeout(120);
        await page.screenshot({
            path: join(output, "lab-orb-shine-390-current.png"),
        });
        await page.waitForTimeout(800);
        await holdSwitch(page, 1300);
        await page.waitForTimeout(250);
        await page.screenshot({
            path: join(output, "lab-orb-transition-mid-390-current.png"),
        });
        await page.waitForTimeout(800);
        assert.match(await orbLabel(page, "orb-primary"), /, off[.,] /);
        // Cloud stays live, so the pool stays bright.
        assert.match(await orbLabel(page, "home-orb-pool"), /, live, /);
        report.states.push({ tag: "orb-motion" });
        await context.close();
    }

    // --- Next-start hint and Quiet hours schedule summary.
    {
        const { page, context } = await labPage(browser, {
            width: 390,
            height: 1100,
            skin: "current",
            params: {
                homeStation: "on",
                homeSettings: "1",
                homeQuietHours: "1",
                homeExpanded: "this-device",
            },
        });
        const quiet = await page
            .getByTestId("home-quiet-hours-value")
            .innerText();
        assert.notEqual(quiet, "Off", "Quiet hours shows the actual schedule");
        // Device locale/12-24h clock: “22:00–06:30” or “10:00 PM–6:30 AM”.
        assert.match(
            quiet,
            /^(\d{2}:\d{2}–\d{2}:\d{2}|\d{1,2}:\d{2}\s[AP]M–\d{1,2}:\d{2}\s[AP]M)$/,
        );
        await page.screenshot({
            path: join(output, "lab-quiet-hours-390.png"),
        });
        await context.close();
    }

    // --- Deadline backstop, and a late success that reconciles to LIVE.
    {
        const late = await labPage(browser, {
            width: 390,
            skin: "current",
            params: { homeFailure: "late" },
        });
        await late.page.getByTestId("home-station-switch").click();
        await late.page
            .getByText("Your station couldn’t turn on. Try again.")
            .waitFor({ timeout: 4000 });
        assert.equal(await switchChecked(late.page), "false");
        await late.page.waitForFunction(
            () =>
                document
                    .querySelector('[data-testid="home-station-switch"]')
                    ?.getAttribute("aria-checked") === "true",
            undefined,
            { timeout: 4000 },
        );
        await late.page.screenshot({
            path: join(output, "lab-late-success-reconciled-390.png"),
        });
        await late.context.close();
        const stall = await labPage(browser, {
            width: 390,
            skin: "current",
            params: { homeFailure: "stall" },
        });
        await stall.page.getByTestId("home-station-switch").click();
        await stall.page
            .getByText("Your station couldn’t turn on. Try again.")
            .waitFor({ timeout: 4000 });
        assert.equal(await switchChecked(stall.page), "false");
        await stall.context.close();
        report.states.push({ tag: "deadline-backstop-and-late-success" });
    }

    // --- Running with newer saved values, and a storage read failure.
    for (const skin of SKINS) {
        const hint = await labPage(browser, {
            width: 390,
            height: 1100,
            skin,
            params: {
                homeStation: "on",
                homeRunningHint: "1",
                homeExpanded: "this-device",
            },
        });
        await hint.page
            .getByTestId("home-this-device-notice-next-start")
            .waitFor();
        await measureApca(
            hint.page,
            '[data-testid="home-lab"]',
            `next-start-hint-${skin}`,
        );
        await hint.page.screenshot({
            path: join(output, `lab-next-start-hint-390-${skin}.png`),
        });
        await hint.context.close();
        const failed = await labPage(browser, {
            width: 390,
            height: 1100,
            skin,
            params: {
                homeLoadFailed: "1",
                homeSettings: "1",
                homeExpanded: "this-device",
            },
        });
        await failed.page
            .getByTestId("home-this-device-notice-load-failed")
            .waitFor();
        await failed.page.getByTestId("home-this-device-retry").waitFor();
        await measureApca(
            failed.page,
            '[data-testid="home-lab"]',
            `load-failed-${skin}`,
        );
        await failed.page.screenshot({
            path: join(output, `lab-load-failed-390-${skin}.png`),
        });
        await failed.context.close();
    }

    // --- Tall pairing modal: language list open at 320 wide; actions stay pinned.
    for (const skin of SKINS) {
        const { page, context } = await labPage(browser, {
            width: 320,
            height: 640,
            skin,
            params: {},
        });
        await page.getByTestId("home-pairing-button").click();
        const modal = page.getByTestId("pairing-modal");
        await modal.waitFor();
        await page.getByTestId("pairing-modal-language").click();
        await page.getByTestId("pairing-language-vi").waitFor();
        await page.waitForTimeout(300);
        const panel = await modal.boundingBox();
        assert(panel.height <= 640 * 0.8 + 1, "Panel capped at 80% height");
        const content = await page
            .getByTestId("pairing-modal-content")
            .evaluate((element) => {
                const scroller =
                    element.scrollHeight > element.clientHeight
                        ? element
                        : element.firstElementChild;
                return {
                    scrollHeight: scroller.scrollHeight,
                    clientHeight: scroller.clientHeight,
                };
            });
        assert(
            content.scrollHeight > content.clientHeight,
            "Content scrolls inside the panel",
        );
        for (const id of ["pairing-modal-copy", "pairing-modal-share"]) {
            const box = await page.getByTestId(id).boundingBox();
            assert(
                box.y >= panel.y &&
                    box.y + box.height <= panel.y + panel.height + 0.5 &&
                    box.y + box.height <= 640,
                `${id} stays pinned and visible`,
            );
        }
        await page.screenshot({
            path: join(output, `lab-pairing-modal-tall-320-${skin}.png`),
        });
        await context.close();
    }

    // --- Motion: the pairing modal morphs from the PP button (not reduced).
    {
        const { page, context } = await labPage(browser, {
            width: 390,
            skin: "current",
            reduced: false,
            params: {},
        });
        await page.getByTestId("home-pairing-button").click();
        const modal = page.getByTestId("pairing-modal");
        await modal.waitFor();
        await page.waitForTimeout(60);
        const early = await modal.evaluate(
            (element) => getComputedStyle(element).transform,
        );
        await page.waitForTimeout(700);
        const settled = await modal.evaluate(
            (element) => getComputedStyle(element).transform,
        );
        assert.notEqual(early, settled, "Morph animates from the source");
        report.states.push({ tag: "pairing-morph", early, settled });
        await page.getByTestId("pairing-modal-close").click();
        await modal.waitFor({ state: "detached" });
        await context.close();
    }

    // --- Real web Home: header, logo, Home cards, 600 clamp in both skins.
    for (const width of WIDTHS) {
        for (const skin of SKINS) {
            const tag = `${width}-${skin}`;
            const context = await browser.newContext({
                viewport: { width, height: 844 },
                reducedMotion: "reduce",
                serviceWorkers: "block",
            });
            await context.addInitScript((value) => {
                localStorage.setItem("appSkin", value);
            }, skin);
            const page = await context.newPage();
            const errors = [];
            page.on("pageerror", (error) => errors.push(error.message));
            await page.goto(new URL("/", BASE_URL).toString());
            await page.getByTestId("home-header").waitFor();
            await page.getByTestId("orb-primary").waitFor();
            await page.getByTestId("home-hosted-promotion").waitFor();
            // Web has no local station; without Cloud the orbs are dim and
            // decorative (no buttons, nothing to focus).
            await assertOrbComposition(page, {
                width,
                cloud: false,
                label: `web-${tag}`,
            });
            assert.equal(
                await page
                    .locator('[data-testid="orb-primary"][role="button"]')
                    .count(),
                0,
                "Decorative web orb is not a button",
            );
            const screen = await page.getByTestId("home-screen").boundingBox();
            const header = await page.getByTestId("home-header").boundingBox();
            const logo = await page.getByTestId("home-logo").boundingBox();
            const cards = await page.getByTestId("home-cards").boundingBox();
            const stageBox = await page
                .getByTestId("home-orb-stage")
                .boundingBox();
            assert(screen.width <= 600.5, `${tag}: 600 clamp`);
            // The web root sits 1px below the page top (pre-existing); the
            // header is inset (0 on web) + 8 within the Home screen.
            assert.equal(Math.round(header.y - screen.y), 8);
            assert.equal(Math.round(header.height), 56);
            assert.equal(Math.round(logo.width), 106);
            assert.equal(Math.round(logo.height), 24);
            // Home feed: the hosting card is the first feed item.
            assert(
                Math.abs(cards.y - (stageBox.y + stageBox.height)) <= 1,
                `${tag}: Home card at the top of the feed`,
            );
            assert.equal(
                await page.getByTestId("home-station-switch").count(),
                0,
                "Web has no local station switch",
            );
            assert.equal(await page.getByTestId("home-card-cloud").count(), 0);
            assert.equal(
                await page.getByTestId("home-stats-sync").count(),
                0,
                "web Home without Cloud: no sync row under the feed",
            );
            report.geometry.push({
                state: `web-home-${tag}`,
                screen,
                header,
                logo,
            });
            await measureApca(
                page,
                '[data-testid="home-screen"]',
                `web-${tag}`,
            );
            await page.screenshot({
                path: join(output, `web-home-${tag}.png`),
            });
            assert.deepEqual(errors, [], "No uncaught app errors");
            await context.close();
        }
    }

    report.apcaExceptions = summarizeApcaExceptions(report.apca);
    console.log(describeApcaExceptions(report.apcaExceptions));
    const minimum = report.apca.reduce(
        (lowest, entry) =>
            entry.required === 75 && entry.lc < lowest.lc ? entry : lowest,
        { lc: Infinity },
    );
    const syncRowMinimum = report.syncRow.reduce(
        (lowest, entry) => (entry.lc < lowest.lc ? entry : lowest),
        { lc: Infinity },
    );
    writeEvidenceJson(join(output, "home-report.json"), report);
    console.log(
        `Home verified: orbs (Figma geometry, live/off, Cloud orb only when owned, tap → card focus/scroll/PERSONAL emphasis, no modal/toggle/“Tap to Turn On”, connection lights 0 / n / 12 per orb, flying, still under Reduce Motion), lab matrix (off/LIVE/rollback, Cloud owned/absent/signed-out, Cloud cards without an X even after a stored dismissal, pairing modal copy/Escape/focus, settings confirm/cancel with peers, no prompt at zero peers, Quiet hours, morph) and real web Home at ${WIDTHS.join("/")} in both skins; 600 clamp; ${report.apca.length} APCA text samples, lowest small-text Lc ${minimum.lc} (“${minimum.text}”, ${minimum.state}); StatsSyncStatusRow in the expanded Cloud card ${report.syncRow.length} samples (Updated/Syncing; none collapsed/absent/signed out), Lc ${SKINS.map(
            (skin) => {
                const values = report.syncRow
                    .filter((entry) => entry.skin === skin)
                    .map((entry) => entry.lc);
                return `${skin} ${Math.min(...values)}–${Math.max(...values)}`;
            },
        ).join(
            ", ",
        )} (lowest “${syncRowMinimum.text}”, ${syncRowMinimum.state}). Evidence: ${output}`,
    );
} finally {
    await browser.close();
}
