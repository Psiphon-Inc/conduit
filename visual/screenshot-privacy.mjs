// Screenshot privacy guard for verifier evidence: every screenshot a
// guarded browser WRITES (page, locator or element handle `screenshot` with
// a `path`) is captured in memory with the private regions masked, checked,
// and only then written. In-memory screenshots (no `path`) stay unmasked so
// pixel assertions keep measuring the real page; this guard never persists
// them. `page.pdf` is refused (it would persist the page unmasked).
//
// Private regions (`PRIVATE_SCREENSHOT_REGIONS`) are painted a solid color;
// labels, layout and everything else stay visible. Fail closed, nothing
// written, `ScreenshotPrivacyError` with a fixed `code`:
// - `unsupported-option`: only `path`, `fullPage` or a viewport `clip`
//   (page), `animations`, `caret`, `timeout`, `scale` and extra `mask`
//   locators are supported for written screenshots (no transparency,
//   custom style, JPEG or full-page clip);
// - `unsupported-frame`: a visible frame (iframe, frame, embed, object,
//   portal, fencedframe) in the document or any open shadow root, nested
//   too, or a child frame Playwright knows whose owner element is visible
//   or cannot be resolved (frame content is never inspected);
// - `private-content-outside-regions`: content that is private by the
//   app's own credential grammar (`credential-grammar.mjs`: handoff codes,
//   states, hints, compartment IDs, pairing/claim tokens and links, raw or
//   escaped; no "public word" exceptions) or the app's QR module path, in
//   rendered text (read per block as its inline flow, so a code split over
//   adjacent inline spans is read whole, also around a `display: none`
//   element, which has no box), form field values and rendered
//   attributes (`placeholder`, `alt`) of the document or any open shadow
//   root, outside every registered region, so a renamed test ID cannot
//   silently leak it;
// - `mask-not-proven`: the screenshot's area or a mask's pixels could not be
//   checked, or a mask did not cover what it hides. The invariant: the
//   public scan skips everything inside a registered region, so everything
//   inside it that can paint must be PROVEN masked instead, wherever it
//   paints: the region's own box (if it has one), the box of every shown
//   element inside it (open shadow roots included) and every line box of
//   its visible text (Range client rects), each reduced only by the
//   overflow clipping of ancestors with a supported clipping box (block,
//   inline-block, flex or grid display and a non-empty box; `contents`,
//   `inline`, table parts and zero-size boxes never clip, whatever their
//   computed overflow; positioned and transformed containing blocks are
//   honoured; other clips are ignored), so the area to prove is only ever
//   overstated, never dropped. Each such area in the
//   capture must show positive mask-color evidence over the device pixels
//   wholly inside it, inset up to 2 CSS px; an area with no whole pixel, or
//   visible text with no geometry at all, refuses. Regions and their
//   descendants are all passed to Playwright's mask. Checked before
//   anything is written;
// - `qr-visible`: a QR finder pattern is still in the masked image.
// The checks run before the capture and again on the captured state before
// the file is written (a change in between refuses; no stronger guarantee).
// Diagnostics name only the content kind and an allowlisted test ID
// (`DIAGNOSTIC_TEST_IDS`, else "unknown"), never page text or attributes.
// This is a bounded contract for the geometry a DOM reports, not data-loss
// prevention and not a defense against renderer exploits; pseudo-element
// content (`::before`/`::after`), canvas and images inside a region are
// covered only as far as their element's box is.
// Limits: text drawn into a canvas or image is not read (QR codes in pixels
// are caught by the finder check); closed shadow roots are not inspected
// (frames inside them are caught only through Playwright's frame list);
// `aria-label`/`title` are not rendered and not scanned; text split over
// separately laid-out boxes (flex or grid items side by side) is read per
// box; the grammar's own limits apply (`credential-grammar.mjs`).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PNG } from "pngjs";

import {
    PRIVATE_TEXT_PREFILTER,
    findPrivateTextKind,
} from "./credential-grammar.mjs";
import { detectQrFinderPatterns } from "./qr-finder-detector.mjs";

/**
 * Regions masked in every written screenshot. Selectors use the app's test
 * IDs (`data-testid` on web); see `detectPrivateScreenContent` for what is
 * refused when content like this appears outside them.
 */
