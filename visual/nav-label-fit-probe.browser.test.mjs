// `node --test visual/nav-label-fit-probe.browser.test.mjs`: calibrates the
// page-side nav label measurement (`measureNavLabelAtFont`) in a real
// guarded Chromium on synthetic DOMs shaped like the app's one-line tab
// labels (no app server). RUN ONLY INSIDE AN OS SANDBOX (it launches a
// browser). A label that fits must measure as wide as its own laid-out box
// at fractional sizes (where a linear scaling of the 12px width is off);
// a label its item's cap cuts must be reported cut, in agreement with the
// DOM's own overflow (scrollWidth > clientWidth).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import {
    classifyNavLabelFit,
    measureNavLabelAtFont,
} from "./nav-label-fit-probe.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

let browser;
let page;
before(async () => {
    browser = await launchGuardedChromium();
    page = await browser.newPage({ viewport: { width: 320, height: 200 } });
});
after(async () => browser?.close());

/** One synthetic tab: an item capped at `cap` px around a one-line label. */
async function measureSyntheticTab({ text, fontSize, cap }) {
    await page.setContent(
        `<!doctype html><body style="margin:0">
        <div style="display:flex;flex-direction:row">
          <div data-testid="tab" style="display:flex;flex-direction:column;align-items:center;min-width:48px;max-width:${cap}px">
            <div data-testid="tab-label" style="font-family:sans-serif;font-weight:700;font-size:${fontSize}px;line-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%">${text}</div>
          </div>
        </div></body>`,
    );
    const label = page.getByTestId("tab-label");
    const box = await label.evaluate((el) => ({
        rendered: el.getBoundingClientRect().width,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
    }));
    return {
        ...box,
        ...(await label.evaluate(measureNavLabelAtFont, { itemId: "tab" })),
    };
}

test("a label that fits measures as wide as its own box, at whole and fractional sizes", async () => {
    for (const fontSize of [12, 11.618, 11.333, 9]) {
        const label = await measureSyntheticTab({
            text: "Synthetic tab label",
            fontSize,
            cap: 300,
        });
        assert.ok(
            Math.abs(label.naturalAtFont - label.rendered) <= 0.05,
            `${fontSize}px: copy ${label.naturalAtFont} vs box ${label.rendered}`,
        );
        assert.ok(
            Math.abs(label.textRun - label.rendered) <= 0.05,
            `${fontSize}px: text run ${label.textRun} vs box ${label.rendered}`,
        );
        assert.equal(classifyNavLabelFit(label).verdict, "fits");
        assert.ok(label.scrollWidth <= label.clientWidth + 1);
        assert.equal(label.cap, 300);
        assert.ok(label.item <= label.cap);
        assert.equal(label.ellipsisConfigured, true);
    }
});

test("a label its item's cap cuts is reported cut, as the DOM's overflow says", async () => {
    const label = await measureSyntheticTab({
        text: "Synthetic tab label that is long",
        fontSize: 11.618,
        cap: 60,
    });
    assert.ok(label.rendered <= 60.01, `box ${label.rendered} within the cap`);
    assert.ok(
        label.naturalAtFont > label.rendered + 20,
        `own text ${label.naturalAtFont} wider than the box ${label.rendered}`,
    );
    assert.equal(classifyNavLabelFit(label).verdict, "cut");
    assert.ok(
        label.scrollWidth > label.clientWidth + 1,
        "the DOM reports the same overflow",
    );
});
