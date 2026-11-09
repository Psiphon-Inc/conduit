// Pins `classifyLightSurfaceException` (the accepted Lc 55 floors for
// text drawn straight on the Classic Light sub-page backdrop and on Classic
// Light glass cards) against synthetic DOMs in headless Chromium. No app
// server needed:
//   node --test visual/sub-page-backdrop-classifier.test.mjs
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import {
    GLASS_CARD_EXCEPTION,
    NAV_GLASS_EXCEPTION,
    SUB_PAGE_BACKDROP_EXCEPTION,
    isOnLightSubPageBackdrop,
    lightSurfaceException,
} from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

const MARKER =
    '<div data-testid="sub-page-backdrop-current" style="position:absolute;inset:0;background-image:linear-gradient(#C4B3DF,#F9C5B6)"></div>';

let browser;
let page;
before(async () => {
    browser = await launchGuardedChromium();
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
});
after(async () => browser?.close());

async function classify(body) {
    await page.setContent(
        `<!doctype html><body style="margin:0">${body}</body>`,
    );
    return isOnLightSubPageBackdrop(await page.$("#t"));
}

test("text straight on the light backdrop qualifies", async () => {
    assert.equal(
        await classify(
            `<div style="position:relative;height:844px">${MARKER}<div><div><span id="t">General</span></div></div></div>`,
        ),
        true,
    );
});

test("text in a transparent text button on the backdrop qualifies", async () => {
    assert.equal(
        await classify(
            `<div style="position:relative;height:844px">${MARKER}<div role="button"><span id="t">Reset link</span></div></div>`,
        ),
        true,
    );
});

test("text in a container that paints its own fill is on a surface", async () => {
    assert.equal(
        await classify(
            `<div style="position:relative;height:844px">${MARKER}<div style="background-color:rgba(255,255,255,0.4)"><span id="t">Account</span></div></div>`,
        ),
        false,
    );
});

test("BlurGlass pattern: fill and blur in an absolute sibling layer under the text are a surface", async () => {
    assert.equal(
        await classify(
            `<div style="position:relative;height:844px">${MARKER}
              <div style="position:relative;margin-top:100px;height:80px">
                <div style="position:absolute;inset:0;overflow:hidden;border-radius:24px">
                  <div style="position:absolute;inset:0;backdrop-filter:blur(20px)"></div>
                  <div style="position:absolute;inset:0;background-color:rgba(255,255,255,0.4)"></div>
                </div>
                <div><span id="t">Glass label</span></div>
              </div>
            </div>`,
        ),
        false,
    );
});

test("an absolute painted layer elsewhere on the page does not cover the text", async () => {
    assert.equal(
        await classify(
            `<div style="position:relative;height:844px">${MARKER}
              <div style="position:absolute;left:0;right:0;top:600px;height:80px;background-color:rgba(255,255,255,0.88)"></div>
              <div style="padding-top:100px"><span id="t">Network</span></div>
            </div>`,
        ),
        true,
    );
});

test("Classic Dark backdrop never qualifies", async () => {
    assert.equal(
        await classify(
            `<div style="position:relative;height:844px"><div data-testid="sub-page-backdrop-classic-dark" style="position:absolute;inset:0;background-image:linear-gradient(#000,#1b131e)"></div><span id="t">General</span></div>`,
        ),
        false,
    );
});

test("Home never qualifies, even with a marker", async () => {
    assert.equal(
        await classify(
            `<div data-testid="home-lab" style="position:relative;height:844px">${MARKER}<span id="t">Station</span></div>`,
        ),
        false,
    );
});

test("text with no backdrop marker above it does not qualify", async () => {
    assert.equal(
        await classify(`<div><span id="t">Plain page</span></div>`),
        false,
    );
});

// Glass cards: the nearest painted surface
// must be a card marked `data-glass-card="current"`.
const CARD = (inner, skin = "current") =>
    `<div style="position:relative;height:844px"><div data-glass-card="${skin}" style="background-color:rgba(255,255,255,0.4);margin-top:100px;padding:16px">${inner}</div></div>`;

async function surface(body) {
    await page.setContent(
        `<!doctype html><body style="margin:0">${body}</body>`,
    );
    return lightSurfaceException(await page.$("#t"));
}

test("text straight on a light glass card gets the card exception (Home included)", async () => {
    assert.equal(
        await surface(CARD(`<div><span id="t">This Device</span></div>`)),
        GLASS_CARD_EXCEPTION,
    );
    assert.equal(
        await surface(
            `<div data-testid="home-lab">${CARD(`<span id="t">Station</span>`)}</div>`,
        ),
        GLASS_CARD_EXCEPTION,
    );
});