export const PRIVATE_SCREENSHOT_REGIONS = Object.freeze([
    {
        selector: '[data-testid$="-qr-code"]',
        reason: "revealed QR (`RevealableQR` `<testID>-code`): pairing link or Ryve claim",
    },
    {
        selector: '[data-testid="pairing-page-link"]',
        reason: "pairing link preview (`previewPairingLink`) on the Personal Pairing page",
    },
    {
        selector: '[data-testid="desktop-sign-in-code"]',
        reason: "W6 one-time desktop sign-in code",
    },
]);

/** Test IDs a refusal may name; any other is reported as "unknown". */
export const DIAGNOSTIC_TEST_IDS = Object.freeze([
    "pairing-page-qr-code",
    "pairing-modal-qr-code",
    "ryve-claim-qr-code",
    "pairing-page-link",
    "desktop-sign-in-code",
]);

/** Content kinds detectors report (the only kinds diagnostics name). */
export const PRIVATE_CONTENT_KINDS = Object.freeze([
    "qr-svg",
    "registered-region",
    ...["credential-token", "app-link", "handoff-link", "deeply-encoded"]
        .map((kind) => [kind, `field-${kind}`, `attribute-${kind}`])
        .flat(),
]);

/** Elements that show another document; any visible one refuses. */
export const FRAME_ELEMENTS =
    "iframe, frame, embed, object, portal, fencedframe";

/** The solid color masks are painted with; checked in the written image. */
export const PRIVATE_REGION_MASK_COLOR = "#FF00FF";
const MASK_RGB = [255, 0, 255];

/** Options a written screenshot may use (see the file comment). */
const WRITTEN_SCREENSHOT_OPTIONS = new Set([
    "path",
    "clip",
    "fullPage",
    "animations",
    "caret",
    "timeout",
    "scale",
    "mask",
    "type",
]);

/** Thrown instead of writing a screenshot that could show private content. */
export class ScreenshotPrivacyError extends Error {
    /** `code`: one of the fixed refusal codes in the file comment. */
    constructor(code, detail = "") {
        super(`Screenshot refused (${code})${detail ? `: ${detail}` : ""}`);
        this.name = "ScreenshotPrivacyError";
        this.code = code;
    }
}

/** An allowlisted test ID or "unknown" (a raw attribute is never reported). */
export function diagnosticTestId(testId) {
    return DIAGNOSTIC_TEST_IDS.includes(testId) ? testId : "unknown";
}

/** "kind at test ID x, …" from findings, using only fixed kinds and allowlisted IDs. */
function describeFindings(findings) {
    return findings
        .map(
            (f) =>
                `${PRIVATE_CONTENT_KINDS.includes(f.kind) ? f.kind : "unknown"} at test ID ${diagnosticTestId(f.testId)}`,
        )
        .join(", ");
}

/**
 * Runs in the page (exported for a DOM test): scans the document and every
 * open shadow root, nested, for the app's QR module path, for rendered
 * text, form values and rendered attributes that pass `config.prefilter`
 * (a superset of what `findPrivateTextKind` can flag, so nothing private
 * is skipped), and for visible frame elements. Text is read as each block's
 * inline flow: the text of a block-level element (any display that is not
 * `inline*` or `contents`) joined with that of its inline descendants, so a
 * code split across adjacent inline spans is read whole; a block, a `<br>`,
 * a hidden element or a private region in between breaks the flow (flex
 * and grid items are separate boxes and are not joined). Returns
 * `{ findings, candidates, visibleFrames }`; candidates carry their text
 * back to Node, in memory only, to be classified there.
 */
