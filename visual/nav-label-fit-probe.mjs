// Nav tab label fit (verify-navigation.mjs): whether a shrunk tab label is
// cut by its tab's width cap, judged against the label's own text measured
// in the page at the font size it is actually rendered at. Not against a
// linear scaling of its 12px width (natural × size / 12): glyph advances
// are rounded per size (font hinting), so the real width at a fractional
// size can be a few pixels below that estimate (Linux headless Chromium:
// 60 where the estimate said 61.0), and a label that fits would be
// reported as cut. Numbers only: no label text leaves the page through it.

/**
 * Page-side (`locator.evaluate`; must not close over anything): `el` is the
 * visible tab label. Measures, in CSS px:
 * - `naturalAtFont`: the width of a hidden copy of the label's text (same
 *   computed font properties, one line, no width limit) appended to
 *   `document.body` and removed again: its natural width at the size it is
 *   actually rendered at;
 * - `textRun`: the width of the label's own text run (a Range over it);
 * - `cap`: its tab item's computed `max-width` and `item`: the item's width;
 * - `ellipsisConfigured`: the label's CSS asks for an ellipsis when it
 *   overflows (`text-overflow: ellipsis`). Configured, not painted: whether
 *   one shows follows from the widths.
 */
export function measureNavLabelAtFont(el, { itemId }) {
    const style = getComputedStyle(el);
    const copy = document.createElement("span");
    for (const property of [
        "fontFamily",
        "fontSize",
        "fontWeight",
        "fontStyle",
        "fontStretch",
        "fontVariant",
        "fontKerning",
        "fontFeatureSettings",
        "fontVariationSettings",
        "fontOpticalSizing",
        "letterSpacing",
        "wordSpacing",
        "textTransform",
        "textRendering",
    ])
        copy.style[property] = style[property];
    Object.assign(copy.style, {
        position: "absolute",
        left: "0",
        top: "0",
        visibility: "hidden",
        whiteSpace: "pre",
        width: "max-content",
        maxWidth: "none",
        padding: "0",
        border: "0",
        margin: "0",
    });
    copy.setAttribute("aria-hidden", "true");
    copy.textContent = el.textContent;
    document.body.appendChild(copy);
    const naturalAtFont = copy.getBoundingClientRect().width;
    copy.remove();
    const range = document.createRange();
    range.selectNodeContents(el);
    const textRun = range.getBoundingClientRect().width;
    const item = el.closest(`[data-testid="${itemId}"]`);
    return {
        naturalAtFont,
        textRun,
        cap: item ? parseFloat(getComputedStyle(item).maxWidth) : null,
        item: item ? item.getBoundingClientRect().width : null,
        ellipsisConfigured: style.textOverflow === "ellipsis",
    };
}

/** How far (CSS px) a label box may fall short of its text before it counts as cut. */
export const NAV_LABEL_FIT_TOLERANCE = 0.5;

/**
 * The verdict for one label: `cut` when its box (`rendered`, CSS px) is
 * narrower than its own text at its real size (`naturalAtFont`) by more
 * than `NAV_LABEL_FIT_TOLERANCE`, else `fits`. `shortfall` is how far the
 * box is below the text (≤ 0 when it is wider).
 */
export function classifyNavLabelFit({ rendered, naturalAtFont }) {
    const shortfall = naturalAtFont - rendered;
    return {
        verdict: shortfall > NAV_LABEL_FIT_TOLERANCE ? "cut" : "fits",
        shortfall: Math.round(shortfall * 1000) / 1000,
    };
}

/** One bounded, numbers-only line describing a label's fit for a failure message. */
export function describeNavLabelFit(metrics) {
    const { verdict, shortfall } = classifyNavLabelFit(metrics);
    const round = (value) =>
        typeof value === "number" ? Math.round(value * 1000) / 1000 : value;
    return `fit ${verdict}: rendered ${round(metrics.rendered)}, own text at ${round(metrics.font)}px ${round(metrics.naturalAtFont)} (text run ${round(metrics.textRun)}), shortfall ${shortfall}, cap ${round(metrics.cap)}, item ${round(metrics.item)}, ellipsis configured ${metrics.ellipsisConfigured}`;
}
