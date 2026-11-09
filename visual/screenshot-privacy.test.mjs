// `node --test visual/screenshot-privacy.test.mjs`: the screenshot privacy
// guard's logic without a browser: refusals, the QR detector, and the
// in-page scanner run against a faithful DOM (jsdom, with a fixed layout box
// since jsdom has no layout; visibility and frames by computed style). The
// browser proofs are in screenshot-privacy.browser.test.mjs and need an OS
// sandbox. Synthetic payloads only; the QR codes encode made-up strings.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { PNG } from "pngjs";

import {
    PRIVATE_TEXT_PREFILTER,
    findPrivateTextKind,
} from "./credential-grammar.mjs";
import { detectQrFinderPatterns } from "./qr-finder-detector.mjs";
import {
    DIAGNOSTIC_TEST_IDS,
    FRAME_ELEMENTS,
    PRIVATE_CONTENT_KINDS,
    PRIVATE_SCREENSHOT_REGIONS,
    diagnosticTestId,
    scanPageForPrivateContent,
    writePrivacyMaskedScreenshot,
} from "./screenshot-privacy.mjs";

const QRCode = createRequire(import.meta.url)("qrcode");
const PAYLOAD = "synthetic-claim-payload-0000";

describe("QR finder detector", () => {
    test("finds a QR in both polarities and sizes, not in a gradient", async () => {
        for (const scale of [1, 2, 4]) {
            const png = PNG.sync.read(
                await QRCode.toBuffer(PAYLOAD, { scale, margin: 4 }),
            );
            assert.equal(
                detectQrFinderPatterns(png).found,
                true,
                `scale ${scale}`,
            );
            for (let i = 0; i < png.data.length; i += 4)
                for (let c = 0; c < 3; c++)
                    png.data[i + c] = 255 - png.data[i + c];
            assert.equal(
                detectQrFinderPatterns(png).found,
                true,
                `inverted ${scale}`,
            );
        }
        const gradient = new PNG({ width: 400, height: 300 });
        for (let i = 0; i < gradient.data.length; i += 4) {
            const x = (i / 4) % 400;
            gradient.data.set([x % 256, 120, (x * 3) % 256, 255], i);
        }
        assert.equal(detectQrFinderPatterns(gradient).found, false);
    });
});

describe("refusals that need no browser", () => {
    test("unsupported options refuse before anything is captured or written", async () => {
        const never = () => {
            throw new Error("must not capture");
        };
        for (const option of [
            { clip: { x: 0, y: 0, width: 1, height: 1 }, fullPage: true },
            { omitBackground: true },
            { style: "*{}" },
            { quality: 50 },
            { type: "jpeg" },
        ])
            await assert.rejects(
                // A page-shaped stand-in: refusals happen before it is used.
                writePrivacyMaskedScreenshot({ goto: never }, never, {
                    path: "/never/written.png",
                    ...option,
                }),
                (error) =>
                    error.name === "ScreenshotPrivacyError" &&
                    error.code === "unsupported-option",
            );
    });

    test("diagnostics name only allowlisted test IDs", () => {
        assert.equal(
            diagnosticTestId("pairing-page-link"),
            "pairing-page-link",
        );
        assert.equal(
            diagnosticTestId("SyntheticSecretTestId0123456789abcdef"),
            "unknown",
        );
        assert.equal(diagnosticTestId(null), "unknown");
        for (const id of DIAGNOSTIC_TEST_IDS) assert.match(id, /^[a-z-]+$/);
    });

    test("the registry names a reason for every region", () => {
        for (const region of PRIVATE_SCREENSHOT_REGIONS) {
            assert.ok(region.selector.startsWith("[data-testid"));
            assert.ok(region.reason.length > 10);
        }
    });
});

describe("refusal vocabulary", () => {
    test("every kind it reports has field and attribute variants; every frame element kind is listed", () => {
        for (const kind of [
            "credential-token",
            "app-link",
            "handoff-link",
            "deeply-encoded",
        ])
            for (const variant of [kind, `field-${kind}`, `attribute-${kind}`])
                assert.ok(PRIVATE_CONTENT_KINDS.includes(variant), variant);
        assert.deepEqual(FRAME_ELEMENTS.split(", "), [
            "iframe",
            "frame",
            "embed",
            "object",
            "portal",
            "fencedframe",
        ]);
    });
});