export function scanPageForPrivateContent(config) {
    const prefilter = new RegExp(config.prefilter);
    const findings = [];
    const candidates = [];
    let visibleFrames = 0;
    // Browsers always compute an opacity; an empty one (a DOM without style
    // computation) is not "0".
    const transparent = (style) =>
        style.opacity !== "" && Number(style.opacity) === 0;
    // Laid out: a non-empty box, and no `display: none` or `opacity: 0` on
    // it or an ancestor (a descendant cannot undo either). Visibility is
    // not part of this: it is inherited but a descendant can override it,
    // so it is judged per element or per text node.
    const hasBox = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    };
    // `display: none` or `opacity: 0` on it or an ancestor: nothing of it or
    // under it can paint.
    const isSuppressed = (element) => {
        for (
            let node = element;
            node;
            node = node.parentElement ?? node.getRootNode()?.host ?? null
        ) {
            if (!(node instanceof Element)) break;
            const style = getComputedStyle(node);
            if (style.display === "none" || transparent(style)) return true;
        }
        return false;
    };
    const isLaidOut = (element) => hasBox(element) && !isSuppressed(element);
    const isShown = (element) =>
        isLaidOut(element) && getComputedStyle(element).visibility !== "hidden";
    const closestAcrossShadow = (element, selector) => {
        for (let node = element; node; ) {
            const found = node.closest(selector);
            if (found) return found;
            const host = node.getRootNode()?.host;
            node = host instanceof Element ? host : null;
        }
        return null;
    };
    const inPrivateRegion = (element) =>
        config.selectors.some((selector) =>
            Boolean(closestAcrossShadow(element, selector)),
        );
    const isInlineLevel = (element) => {
        const display = getComputedStyle(element).display;
        return display.startsWith("inline") || display === "contents";
    };
    const describe = (element) => {
        const rect = element.getBoundingClientRect();
        return {
            covered: inPrivateRegion(element),
            testId:
                closestAcrossShadow(element, "[data-testid]")?.getAttribute(
                    "data-testid",
                ) ?? null,
            box: {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
            },
        };
    };
    const candidate = (prefix, text, element, laidOutOnly = false) => {
        if (!element || !text || !prefilter.test(text)) return;
        if (!(laidOutOnly ? isLaidOut(element) : isShown(element))) return;
        candidates.push({ prefix, text, ...describe(element) });
    };
    // The inline flow directly owned by `owner`: its painted text and that
    // of its inline descendants, in order. A `display: none` element has no
    // box, so it is skipped and the text around it stays contiguous. A
    // `<br>`, a block-level child, an `opacity: 0` child, a private region
    // and text whose computed visibility is hidden (it still takes its
    // space) break the flow with a newline.
    const inlineFlow = (owner, parts) => {
        for (const child of owner.childNodes) {
            if (child.nodeType === 3) {
                const parent = child.parentElement ?? owner.host ?? null;
                const hidden =
                    parent && getComputedStyle(parent).visibility === "hidden";
                parts.push(hidden ? "\n" : (child.textContent ?? ""));
                continue;
            }
            if (child.nodeType !== 1) continue;
            const style = getComputedStyle(child);
            if (style.display === "none") continue;
            if (
                child.tagName === "BR" ||
                !isInlineLevel(child) ||
                transparent(style) ||
                inPrivateRegion(child)
            )
                parts.push("\n");
            else inlineFlow(child, parts);
        }
        return parts.join("");
    };
    const readFlow = (owner, element) => {
        if (inPrivateRegion(element)) return;
        for (const line of inlineFlow(owner, []).split("\n"))
            candidate("", line, element, true);
    };
    const parentAcrossShadow = (node) =>
        node.parentElement ?? node.getRootNode?.()?.host ?? null;
    // Displays whose element certainly generates a box that `overflow`
    // clips: block containers, flex and grid containers. Anything else
    // (`contents`, `inline`, table parts, an unknown or uncomputed display)
    // is never trusted to clip or to be a containing block.
    const CLIPPING_DISPLAYS = [
        "block",
        "flow-root",
        "list-item",
        "inline-block",
        "flex",
        "inline-flex",
        "grid",
        "inline-grid",
    ];
    // The part of `rect` that can show, given the overflow clipping of the
    // ancestors from `start` up. Only an ancestor with a supported clipping
    // box (`CLIPPING_DISPLAYS` and a non-empty box) whose overflow on an
    // axis is not visible clips that axis to its box; every other ancestor
    // is ignored, whatever its computed overflow. An absolutely positioned
    // element escapes the clips below its containing block, a fixed one all
    // but a transformed ancestor's; only an ancestor with a supported box
    // that is positioned (or transformed) ends that escape. `escaping` is
    // the position of the element the walk starts from. Other clips
    // (clip-path, contain, filters) are ignored. Whenever support is
    // uncertain the clip is skipped, so the area to prove is only ever
    // overstated, never dropped.
    const visiblePart = (rect, start, escaping) => {
        let { x, y } = rect;
        let right = rect.x + rect.width;
        let bottom = rect.y + rect.height;
        let escape = ["absolute", "fixed"].includes(escaping) ? escaping : null;
        for (
            let node = start;
            node instanceof Element;
            node = parentAcrossShadow(node)
        ) {
            const style = getComputedStyle(node);
            const box = node.getBoundingClientRect();
            const clippingBox =
                CLIPPING_DISPLAYS.includes(style.display) &&
                box.width > 0 &&
                box.height > 0;
            const transformed = !["none", ""].includes(style.transform);
            const positioned = !["static", ""].includes(style.position);
            if (
                clippingBox &&
                (escape === "fixed"
                    ? transformed
                    : escape === "absolute" && (positioned || transformed))
            )
                escape = null;
            if (!escape && clippingBox) {
                // Browsers compute both longhands; a DOM without style
                // computation may only echo the `overflow` shorthand.
                const [shortX = "", shortY = shortX] = (
                    style.overflow ?? ""
                ).split(" ");
                const overflowX = style.overflowX || shortX;
                const overflowY = style.overflowY || shortY;
                if (!["visible", ""].includes(overflowX)) {
                    x = Math.max(x, box.x);
                    right = Math.min(right, box.x + box.width);
                }
                if (!["visible", ""].includes(overflowY)) {
                    y = Math.max(y, box.y);
                    bottom = Math.min(bottom, box.y + box.height);
                }
            }
            if (["absolute", "fixed"].includes(style.position))
                escape = escape === "fixed" ? "fixed" : style.position;
        }
        return right > x && bottom > y
            ? { x, y, width: right - x, height: bottom - y }
            : null;
    };
    // Where a text node paints: its line boxes (Range client rects, which
    // include transforms and overflow), or `undefined` when the DOM gives
    // no text geometry at all; then (a DOM without text layout; browsers
    // always provide it) the box of its parent element stands in.
    const textRects = (node) => {
        const range = document.createRange?.();
        if (!range || typeof range.getClientRects !== "function") {
            const parent = node.parentElement;
            return parent && hasBox(parent)
                ? [parent.getBoundingClientRect()]
                : [];
        }
        try {
            range.selectNodeContents(node);
            return [...range.getClientRects()].filter(
                (rect) => rect.width > 0 && rect.height > 0,
            );
        } catch {
            return []; // No geometry: unprovable, so the write is refused.
        }
    };
    // Everything a registered region can paint, as covered findings whose
    // boxes the writer must prove masked: its own box (if it has one) and,
    // whether or not it has one, the visible part of every shown element
    // inside it (open shadow roots included) and of every visible text
    // node's line boxes, wherever they lie (overflowing, transformed,
    // positioned). Visible text with no geometry to prove is reported
    // without a box, which refuses every write. A suppressed region or
    // subtree (`display: none`, `opacity: 0`) paints nothing.
    const regionCoverage = (region) => {
        if (isSuppressed(region)) return [];
        const { testId } = describe(region);
        const piece = (box) => ({
            kind: "registered-region",
            covered: true,
            testId,
            box: box && {
                x: box.x,
                y: box.y,
                width: box.width,
                height: box.height,
            },
        });
        const pieces = hasBox(region)
            ? [piece(region.getBoundingClientRect())]
            : [];
        const walk = (node) => {
            const children = [
                ...node.childNodes,
                ...(node.shadowRoot ? node.shadowRoot.childNodes : []),
            ];
            for (const child of children) {
                if (child.nodeType === 3) {
                    const parent = parentAcrossShadow(child);
                    if (
                        !/\S/.test(child.textContent ?? "") ||
                        !(parent instanceof Element) ||
                        getComputedStyle(parent).visibility === "hidden"
                    )
                        continue;
                    const rects = textRects(child);
                    if (!rects.length) pieces.push(piece(null));
                    for (const rect of rects) {
                        const part = visiblePart(rect, parent, null);
                        if (part) pieces.push(piece(part));
                    }
                    continue;
                }
                if (child.nodeType !== 1) continue;
                const style = getComputedStyle(child);
                if (style.display === "none" || transparent(style)) continue;
                if (hasBox(child) && style.visibility !== "hidden") {
                    const part = visiblePart(
                        child.getBoundingClientRect(),
                        parentAcrossShadow(child),
                        style.position,
                    );
                    if (part) pieces.push(piece(part));
                }
                walk(child);
            }
        };
        walk(region);
        return pieces;
    };
    const scan = (root) => {
        for (const path of root.querySelectorAll("svg path")) {
            const runs = (path.getAttribute("d") ?? "").match(
                /M\d+ \d+h\d+v1h-\d+z/g,
            );
            const svg = path.closest("svg");
            if (runs && runs.length >= 20 && svg && isShown(svg))
                findings.push({ kind: "qr-svg", ...describe(svg) });
        }
        // Registered regions: the public scan above skips everything inside
        // them, so everything inside them that can paint must be proven
        // masked instead (`regionCoverage`).
        for (const selector of config.selectors)
            for (const region of root.querySelectorAll(selector))
                findings.push(...regionCoverage(region));
        // Text owned directly by a shadow root flows like a block's.
        if (root.host) readFlow(root, root.host);
        for (const element of [
            ...(root instanceof Element ? [root] : []),
            ...root.querySelectorAll("*"),
        ])
            if (!isInlineLevel(element)) readFlow(element, element);
        for (const field of root.querySelectorAll("input, textarea, select"))
            candidate(
                "field-",
                field.tagName === "SELECT"
                    ? [...field.selectedOptions].map((o) => o.text).join(" ")
                    : field.value,
                field,
            );
        for (const element of root.querySelectorAll("[placeholder], [alt]"))
            for (const name of ["placeholder", "alt"])
                candidate("attribute-", element.getAttribute(name), element);
        for (const frame of root.querySelectorAll(config.frames))
            if (isShown(frame)) visibleFrames += 1;
        for (const element of root.querySelectorAll("*"))
            if (element.shadowRoot) scan(element.shadowRoot);
    };
    scan(document.body ?? document.documentElement);
    return { findings, candidates, visibleFrames };
}

