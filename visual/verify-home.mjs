import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { PNG } from "pngjs";

import {
    BASE_URL,
    PACKAGE_EVIDENCE_ROOT,
    READY_SELECTOR,
    ensureDir,
    labUrl,
} from "./lib.mjs";

// Home state matrix. The real web Home is verified directly (header, logo,
// Home cards, promotion, 600 clamp). Android-only local-station states (LIVE/
// OFF, rollback, This Device settings/confirmation — asked only with connected
// peers since ) render the same components
// in `/orb-lab?scenario=home-states` against a fixture station. APCA measures
// each Home text element's computed colour against its actual composited
// background pixels (text hidden), not token presence.
const output = ensureDir(join(PACKAGE_EVIDENCE_ROOT, "home"));
const WIDTHS = [320, 390, 1280, 1440];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], geometry: [], states: [] };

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
        const info = await handle.evaluate((element) => {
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
            };
        });
        if (!info.text || !info.visible || info.insideNav) continue;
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
        const required = info.fontSize >= 24 ? 45 : 75;
        const entry = {
            state: label,
            text: info.text.slice(0, 48),
            fontSize: info.fontSize,
            color: info.color,
            background: `rgb(${background.join(", ")})`,
            lc: Math.round(lc * 10) / 10,
            required,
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
    await page.waitForSelector(READY_SELECTOR);
    await page.getByTestId("home-lab").waitFor();
    await page.getByTestId("home-station-switch").waitFor();
    return { page, context, errors };
}

async function switchChecked(page) {
    return page.getByTestId("home-station-switch").getAttribute("aria-checked");
}

