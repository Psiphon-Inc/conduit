// Pins which text `measureTextApca` samples: only painted text, including
// painted text hidden from assistive technology (aria-hidden).
// Invisible copies (the nav's opacity-0, aria-hidden label measures) used to
// be sampled with their default black colour and failed the classic-dark
// nav APCA gate. Synthetic DOMs in headless Chromium, no app server needed:
//   node --test visual/apca-text-sampler.test.mjs
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { measureTextApca } from "./lib.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

let browser;
let page;
before(async () => {
    browser = await launchGuardedChromium();
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
});
after(async () => browser?.close());

async function sampledTexts(body) {
    await page.setContent(
        `<!doctype html><body style="margin:0;background:#161920;font:16px sans-serif">
        <div id="root" style="padding:16px">${body}</div></body>`,
    );
    const entries = await measureTextApca(page, "#root");
    return entries.map((entry) => entry.text).sort();
}

test("visible text is sampled with its own colour", async () => {
    await page.setContent(
        '<!doctype html><body style="margin:0;background:#161920"><div id="root"><div dir="auto" style="color:#D4D4D4;font-size:16px">Home</div></div></body>',
    );
    const [entry] = await measureTextApca(page, "#root");
    assert.equal(entry.text, "Home");
    assert.equal(entry.color, "rgb(212, 212, 212)");
    assert(entry.lc >= 75, `Lc ${entry.lc}`);
});

test("text that is not painted is skipped", async () => {
    assert.deepEqual(
        await sampledTexts(`
            <div dir="auto" style="color:#D4D4D4">Visible</div>
            <div dir="auto" style="opacity:0">Self opacity 0</div>
            <div style="opacity:0"><div dir="auto">Ancestor opacity 0</div></div>
            <div dir="auto" style="visibility:hidden">Visibility hidden</div>
            <div style="visibility:hidden"><div dir="auto">Ancestor hidden</div></div>
            <div style="display:none"><div dir="auto">Not displayed</div></div>
            <div style="visibility:collapse"><div dir="auto">Collapsed</div></div>
            <div style="position:absolute;opacity:0" aria-hidden="true"><div dir="auto" data-testid="nav-home-label-measure">Measure copy</div></div>
        `),
        ["Visible"],
    );
});

test("painted text hidden from assistive technology is still measured", async () => {
    // The nav under a modal, non-top modals and the toast glyph are
    // aria-hidden but seen, so they stay contrast-checked.
    assert.deepEqual(
        await sampledTexts(`
            <div dir="auto" aria-hidden="true" style="color:#D4D4D4">Self aria-hidden</div>
            <div aria-hidden="true"><div dir="auto" style="color:#D4D4D4">Ancestor aria-hidden</div></div>
        `),
        ["Ancestor aria-hidden", "Self aria-hidden"],
    );
});

test("partly transparent text is still sampled", async () => {
    assert.deepEqual(
        await sampledTexts(
            '<div style="opacity:0.5"><div dir="auto" style="color:#D4D4D4">Fading</div></div>',
        ),
        ["Fading"],
    );
});