/**
 * Finds visible private content (see the file comment) in `page`'s main
 * document and every open shadow root, and counts visible frames: frame
 * elements found there, plus every child frame in Playwright's frame list
 * whose owner element is visible or cannot be resolved. Returns
 * `{ findings: [{ kind, covered, testId, box }], visibleFrames }`; never
 * page text.
 */
export async function detectPrivateScreenContent(page) {
    const scanned = await page.evaluate(scanPageForPrivateContent, {
        selectors: PRIVATE_SCREENSHOT_REGIONS.map((region) => region.selector),
        frames: FRAME_ELEMENTS,
        prefilter: PRIVATE_TEXT_PREFILTER.source,
    });
    const findings = [...scanned.findings];
    for (const { prefix, text, ...where } of scanned.candidates) {
        const kind = findPrivateTextKind(text);
        if (kind) findings.push({ kind: `${prefix}${kind}`, ...where });
    }
    let visibleFrames = scanned.visibleFrames;
    for (const frame of page.frames()) {
        if (frame === page.mainFrame()) continue;
        let visible = true;
        try {
            const owner = await frame.frameElement();
            const box = await owner.boundingBox();
            visible =
                Boolean(box && box.width > 0 && box.height > 0) &&
                (await owner.isVisible());
            await owner.dispose();
        } catch {
            visible = true; // Unresolvable owner: fail closed.
        }
        if (visible) visibleFrames += 1;
    }
    return { findings, visibleFrames };
}

