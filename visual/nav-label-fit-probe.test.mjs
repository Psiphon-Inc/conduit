// `node --test visual/nav-label-fit-probe.test.mjs`: the nav label fit
// verdict verify-navigation.mjs asserts, from synthetic measurements (the
// page-side measurement is calibrated in nav-label-fit-probe.browser.test.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
    NAV_LABEL_FIT_TOLERANCE,
    classifyNavLabelFit,
    describeNavLabelFit,
} from "./nav-label-fit-probe.mjs";

test("the tolerance is half a CSS pixel", () => {
    assert.equal(NAV_LABEL_FIT_TOLERANCE, 0.5);
});

test("a box short of its text by at most the tolerance fits; by more, it is cut", () => {
    for (const [rendered, naturalAtFont, verdict] of [
        [70, 70, "fits"],
        [70, 69.2, "fits"],
        [70, 70.25, "fits"],
        [70, 70.5, "fits"],
        [70, 70.51, "cut"],
        [70, 71, "cut"],
    ])
        assert.equal(
            classifyNavLabelFit({ rendered, naturalAtFont }).verdict,
            verdict,
            `${rendered} for ${naturalAtFont}`,
        );
});

test("a label as wide as its own text at its real size fits, though a linear scaling of its 12px width says it is cut", () => {
    // Rounded glyph advances: 70px at 12px, 67px at 11.64px, where
    // 70 × 11.64 / 12 = 67.9 (the old linear check: 67 < 67.9 − 0.5).
    const metrics = { rendered: 67, natural: 70, font: 11.64 };
    assert.ok(
        metrics.rendered < (metrics.natural * metrics.font) / 12 - 0.5,
        "the linear estimate would report a cut",
    );
    assert.deepEqual(classifyNavLabelFit({ ...metrics, naturalAtFont: 67 }), {
        verdict: "fits",
        shortfall: 0,
    });
});

test("a label whose box is clearly narrower than its text is cut", () => {
    assert.deepEqual(classifyNavLabelFit({ rendered: 48, naturalAtFont: 61 }), {
        verdict: "cut",
        shortfall: 13,
    });
});

test("the description is numbers and fixed words only", () => {
    const line = describeNavLabelFit({
        text: "Synthetic Label",
        rendered: 67,
        natural: 70,
        font: 11.64,
        naturalAtFont: 67.0004,
        textRun: 67.0004,
        cap: 69,
        item: 67,
        ellipsisConfigured: true,
    });
    assert.equal(
        line,
        "fit fits: rendered 67, own text at 11.64px 67 (text run 67), shortfall 0, cap 69, item 67, ellipsis configured true",
    );
    assert.equal(line.includes("Synthetic"), false);
});