describe("in-page scanner on a DOM (jsdom)", () => {
    const { JSDOM } = createRequire(import.meta.url)("jsdom");
    const scan = (html) => {
        const { window } = new JSDOM(`<!doctype html><body>${html}</body>`, {
            runScripts: "outside-only",
            pretendToBeVisual: true,
        });
        // jsdom has no layout: every element gets a visible box.
        window.Element.prototype.getBoundingClientRect = () => ({
            x: 0,
            y: 0,
            width: 120,
            height: 20,
        });
        const config = {
            selectors: PRIVATE_SCREENSHOT_REGIONS.map((r) => r.selector),
            frames: FRAME_ELEMENTS,
            prefilter: PRIVATE_TEXT_PREFILTER.source,
        };
        // Plain JSON, as page.evaluate returns it (no jsdom-realm objects).
        const scanned = JSON.parse(
            JSON.stringify(
                window.eval(
                    `(${scanPageForPrivateContent.toString()})(${JSON.stringify(config)})`,
                ),
            ),
        );
        return {
            ...scanned,
            kinds: scanned.candidates
                .map(
                    (c) =>
                        `${c.prefix}${findPrivateTextKind(c.text) ?? "none"}${c.covered ? "@covered" : ""}`,
                )
                .concat(scanned.findings.map((f) => f.kind)),
        };
    };
    const inline = (text) => `<span style="display:inline">${text}</span>`;

    test("review r7 repro: a code split over adjacent inline spans is read whole", () => {
        for (const html of [
            `<div>${inline("Qv7kZr2m")}${inline("Lp9xWt4n")}</div>`,
            `<p>Code: ${inline("123456-")}${inline("234567-")}<b style="display:inline">345678</b></p>`,
            `<div>${inline(`<span style="display:inline-block">Qv7k</span>Zr2mLp9x`)}Wt4n</div>`,
        ])
            assert.ok(scan(html).kinds.includes("credential-token"), html);
    });

    test("review r8 repro: a display:none element between two visible halves has no box, so the code is read whole", () => {
        for (const html of [
            `<p>${inline("Qv7kZr2m")}<span style="display:none">ignored</span>${inline("Lp9xWt4n")}</p>`,
            `<p>${inline("Qv7kZr2m")}<span style="display:none"><b>x</b><i style="display:block">y</i></span>Lp9xWt4n</p>`,
            // A visible descendant of a visibility:hidden span paints.
            `<p>Qv7kZr2m<span style="display:inline;visibility:hidden"><span style="display:inline;visibility:visible">Lp9xWt4n</span></span></p>`,
        ])
            assert.ok(scan(html).kinds.includes("credential-token"), html);
    });

    test("separate blocks, a <br>, hidden-but-laid-out text, opacity 0 or a private region break the flow (no false join)", () => {
        for (const html of [
            "<div><div>Qv7kZr2m</div><div>Lp9xWt4n</div></div>",
            "<p>Qv7kZr2m<br>Lp9xWt4n</p>",
            `<p>${inline("Qv7kZr2m")}<span style="display:inline;visibility:hidden">x</span>${inline("Lp9xWt4n")}</p>`,
            `<p>${inline("Qv7kZr2m")}<span style="display:inline;opacity:0">x</span>${inline("Lp9xWt4n")}</p>`,
            `<p>${inline("Qv7kZr2m")}<span style="display:inline" data-testid="desktop-sign-in-code">SyntheticCovered0</span>${inline("Lp9xWt4n")}</p>`,
        ])
            assert.equal(
                scan(html).kinds.filter((k) => k === "credential-token").length,
                0,
                html,
            );
    });

    test("covered content is reported covered; open shadow roots, fields, attributes and frames are scanned", () => {
        // A registered region is reported as such (covered) whatever it
        // holds; its text never joins the public flow.
        const covered = scan(
            '<div data-testid="desktop-sign-in-code">Qv7kZr2mLp9xWt4n</div>',
        );
        assert.ok(covered.kinds.length >= 1);
        assert.ok(covered.kinds.every((kind) => kind === "registered-region"));
        assert.ok(covered.findings.every((finding) => finding.covered));
        const { window } = new JSDOM(
            "<!doctype html><body><div id=h></div></body>",
            {
                runScripts: "outside-only",
            },
        );
        window.Element.prototype.getBoundingClientRect = () => ({
            x: 0,
            y: 0,
            width: 9,
            height: 9,
        });
        window.document
            .getElementById("h")
            .attachShadow({ mode: "open" }).innerHTML =
            `<p>${inline("Qv7kZr2m")}${inline("Lp9xWt4n")}</p><div id=i></div><iframe></iframe>`;
        window.document
            .getElementById("h")
            .shadowRoot.getElementById("i")
            .attachShadow({ mode: "open" }).innerHTML = "<embed>";
        const nested = window.eval(
            `(${scanPageForPrivateContent.toString()})(${JSON.stringify({
                selectors: [],
                frames: FRAME_ELEMENTS,
                prefilter: PRIVATE_TEXT_PREFILTER.source,
            })})`,
        );
        assert.equal(nested.visibleFrames, 2);
        assert.ok(nested.candidates.some((c) => findPrivateTextKind(c.text)));
        const fields = scan(
            '<input value="Qv7kZr2mLp9xWt4n"><input placeholder="123456-234567-345678"><img alt="x">',
        );
        assert.ok(fields.kinds.includes("field-credential-token"));
        assert.ok(fields.kinds.includes("attribute-credential-token"));
    });
});

