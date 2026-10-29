// Pins `classifyLightSubPageBackdrop` (the approved Lc 55 floor for text
// drawn straight on the Classic Light sub-page backdrop) against synthetic
// DOMs in headless Chromium. No app server needed:
//   node --test visual/sub-page-backdrop-classifier.test.mjs
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

import { isOnLightSubPageBackdrop } from "./lib.mjs";

const MARKER =
    '<div data-testid="sub-page-backdrop-current" style="position:absolute;inset:0;background-image:linear-gradient(#C4B3DF,#F9C5B6)"></div>';

let browser;
let page;
before(async () => {
    browser = await chromium.launch();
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