/** The page of a page, locator or element handle (awaiting the owner frame). */
async function pageOf(target) {
    if (typeof target.goto === "function") return target;
    if (typeof target.page === "function") return target.page();
    if (typeof target.ownerFrame === "function") {
        const frame = await target.ownerFrame();
        return frame ? frame.page() : null;
    }
    return null;
}

/**
 * The area the screenshot shows, in viewport CSS pixels (`x`, `y` of its
 * top-left, `width`, `height`), or null when it cannot be known (then the
 * screenshot is refused).
 */
async function screenshotFrame(target, page, options) {
    if (target === page && options.clip) {
        // A page clip is in viewport CSS pixels (Playwright trims it to the
        // viewport); `fullPage` with a clip is refused before this.
        const viewport =
            page.viewportSize() ??
            (await page.evaluate(() => ({
                width: window.innerWidth,
                height: window.innerHeight,
            })));
        const x = Math.max(0, options.clip.x);
        const y = Math.max(0, options.clip.y);
        return {
            x,
            y,
            width:
                Math.min(options.clip.x + options.clip.width, viewport.width) -
                x,
            height:
                Math.min(
                    options.clip.y + options.clip.height,
                    viewport.height,
                ) - y,
        };
    }
    if (target === page) {
        const size = await page.evaluate(() => ({
            x: window.scrollX,
            y: window.scrollY,
            width: window.innerWidth,
            height: window.innerHeight,
            pageWidth: document.documentElement.scrollWidth,
            pageHeight: document.documentElement.scrollHeight,
        }));
        if (options.fullPage)
            return {
                x: -size.x,
                y: -size.y,
                width: size.pageWidth,
                height: size.pageHeight,
            };
        const viewport = page.viewportSize() ?? size;
        return { x: 0, y: 0, width: viewport.width, height: viewport.height };
    }
    return (await target.boundingBox()) ?? null;
}