describe("registered regions must be proven masked before any byte is written (real writer, DOM, synthetic captures)", () => {
    const { JSDOM } = createRequire(import.meta.url)("jsdom");
    const VIEW = { width: 390, height: 200 };
    /**
     * A page stand-in: the real scanner on a jsdom DOM; element boxes from
     * `data-box="x,y,w,h"`. jsdom has no text layout: with `textGeometry`,
     * Range client rects (text line boxes) come from the text's parent's
     * `data-text-box="x,y,w,h;…"` (else its `data-box`; `none` gives no
     * rects) and are counted in `page.geometry.rangeCalls`, so a test can
     * prove which path ran; `setup(window)` can add shadow roots.
     */
    const pageFor = (html, { textGeometry = false, setup } = {}) => {
        const { window } = new JSDOM(`<!doctype html><body>${html}</body>`, {
            runScripts: "outside-only",
        });
        const boxes = (value) =>
            value === "none"
                ? []
                : value.split(";").map((one) => {
                      const [x, y, width, height] = one.split(",").map(Number);
                      return { x, y, width, height };
                  });
        window.Element.prototype.getBoundingClientRect = function box() {
            return boxes(this.getAttribute("data-box") ?? "0,0,390,200")[0];
        };
        const geometry = { rangeCalls: 0 };
        if (textGeometry)
            window.Range.prototype.getClientRects = function rects() {
                geometry.rangeCalls += 1;
                const parent =
                    this.startContainer.parentElement ??
                    this.startContainer.parentNode?.host;
                return boxes(
                    parent.getAttribute("data-text-box") ??
                        parent.getAttribute("data-box") ??
                        "0,0,390,200",
                );
            };
        setup?.(window);
        const config = {
            selectors: PRIVATE_SCREENSHOT_REGIONS.map((r) => r.selector),
            frames: FRAME_ELEMENTS,
            prefilter: PRIVATE_TEXT_PREFILTER.source,
        };
        const main = {};
        return {
            geometry,
            goto() {},
            viewportSize: () => VIEW,
            evaluate: async (fn) =>
                fn.name === "scanPageForPrivateContent"
                    ? JSON.parse(
                          JSON.stringify(
                              window.eval(
                                  `(${scanPageForPrivateContent.toString()})(${JSON.stringify(config)})`,
                              ),
                          ),
                      )
                    : { x: 0, y: 0, ...VIEW, pageWidth: 390, pageHeight: 200 },
            frames: () => [main],
            mainFrame: () => main,
            locator: () => ({}),
        };
    };
    /** A synthetic capture: white, with magenta painted in `boxes`. */
    const capture = (boxes) => async () => {
        const png = new PNG(VIEW);
        for (let y = 0; y < VIEW.height; y++)
            for (let x = 0; x < VIEW.width; x++) {
                const painted = boxes.some(
                    (b) =>
                        x >= b.x &&
                        x < b.x + b.width &&
                        y >= b.y &&
                        y < b.y + b.height,
                );
                png.data.set(
                    painted ? [255, 0, 255, 255] : [255, 255, 255, 255],
                    (y * VIEW.width + x) * 4,
                );
            }
        return PNG.sync.write(png);
    };
    const dir = mkdtempSync(join(tmpdir(), "mask-proof-"));
    after(() => rmSync(dir, { recursive: true, force: true }));
    const CODE = "Qv7kZr2mLp9xWt4n";
    const cases = {
        "text-only region (review r8 repro)": `<div data-testid="desktop-sign-in-code" data-box="10,10,200,26">${CODE}</div>`,
        "field in a region": `<div data-testid="pairing-page-link" data-box="10,40,300,30"><input data-box="12,42,296,26" value="${CODE}"></div>`,
        "region nested in a visible block": `<section data-box="0,0,390,200"><p data-box="0,60,390,40">Code: <span style="display:inline" data-testid="desktop-sign-in-code" data-box="60,64,180,26">${CODE}</span></p></section>`,
        "region partly above the viewport": `<div data-testid="desktop-sign-in-code" data-box="10,-12,200,30">${CODE}</div>`,
        "hidden text in a laid-out region": `<div data-testid="desktop-sign-in-code" data-box="10,10,200,26" style="visibility:hidden"><span style="display:inline;visibility:visible" data-box="12,12,180,20">${CODE}</span></div>`,
    };
    const boxOf = (html) =>
        [
            ...html.matchAll(
                /data-testid="(?:desktop-sign-in-code|pairing-page-link)" data-box="([^"]+)"/g,
            ),
        ].map((m) => {
            const [x, y, width, height] = m[1].split(",").map(Number);
            return { x, y, width, height };
        });

    for (const [name, html] of Object.entries(cases)) {
        test(`${name}: an unpainted capture refuses (mask-not-proven) and writes nothing`, async () => {
            const file = join(
                dir,
                `${name.replace(/\W+/g, "-")}-unpainted.png`,
            );
            await assert.rejects(
                writePrivacyMaskedScreenshot(pageFor(html), capture([]), {
                    path: file,
                }),
                (error) =>
                    error.code === "mask-not-proven" &&
                    !error.message.includes(CODE),
            );
            assert.equal(existsSync(file), false);
        });
        test(`${name}: a capture with the region painted is written`, async () => {
            const file = join(dir, `${name.replace(/\W+/g, "-")}-painted.png`);
            await writePrivacyMaskedScreenshot(
                pageFor(html),
                capture(boxOf(html)),
                { path: file },
            );
            assert.equal(existsSync(file), true);
        });
    }

    /** A synthetic capture of `width`×`height` device pixels; `boxes` (device px) painted magenta. */
    const sized =
        (width, height, boxes = []) =>
        async () => {
            const png = new PNG({ width, height });
            for (let y = 0; y < height; y++)
                for (let x = 0; x < width; x++)
                    png.data.set(
                        boxes.some(
                            (b) =>
                                x >= b.x &&
                                x < b.x + b.width &&
                                y >= b.y &&
                                y < b.y + b.height,
                        )
                            ? [255, 0, 255, 255]
                            : [255, 255, 255, 255],
                        (y * width + x) * 4,
                    );
            return PNG.sync.write(png);
        };
    const REGION = `<div data-testid="desktop-sign-in-code" data-box="10,10,200,24">${CODE}</div>`;
    /** Expects `mask-not-proven` and no file; returns the page (its geometry counter). */
    const refuses = async (html, captureFn, options, label, pageOptions) => {
        const file = join(dir, `${label}.png`);
        const page = pageFor(html, pageOptions);
        await assert.rejects(
            writePrivacyMaskedScreenshot(page, captureFn, {
                path: file,
                ...options,
            }),
            (error) => error.code === "mask-not-proven",
            label,
        );
        assert.equal(existsSync(file), false, `${label}: nothing written`);
        return page;
    };
    /** Expects the file written; returns the page (its geometry counter). */
    const writes = async (html, captureFn, options, label, pageOptions) => {
        const file = join(dir, `${label}.png`);
        const page = pageFor(html, pageOptions);
        await writePrivacyMaskedScreenshot(page, captureFn, {
            path: file,
            ...options,
        });
        assert.equal(existsSync(file), true, label);
        return page;
    };

    test("review r9 repro: a clip that shows one CSS pixel of a region needs that pixel painted; white refuses", async () => {
        const clip = { x: 0, y: 0, width: 11, height: 50 };
        await refuses(REGION, sized(11, 50), { clip }, "one-pixel-white");
        await writes(
            REGION,
            sized(11, 50, [{ x: 10, y: 10, width: 1, height: 24 }]),
            { clip },
            "one-pixel-painted",
        );
    });

    test("device scale 2: the one CSS pixel is two device pixels, all checked", async () => {
        const clip = { x: 0, y: 0, width: 11, height: 50 };
        await refuses(
            REGION,
            sized(22, 100, [{ x: 20, y: 20, width: 1, height: 48 }]),
            { clip },
            "scale2-half-painted",
        );
        await writes(
            REGION,
            sized(22, 100, [{ x: 20, y: 20, width: 2, height: 48 }]),
            { clip },
            "scale2-painted",
        );
    });

    test("a visible part thinner than one whole device pixel (fractional offsets) refuses even when painted", async () => {
        const thin = `<div data-testid="desktop-sign-in-code" data-box="10.2,10,200,24">${CODE}</div>`;
        await refuses(
            thin,
            sized(11, 50, [{ x: 0, y: 0, width: 11, height: 50 }]),
            { clip: { x: 0, y: 0, width: 10.5, height: 50 } },
            "subpixel-sliver",
        );
    });

    test("a region crossing a clip's bottom edge is proven over its visible rows; outside the clip it is not in the capture", async () => {
        const clip = { x: 0, y: 0, width: 390, height: 20 };
        await refuses(REGION, sized(390, 20), { clip }, "clip-bottom-white");
        await writes(
            REGION,
            sized(390, 20, [{ x: 10, y: 10, width: 200, height: 10 }]),
            { clip },
            "clip-bottom-painted",
        );
        await writes(
            REGION,
            sized(100, 50),
            { clip: { x: 250, y: 100, width: 100, height: 50 } },
            "clip-elsewhere",
        );
    });

    test("review r9 repro: a display:contents region (no box) with a visible child is proven through the child; white refuses", async () => {
        for (const [label, html] of [
            [
                "contents-child",
                `<div data-testid="desktop-sign-in-code" style="display:contents" data-box="0,0,0,0"><span style="display:inline" data-box="10,10,200,24">${CODE}</span></div>`,
            ],
            [
                "zero-box-overflow-child",
                `<div data-testid="desktop-sign-in-code" data-box="10,10,0,0"><span style="display:inline" data-box="10,10,200,24">${CODE}</span></div>`,
            ],
            [
                "contents-hidden-visible-child",
                `<div data-testid="desktop-sign-in-code" style="display:contents;visibility:hidden" data-box="0,0,0,0"><span style="display:inline;visibility:visible" data-box="10,10,200,24">${CODE}</span></div>`,
            ],
            [
                "nested-contents",
                `<div data-testid="desktop-sign-in-code" style="display:contents" data-box="0,0,0,0"><div style="display:contents" data-box="0,0,0,0"><b style="display:inline" data-box="10,10,200,24">${CODE}</b></div></div>`,
            ],
        ]) {
            await refuses(html, sized(390, 200), {}, `${label}-white`);
            await writes(
                html,
                sized(390, 200, [{ x: 10, y: 10, width: 200, height: 24 }]),
                {},
                `${label}-painted`,
            );
        }
    });

    test("visible text in a region with no box anywhere to prove refuses every write, even a fully painted one", async () => {
        for (const [label, html] of [
            [
                "contents-direct-text",
                `<div data-testid="desktop-sign-in-code" style="display:contents" data-box="0,0,0,0">${CODE}</div>`,
            ],
            [
                "contents-text-in-contents",
                `<div data-testid="desktop-sign-in-code" style="display:contents" data-box="0,0,0,0"><span style="display:contents" data-box="0,0,0,0">${CODE}</span></div>`,
            ],
        ])
            await refuses(
                html,
                sized(390, 200, [{ x: 0, y: 0, width: 390, height: 200 }]),
                {},
                label,
            );
    });

    // Review r10: whatever a registered region paints must be proven masked,
    // inside its own box or not.
    const TRANSFORMED = `<div data-testid="desktop-sign-in-code" style="position:absolute;left:10px;top:10px;width:40px;height:20px;overflow:visible" data-box="10,10,40,20"><span style="display:inline-block;width:200px;height:24px;transform:translate(110px,50px)" data-box="120,60,200,24">${CODE}</span></div>`;
    const PARENT = { x: 10, y: 10, width: 40, height: 20 };
    const CHILD = { x: 120, y: 60, width: 200, height: 24 };

    test("review r10 repro: a transformed child outside a positive region box is refused when only the region is painted; proven when both are", async () => {
        // Both text paths, each proven to have run: Range client rects
        // (counted) and the parent-box fallback (no Range geometry at all).
        for (const textGeometry of [false, true]) {
            const refused = await refuses(
                TRANSFORMED,
                sized(390, 200, [PARENT]),
                {},
                `transformed-parent-only-${textGeometry}`,
                { textGeometry },
            );
            const written = await writes(
                TRANSFORMED,
                sized(390, 200, [PARENT, CHILD]),
                {},
                `transformed-both-${textGeometry}`,
                { textGeometry },
            );
            for (const page of [refused, written])
                if (textGeometry)
                    assert.ok(page.geometry.rangeCalls > 0, "Range used");
                else assert.equal(page.geometry.rangeCalls, 0, "fallback used");
        }
    });

    test("direct text overflowing a positive region box must be proven where its line boxes are", async () => {
        const overflow = `<div data-testid="desktop-sign-in-code" data-box="10,10,40,20" data-text-box="10,10,300,20">${CODE}</div>`;
        await refuses(
            overflow,
            sized(390, 200, [PARENT]),
            {},
            "direct-overflow-parent-only",
            { textGeometry: true },
        );
        await writes(
            overflow,
            sized(390, 200, [{ x: 10, y: 10, width: 300, height: 20 }]),
            {},
            "direct-overflow-proven",
            { textGeometry: true },
        );
        // Mixed: boxed child inside, direct text outside: both must be proven.
        const mixed = `<div data-testid="desktop-sign-in-code" data-box="10,10,200,24" data-text-box="10,40,200,20">${CODE}<b style="display:inline" data-box="12,12,100,20">child</b></div>`;
        await refuses(
            mixed,
            sized(390, 200, [{ x: 10, y: 10, width: 200, height: 24 }]),
            {},
            "mixed-direct-outside",
            { textGeometry: true },
        );
        await writes(
            mixed,
            sized(390, 200, [{ x: 10, y: 10, width: 200, height: 54 }]),
            {},
            "mixed-direct-proven",
            { textGeometry: true },
        );
    });

    test("visible text with no geometry refuses every write, even fully painted (no blanket refusal elsewhere)", async () => {
        const noRects = `<div data-testid="desktop-sign-in-code" data-box="10,10,200,24" data-text-box="none">${CODE}</div>`;
        await refuses(
            noRects,
            sized(390, 200, [{ x: 0, y: 0, width: 390, height: 200 }]),
            {},
            "text-no-geometry",
            { textGeometry: true },
        );
        await writes(
            `<p data-box="0,0,390,20">Safe text</p>`,
            sized(390, 200),
            {},
            "no-region-page",
            { textGeometry: true },
        );
    });

    test("a child outside the capture is not in it; a clip crossing it needs the crossed part painted", async () => {
        await writes(
            TRANSFORMED,
            sized(100, 50, [PARENT]),
            { clip: { x: 0, y: 0, width: 100, height: 50 } },
            "child-outside-clip",
        );
        const clip = { x: 0, y: 0, width: 150, height: 100 };
        await refuses(
            TRANSFORMED,
            sized(150, 100, [PARENT]),
            { clip },
            "child-crossing-clip-unpainted",
        );
        await writes(
            TRANSFORMED,
            sized(150, 100, [PARENT, { x: 120, y: 60, width: 30, height: 24 }]),
            { clip },
            "child-crossing-clip-painted",
        );
    });

    test("content clipped away by an overflow:hidden ancestor needs no proof; an absolutely positioned child that may escape the clip does", async () => {
        // The (absolutely positioned) region's containing block clips it.
        const clipped = `<div style="position:relative;overflow:hidden" data-box="0,0,60,40">${TRANSFORMED}</div>`;
        await writes(
            clipped,
            sized(390, 200, [PARENT]),
            {},
            "ancestor-clipped",
        );
        // A static overflow:hidden ancestor does not clip an absolutely
        // positioned descendant, which may show outside it.
        await refuses(
            `<div style="overflow:hidden" data-box="0,0,60,40">${TRANSFORMED}</div>`,
            sized(390, 200, [PARENT]),
            {},
            "absolute-region-escapes-static-clip",
        );
        const escaping = `<div style="overflow:hidden" data-box="0,0,60,40"><div data-testid="desktop-sign-in-code" data-box="10,10,40,20"><span style="position:absolute" data-box="120,60,200,24">${CODE}</span></div></div>`;
        await refuses(
            escaping,
            sized(390, 200, [PARENT]),
            {},
            "absolute-child-escapes-clip",
        );
        // Fixed content escapes every clip but a transformed ancestor's.
        await refuses(
            `<div style="position:relative;overflow:hidden" data-box="0,0,60,40"><div data-testid="desktop-sign-in-code" data-box="10,10,40,20"><span style="position:fixed" data-box="120,60,200,24">${CODE}</span></div></div>`,
            sized(390, 200, [PARENT]),
            {},
            "fixed-child-escapes-clip",
        );
        await writes(
            `<div style="transform:translate(0px,0px);overflow:hidden" data-box="0,0,60,40"><div data-testid="desktop-sign-in-code" data-box="10,10,40,20"><span style="position:fixed" data-box="120,60,200,24">${CODE}</span></div></div>`,
            sized(390, 200, [PARENT]),
            {},
            "fixed-child-clipped-by-transformed",
        );
        // The region itself clips its overflow: only its box shows.
        const selfClipped = `<div data-testid="desktop-sign-in-code" style="overflow:hidden" data-box="10,10,40,20" data-text-box="10,10,300,20">${CODE}</div>`;
        await writes(
            selfClipped,
            sized(390, 200, [PARENT]),
            {},
            "region-clips-own-text",
            { textGeometry: true },
        );
    });

    test("nested public child inside, visibility overrides and shadow content: everything shown is proven, nothing more", async () => {
        const contained = `<div data-testid="desktop-sign-in-code" data-box="10,10,200,24"><span style="display:inline" data-box="12,12,60,20">label</span>${CODE}</div>`;
        await writes(
            contained,
            sized(390, 200, [{ x: 10, y: 10, width: 200, height: 24 }]),
            {},
            "contained-public-child",
            { textGeometry: true },
        );
        const override = `<div data-testid="desktop-sign-in-code" style="visibility:hidden" data-box="10,10,40,20"><span style="display:inline-block;visibility:visible" data-box="120,60,200,24">${CODE}</span><i style="display:inline-block" data-box="300,150,50,20">hidden</i></div>`;
        await refuses(
            override,
            sized(390, 200, [PARENT]),
            {},
            "override-child-unpainted",
            { textGeometry: true },
        );
        await writes(
            override,
            sized(390, 200, [PARENT, CHILD]),
            {},
            "override-child-painted",
            { textGeometry: true },
        );
        const shadow = {
            textGeometry: true,
            setup: (window) => {
                window.document
                    .getElementById("host")
                    .attachShadow({ mode: "open" }).innerHTML =
                    `<span data-box="120,60,200,24">${CODE}</span>`;
            },
        };
        const hosted = `<div data-testid="desktop-sign-in-code" data-box="10,10,40,20"><div id="host" data-box="10,10,40,20"></div></div>`;
        await refuses(
            hosted,
            sized(390, 200, [PARENT]),
            {},
            "shadow-child-unpainted",
            shadow,
        );
        await writes(
            hosted,
            sized(390, 200, [PARENT, CHILD]),
            {},
            "shadow-child-painted",
            shadow,
        );
    });

    test("review r11 repro: overflow:hidden on a box-less (display:contents) region clips nothing: its visible child must be proven", async () => {
        const fixture = `<div data-testid="desktop-sign-in-code" style="display:contents;overflow:hidden" data-box="0,0,0,0"><span style="display:inline" data-box="120,60,200,24">${CODE}</span></div>`;
        for (const textGeometry of [false, true]) {
            const page = await refuses(
                fixture,
                sized(390, 200),
                {},
                `contents-overflow-hidden-white-${textGeometry}`,
                { textGeometry },
            );
            if (textGeometry) assert.ok(page.geometry.rangeCalls > 0);
            await writes(
                fixture,
                sized(390, 200, [CHILD]),
                {},
                `contents-overflow-hidden-proven-${textGeometry}`,
                { textGeometry },
            );
        }
    });

    test("only a supported clipping box clips: inline, display:contents, table parts and zero-size boxes are ignored whatever their overflow", async () => {
        const inner = (style, box) =>
            `<div style="${style}" data-box="${box}"><div data-testid="desktop-sign-in-code" data-box="10,10,40,20"><b style="display:inline-block" data-box="120,60,200,24">${CODE}</b></div></div>`;
        // Supported: a block (or inline-block, flex, grid) box clips.
        for (const display of ["block", "inline-block", "flex", "grid"])
            await writes(
                inner(`display:${display};overflow:hidden`, "0,0,60,40"),
                sized(390, 200, [PARENT]),
                {},
                `clip-${display}`,
                { textGeometry: true },
            );
        // Unsupported or box-less: never trusted to clip.
        for (const [label, style, box] of [
            ["inline", "display:inline;overflow:hidden", "0,0,60,40"],
            ["contents", "display:contents;overflow:hidden", "0,0,0,0"],
            ["table-row", "display:table-row;overflow:hidden", "0,0,60,40"],
            ["zero-size-block", "display:block;overflow:hidden", "0,0,0,40"],
            [
                "uncomputed-display",
                "overflow:hidden;display:var(--x)",
                "0,0,60,40",
            ],
        ])
            await refuses(
                inner(style, box),
                sized(390, 200, [PARENT]),
                {},
                `no-clip-${label}`,
                { textGeometry: true },
            );
        // A positioned display:contents element is no containing block: an
        // absolute child keeps escaping the clips above it.
        await refuses(
            `<div style="overflow:hidden" data-box="0,0,60,40"><div style="display:contents;position:relative" data-box="0,0,0,0"><div data-testid="desktop-sign-in-code" data-box="10,10,40,20"><b style="position:absolute" data-box="120,60,200,24">${CODE}</b></div></div></div>`,
            sized(390, 200, [PARENT]),
            {},
            "contents-not-containing-block",
            { textGeometry: true },
        );
    });

    test("text whose geometry throws is unprovable: refused, never an uncaught error", async () => {
        const fixture = `<div data-testid="desktop-sign-in-code" data-box="10,10,200,24">${CODE}</div>`;
        await refuses(
            fixture,
            sized(390, 200, [{ x: 0, y: 0, width: 390, height: 200 }]),
            {},
            "range-throws",
            {
                setup: (window) => {
                    window.Range.prototype.getClientRects = () => {
                        throw new TypeError("synthetic");
                    };
                },
            },
        );
    });

    test("a truly hidden region (display:none, opacity:0) with no visible content needs no proof", async () => {
        for (const [label, html] of [
            [
                "none",
                `<p data-box="0,0,390,20">Safe text</p><div data-testid="desktop-sign-in-code" style="display:none" data-box="0,0,0,0"><span data-box="10,10,200,24">${CODE}</span></div>`,
            ],
            [
                "opacity",
                `<p data-box="0,0,390,20">Safe text</p><div data-testid="desktop-sign-in-code" style="opacity:0" data-box="10,10,200,24"><span data-box="10,10,200,24">${CODE}</span></div>`,
            ],
        ])
            await writes(html, sized(390, 200), {}, `hidden-${label}`);
    });

    test("a region with no layout (display:none) needs no proof; its text never counts as public", async () => {
        const file = join(dir, "no-layout.png");
        await writePrivacyMaskedScreenshot(
            pageFor(
                `<p data-box="0,0,390,20">Safe text</p><div data-testid="desktop-sign-in-code" style="display:none">${CODE}</div>`,
            ),
            capture([]),
            { path: file },
        );
        assert.equal(existsSync(file), true);
    });
});