test("text on an inner tile, filled button or chip inside a card is not on the card", async () => {
    assert.equal(
        await surface(
            CARD(
                `<div style="background-color:rgba(47,32,71,0.05)"><span id="t">35</span></div>`,
            ),
        ),
        null,
    );
    assert.equal(
        await surface(
            CARD(
                `<div role="button" style="background-color:#4E3677"><span id="t">Share link</span></div>`,
            ),
        ),
        null,
    );
});

test("a transparent text button on a card is on the card", async () => {
    assert.equal(
        await surface(
            CARD(
                `<div role="button"><span id="t">See all countries</span></div>`,
            ),
        ),
        GLASS_CARD_EXCEPTION,
    );
});

test("an unmarked painted panel, a Classic Dark card, a dialog or a toast never gets the card exception", async () => {
    assert.equal(
        await surface(
            `<div style="background-color:rgba(255,255,255,0.4)"><span id="t">Panel</span></div>`,
        ),
        null,
    );
    assert.equal(
        await surface(CARD(`<span id="t">Dark</span>`, "classic-dark")),
        null,
    );
    assert.equal(
        await surface(
            `<div role="dialog">${CARD(`<span id="t">Modal copy</span>`)}</div>`,
        ),
        null,
    );
    assert.equal(
        await surface(
            `<div data-testid="toast-region">${CARD(`<span id="t">Saved</span>`)}</div>`,
        ),
        null,
    );
});

test("BlurGlass-style absolute layer inside a card is the nearest surface, not the card", async () => {
    assert.equal(
        await surface(
            CARD(`<div style="position:relative;height:60px">
                <div style="position:absolute;inset:0"><div style="position:absolute;inset:0;background-color:rgba(255,255,255,0.88)"></div></div>
                <span id="t">Overlay label</span>
            </div>`),
        ),
        null,
    );
});

test("a card on the sub-page backdrop takes precedence over the backdrop", async () => {
    assert.equal(
        await surface(
            `<div style="position:relative;height:844px">${MARKER}<div data-glass-card="current" style="background-color:rgba(255,255,255,0.4);margin-top:100px"><span id="t">Account</span></div><div><span id="u">General</span></div></div>`,
        ),
        GLASS_CARD_EXCEPTION,
    );
    assert.equal(
        await lightSurfaceException(await page.$("#u")),
        SUB_PAGE_BACKDROP_EXCEPTION,
    );
});

test("a marked light tint (inner tile) inside a card is looked through to the card", async () => {
    assert.equal(
        await surface(
            CARD(
                `<div data-glass-card-tint="current" style="background-color:rgba(47,32,71,0.05)"><span id="t">Public</span></div>`,
            ),
        ),
        GLASS_CARD_EXCEPTION,
    );
    // Outside a card it confers nothing; a dark tint is never looked through.
    assert.equal(
        await surface(
            `<div style="background-color:#fff"><div data-glass-card-tint="current" style="background-color:rgba(47,32,71,0.05)"><span id="t">Public</span></div></div>`,
        ),
        null,
    );
    assert.equal(
        await surface(
            CARD(
                `<div data-glass-card-tint="classic-dark" style="background-color:rgba(47,32,71,0.05)"><span id="t">Public</span></div>`,
            ),
        ),
        null,
    );
});

// Nav glass: labels inside the light nav glass get
// the nav exception regardless of what sits beneath; the dark nav never.
test("text inside the light nav glass is the nav exception; the dark nav and other glass are not", async () => {
    assert.equal(
        await surface(
            `<div data-testid="floating-bottom-nav"><div data-nav-glass="current" style="position:relative"><div style="position:absolute;inset:0;background-color:rgba(255,255,255,0.4)"></div><span id="t">Home</span></div></div>`,
        ),
        NAV_GLASS_EXCEPTION,
    );
    assert.equal(
        await surface(
            `<div data-testid="floating-bottom-nav"><div data-nav-glass="classic-dark" style="background-color:rgba(16,22,28,0.8)"><span id="t">Home</span></div></div>`,
        ),
        null,
    );
    assert.equal(
        await surface(
            CARD(`<div data-nav-glass="other"><span id="t">Card</span></div>`),
        ),
        GLASS_CARD_EXCEPTION,
    );
});

test("a surface painted between nav text and the nav glass (the OAT tooltip) cancels the nav exception", async () => {
    assert.equal(
        await surface(
            `<div data-testid="floating-bottom-nav"><div data-nav-glass="current" style="position:relative"><div style="position:absolute;inset:0;background-color:rgba(255,255,255,0.3)"></div><div role="tooltip" style="position:absolute;bottom:64px;right:0;background-color:#FFFFFF;padding:8px"><span id="t">Open Ryve</span></div></div></div>`,
        ),
        null,
    );
});