function intersects(box, frame) {
    // A finding without a box (a region whose painting cannot be located)
    // counts as intersecting every capture.
    if (!box) return true;
    return (
        box.x < frame.x + frame.width &&
        box.x + box.width > frame.x &&
        box.y < frame.y + frame.height &&
        box.y + box.height > frame.y
    );
}

/**
 * Requires positive painted evidence for every finding the capture shows:
 * the device pixels wholly inside the finding's visible part (its
 * intersection with `frame`) must all be the mask color, inset by 2 CSS px
 * where the part is wide enough (mask edges may blend), else 1, else 0. A
 * visible part too thin to hold one whole device pixel, or a finding with
 * no box, refuses (`mask-not-proven`): no visible intersection is ever
 * passed with zero pixels checked. Horizontal and vertical scales come
 * from the image and the frame separately (device scale, clips).
 */
function assertMaskPainted(png, frame, findings) {
    const sx = png.width / frame.width;
    const sy = png.height / frame.height;
    if (!(Number.isFinite(sx) && sx > 0 && Number.isFinite(sy) && sy > 0))
        throw new ScreenshotPrivacyError("mask-not-proven");
    for (const finding of findings) {
        if (!finding.box)
            throw new ScreenshotPrivacyError(
                "mask-not-proven",
                describeFindings([finding]),
            );
        const { box } = finding;
        const left = Math.max(box.x, frame.x) - frame.x;
        const right =
            Math.min(box.x + box.width, frame.x + frame.width) - frame.x;
        const top = Math.max(box.y, frame.y) - frame.y;
        const bottom =
            Math.min(box.y + box.height, frame.y + frame.height) - frame.y;
        if (right <= left || bottom <= top) continue; // Not in this capture.
        let area = null;
        for (const inset of [2, 1, 0]) {
            const candidate = {
                x0: Math.max(0, Math.ceil((left + inset) * sx)),
                x1: Math.min(png.width, Math.floor((right - inset) * sx)),
                y0: Math.max(0, Math.ceil((top + inset) * sy)),
                y1: Math.min(png.height, Math.floor((bottom - inset) * sy)),
            };
            if (candidate.x1 > candidate.x0 && candidate.y1 > candidate.y0) {
                area = candidate;
                break;
            }
        }
        if (!area)
            throw new ScreenshotPrivacyError(
                "mask-not-proven",
                describeFindings([finding]),
            );
        for (let y = area.y0; y < area.y1; y += 1)
            for (let x = area.x0; x < area.x1; x += 1) {
                const i = (y * png.width + x) * 4;
                const off =
                    Math.abs(png.data[i] - MASK_RGB[0]) +
                    Math.abs(png.data[i + 1] - MASK_RGB[1]) +
                    Math.abs(png.data[i + 2] - MASK_RGB[2]);
                if (off > 24)
                    throw new ScreenshotPrivacyError(
                        "mask-not-proven",
                        describeFindings([finding]),
                    );
            }
    }
}

/**
 * Captures `target` (page, locator or element handle) with the private
 * regions masked, checks the image in memory and writes it to
 * `options.path`. Throws `ScreenshotPrivacyError` (and writes nothing) for
 * any refusal in the file comment. Returns the written buffer.
 */