const browser = await chromium.launch();
try {
    // --- Lab state matrix: widths × skins --------------------------------
    for (const width of WIDTHS) {
        for (const skin of SKINS) {
            const tag = `${width}-${skin}`;
            // Default: station OFF, dim orb, This Device 0/configured, no Cloud,
            // dismissable Set up card, nav present.
            const off = await labPage(browser, { width, skin, params: {} });
            const { page } = off;
            assert.equal(await switchChecked(page), "false");
            await page.getByText("OFF", { exact: true }).waitFor();
            assert.equal(await page.getByTestId("home-card-cloud").count(), 0);
            await page.getByTestId("home-hosted-promotion").waitFor();
            await page.getByTestId("dismiss-hosted-promotion").waitFor();
            await page.getByTestId("floating-bottom-nav").waitFor();
            assert.equal(
                await page.getByTestId("home-card-personal-pairing").count(),
                0,
                "Two-station model: no separate Personal Pairing card",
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
            const cards = await page.getByTestId("home-cards").boundingBox();
            const nav = await page
                .getByTestId("floating-bottom-nav")
                .boundingBox();
            const cardsGap = Math.round(nav.y - (cards.y + cards.height));
            assert.equal(cardsGap, 12, `${tag}: Home cards 12 above nav`);
            report.geometry.push({
                state: `lab-off-${tag}`,
                header,
                logo,
                cardsGap,
            });
            await measureApca(page, '[data-testid="home-lab"]', `off-${tag}`);
            await page.screenshot({ path: join(output, `lab-off-${tag}.png`) });

            // Optimistic LIVE: thumb flips immediately and settles on report.
            await page.getByTestId("home-station-switch").click();
            assert.equal(await switchChecked(page), "true");
            await page.waitForTimeout(500);
            assert.equal(await switchChecked(page), "true");
            await page.getByText("LIVE", { exact: true }).waitFor();
            await page.screenshot({ path: join(output, `lab-on-${tag}.png`) });
            await off.context.close();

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
            assert.equal(await cloud.page.getByTestId("home-cards").count(), 0);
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
            await cloud.page.getByTestId("home-card-cloud-toggle").click();
            await cloud.page.getByTestId("home-cloud-public").waitFor();
            assert.equal(
                await cloud.page.getByTestId("home-this-device-public").count(),
                0,
                "Opening Cloud closes This Device",
            );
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
            await cloud.context.close();

            // Signed out with Cloud history: Primary Sign in card, no X, no Cloud card.
            const signedOut = await labPage(browser, {
                width,
                skin,
                params: { homeCloud: "signed-out" },
            });
            await signedOut.page.getByTestId("home-cloud-sign-in").waitFor();
            await signedOut.page
                .getByText("Sign in to Conduit Cloud")
                .waitFor();
            assert.equal(
                await signedOut.page
                    .getByTestId("dismiss-hosted-promotion")
                    .count(),
                0,
            );
            assert.equal(
                await signedOut.page.getByTestId("home-card-cloud").count(),
                0,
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

            // Promotion dismissed: web keeps the plain hosting action, no X.
            const dismissed = await labPage(browser, {
                width,
                skin,
                params: { homePromotion: "dismissed" },
            });
            await dismissed.page
                .getByTestId("home-hosted-promotion")
                .waitFor({ state: "detached" });
            await dismissed.page.getByText("Host a Conduit").waitFor();
            await dismissed.page.screenshot({
                path: join(output, `lab-promotion-dismissed-${tag}.png`),
            });
            await dismissed.context.close();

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
            params: { homeStation: "on", homeSettings: "1" },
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

    // --- : running with zero connected peers → release applies with no
    // restart prompt (the owner only asks when peers are connected).
    {
        const { page, context } = await labPage(browser, {
            width: 390,
            height: 1100,
            skin: "current",
            params: { homeStation: "on", homeSettings: "1", homePeers: "0" },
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
            },
        });
        const quiet = await page
            .getByTestId("home-quiet-hours-value")
            .innerText();
        assert.notEqual(quiet, "Off", "Quiet hours shows the actual schedule");
        assert.match(quiet, /\d{2}:\d{2}–\d{2}:\d{2}/);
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
            params: { homeStation: "on", homeRunningHint: "1" },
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
            params: { homeLoadFailed: "1", homeSettings: "1" },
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
            const screen = await page.getByTestId("home-screen").boundingBox();
            const header = await page.getByTestId("home-header").boundingBox();
            const logo = await page.getByTestId("home-logo").boundingBox();
            const cards = await page.getByTestId("home-cards").boundingBox();
            const nav = await page
                .getByTestId("floating-bottom-nav")
                .boundingBox();
            assert(screen.width <= 600.5, `${tag}: 600 clamp`);
            // The web root sits 1px below the page top (pre-existing); the
            // header is inset (0 on web) + 8 within the Home screen.
            assert.equal(Math.round(header.y - screen.y), 8);
            assert.equal(Math.round(header.height), 56);
            assert.equal(Math.round(logo.width), 106);
            assert.equal(Math.round(logo.height), 24);
            assert.equal(Math.round(nav.y - (cards.y + cards.height)), 12);
            assert.equal(
                await page.getByTestId("home-station-switch").count(),
                0,
                "Web has no local station switch",
            );
            assert.equal(await page.getByTestId("home-card-cloud").count(), 0);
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

    const minimum = report.apca.reduce(
        (lowest, entry) =>
            entry.required === 75 && entry.lc < lowest.lc ? entry : lowest,
        { lc: Infinity },
    );
    writeFileSync(
        join(output, "home-report.json"),
        JSON.stringify(report, null, 2),
    );
    console.log(
        `Home verified: lab matrix (off/LIVE/rollback, Cloud owned/absent/signed-out, promotion dismissed, pairing modal copy/Escape/focus, settings confirm/cancel with peers, no prompt at zero peers, Quiet hours, morph) and real web Home at ${WIDTHS.join("/")} in both skins; 600 clamp; ${report.apca.length} APCA text samples, lowest small-text Lc ${minimum.lc} (“${minimum.text}”, ${minimum.state}). Evidence: ${output}`,
    );
} finally {
    await browser.close();
}