export async function writePrivacyMaskedScreenshot(
    target,
    originalScreenshot,
    options,
) {
    for (const key of Object.keys(options))
        if (!WRITTEN_SCREENSHOT_OPTIONS.has(key))
            throw new ScreenshotPrivacyError("unsupported-option", key);
    const { path, ...rest } = options;
    if (rest.type !== undefined && rest.type !== "png")
        throw new ScreenshotPrivacyError("unsupported-option", "type");
    const page = await pageOf(target);
    if (!page) throw new ScreenshotPrivacyError("mask-not-proven");
    if (rest.fullPage && target !== page)
        throw new ScreenshotPrivacyError("unsupported-option", "fullPage");
    if (rest.clip && (target !== page || rest.fullPage))
        throw new ScreenshotPrivacyError("unsupported-option", "clip");
    const frame = await screenshotFrame(target, page, rest);
    if (!frame || frame.width <= 0 || frame.height <= 0)
        throw new ScreenshotPrivacyError("mask-not-proven");
    const { findings: all, visibleFrames } =
        await detectPrivateScreenContent(page);
    if (visibleFrames > 0)
        throw new ScreenshotPrivacyError("unsupported-frame");
    const findings = all.filter((finding) => intersects(finding.box, frame));
    const uncovered = findings.filter((finding) => !finding.covered);
    if (uncovered.length)
        throw new ScreenshotPrivacyError(
            "private-content-outside-regions",
            describeFindings(uncovered),
        );
    const buffer = await originalScreenshot.call(target, {
        ...rest,
        type: "png",
        // Each region and every element inside it, so content that leaves
        // the region's box (overflowing, transformed, positioned) is masked
        // too; text that leaves every box still has to be proven.
        mask: [
            ...PRIVATE_SCREENSHOT_REGIONS.flatMap((region) => [
                page.locator(region.selector),
                page.locator(`${region.selector} *`),
            ]),
            ...(rest.mask ?? []),
        ],
        maskColor: PRIVATE_REGION_MASK_COLOR,
    });
    const png = PNG.sync.read(buffer);
    if (detectQrFinderPatterns(png).found)
        throw new ScreenshotPrivacyError("qr-visible");
    assertMaskPainted(png, frame, findings);
    // The page may have changed between the check and the capture: check
    // the captured state again before writing.
    const after = await detectPrivateScreenContent(page);
    if (after.visibleFrames > 0)
        throw new ScreenshotPrivacyError("unsupported-frame");
    const appeared = after.findings.filter(
        (finding) => !finding.covered && intersects(finding.box, frame),
    );
    if (appeared.length)
        throw new ScreenshotPrivacyError(
            "private-content-outside-regions",
            describeFindings(appeared),
        );
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, buffer);
    return buffer;
}

const patchedPrototypes = new WeakSet();

function patchScreenshotMethod(prototype) {
    if (!prototype || patchedPrototypes.has(prototype)) return;
    patchedPrototypes.add(prototype);
    const original = prototype.screenshot;
    prototype.screenshot = function screenshot(options = {}) {
        if (!options.path) return original.call(this, options);
        return writePrivacyMaskedScreenshot(this, original, options);
    };
    if (typeof prototype.pdf === "function")
        prototype.pdf = async () => {
            throw new ScreenshotPrivacyError("unsupported-option", "pdf");
        };
}

async function patchScreenshotPrototypes(page) {
    patchScreenshotMethod(Object.getPrototypeOf(page));
    patchScreenshotMethod(Object.getPrototypeOf(page.locator("html")));
    const handle = await page.evaluateHandle(() => document.documentElement);
    const element = handle.asElement();
    if (element) patchScreenshotMethod(Object.getPrototypeOf(element));
    await handle.dispose();
}

/**
 * Makes every screenshot written from `context` go through
 * `writePrivacyMaskedScreenshot`. Patches the Playwright Page, Locator and
 * ElementHandle classes once per process (all pages, popups and contexts
 * share them) before the context's first page is handed out.
 */
export async function installScreenshotPrivacyGuard(context) {
    const newPage = context.newPage.bind(context);
    context.newPage = async (...args) => {
        const page = await newPage(...args);
        await patchScreenshotPrototypes(page);
        return page;
    };
    context.on("page", (page) => {
        patchScreenshotPrototypes(page).catch(() => {});
    });
}
