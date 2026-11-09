// `node --test visual/screenshot-privacy.browser.test.mjs`: written
// screenshots are masked before they reach disk, in-memory ones stay real
// for assertions, and anything private outside a registered region (by the
// app's credential grammar: letter-only, segmented and encoded codes too)
// or any visible frame (in open shadow roots, nested, and closed ones via
// Playwright's frame list) refuses the write. RUN ONLY INSIDE AN OS
// SANDBOX (it launches a browser).
// Synthetic payloads only; the QR codes encode made-up strings.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { PNG } from "pngjs";

import { detectQrFinderPatterns } from "./qr-finder-detector.mjs";
import { launchGuardedChromium } from "./verifier-network-guard.mjs";

const QRCode = createRequire(import.meta.url)("qrcode");
const PAYLOAD = "synthetic-claim-payload-0000";
const TOKEN = "SyntheticToken0Abcdefghijklmnopqrstuvwxyz123";
// Valid by the app's parsers (`credential-grammar.mjs`), invented here:
// a letter-only and a segmented 16-character desktop code, and a personal
// compartment ID (43 standard base64 characters) percent-encoded.
const LETTER_CODE = "qzxwvutrnmlkjhgf";
const SEGMENTED_CODE = "Qv7k-Zr2m-Lp9x-Wt4n";
const COMPARTMENT_ID = "Zq+9/Synthetic+Compartment/Id+Value0000000A";
const shadow = (mode, html) =>
    `<div id="host"></div><script>document.getElementById("host").attachShadow({ mode: "${mode}" }).innerHTML = ${JSON.stringify(html)};</script>`;

/** The app's QR markup: one SVG path of `M{x} {y}h{n}v1h-{n}z` runs. */
function appQrSvg(data, size = 180) {
    const qr = QRCode.create(data, { errorCorrectionLevel: "L" });
    const n = qr.modules.size;
    const runs = [];
    for (let y = 0; y < n; y++) {
        let x = 0;
        while (x < n) {
            if (!qr.modules.get(y, x)) {
                x++;
                continue;
            }
            const start = x;
            while (x < n && qr.modules.get(y, x)) x++;
            runs.push(`M${start} ${y}h${x - start}v1h-${x - start}z`);
        }
    }
    return `<svg width="${size}" height="${size}" viewBox="-4 -4 ${n + 8} ${n + 8}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${n + 8}" height="${n + 8}" fill="#fff"/><path d="${runs.join("")}" fill="#000"/></svg>`;
}

const page = (body) =>
    `<!doctype html><html><body style="margin:0;font:16px sans-serif;background:#eee"><h1 style="margin:16px">Pairing</h1>${body}<p style="margin:16px">Share this with someone you trust.</p></body></html>`;

const FIXTURES = {
    "/registered": page(
        `<div data-testid="pairing-page-qr-code" style="margin:16px;width:180px">${appQrSvg(PAYLOAD)}</div>` +
            `<div data-testid="desktop-sign-in-code" style="margin:16px">${TOKEN}</div>`,
    ),
    "/renamed-qr": page(
        `<div data-testid="pairing-page-qr-renamed" style="margin:16px;width:180px">${appQrSvg(PAYLOAD)}</div>`,
    ),
    "/loose-token": page(`<p data-testid="debug-line">${TOKEN}</p>`),
    "/loose-link": page(`<p>ryve://claim/${PAYLOAD}</p>`),
    "/qr-image": page(
        `<img data-testid="pairing-art" src="/qr.png" width="200" height="200">`,
    ),
    "/private-test-id": page(
        `<p data-testid="SyntheticSecretTestId0123456789abcdef">${TOKEN}</p>`,
    ),
    "/shadow-token": page(
        `<div id="host"></div><script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<p>${TOKEN}</p>";</script>`,
    ),
    "/iframe": page(
        `<iframe src="/registered" width="300" height="200"></iframe>`,
    ),
    "/letter-code": page(`<p>${LETTER_CODE}</p>`),
    "/segmented-code": page(`<p>${SEGMENTED_CODE}</p>`),
    "/encoded-compartment": page(
        `<p>${encodeURIComponent(COMPARTMENT_ID)}</p>`,
    ),
    "/placeholder-code": page(`<input placeholder="${LETTER_CODE}">`),
    // Review r8: a display:none element has no box; the halves are contiguous.
    "/hidden-inline-code": page(
        `<p>Qv7kZr2m<span style="display:none">ignored</span>Lp9xWt4n</p>`,
    ),
    // Review r11: overflow:hidden on a box-less region clips nothing.
    "/registered-contents-overflow-hidden": page(
        `<div data-testid="desktop-sign-in-code" style="display:contents;overflow:hidden"><span id="inner" style="display:inline-block;transform:translate(120px,40px)">${LETTER_CODE}</span></div>`,
    ),
    // Review r10: content painted outside the region's own box.
    "/registered-overflow": page(
        `<div style="position:relative;height:120px"><div data-testid="desktop-sign-in-code" style="position:absolute;left:10px;top:10px;width:40px;height:20px;overflow:visible"><span id="moved" style="display:inline-block;width:200px;height:24px;transform:translate(110px,50px)">${LETTER_CODE}</span></div></div>` +
            `<div style="position:relative;height:60px"><div data-testid="pairing-page-link" style="width:40px;height:20px;white-space:nowrap">${LETTER_CODE} ${LETTER_CODE}</div></div>`,
    ),
    // Review r9: a registered region without a box of its own.
    "/registered-contents": page(
        `<p>Code: <span data-testid="desktop-sign-in-code" style="display:contents"><b>${LETTER_CODE}</b></span></p>`,
    ),
    // Review r8: a text-only registered region must be proven painted.
    "/registered-text-nested": page(
        `<p>Code: <span data-testid="desktop-sign-in-code">${LETTER_CODE}</span> expires soon</p>`,
    ),
    "/shadow-iframe": page(
        shadow(
            "open",
            '<iframe src="/registered" width="300" height="200"></iframe>',
        ),
    ),
    "/nested-shadow-iframe": page(
        shadow(
            "open",
            '<div id="inner"></div><embed src="/registered" width="300" height="200">',
        ) +
            `<script>document.getElementById("host").shadowRoot.getElementById("inner").attachShadow({ mode: "open" }).innerHTML = '<iframe src="/registered" width="300" height="200"></iframe>';</script>`,
    ),
    "/closed-shadow-iframe": page(
        shadow(
            "closed",
            '<iframe src="/registered" width="300" height="200"></iframe>',
        ),
    ),
    "/object": page(
        `<object data="/registered" width="300" height="200"></object>`,
    ),
    "/hidden-iframe": page(
        `<iframe src="/registered" style="display:none"></iframe>`,
    ),
    "/tall": page(
        `<div style="height:1400px"></div><div data-testid="ryve-claim-qr-code" style="margin:16px;width:180px">${appQrSvg(PAYLOAD)}</div>`,
    ),
};

describe("screenshot privacy guard (real browser, loopback fixture)", () => {
    let server;
    let origin;
    let browser;
    let dir;
    before(async () => {
        const qrPng = await QRCode.toBuffer(PAYLOAD, { scale: 6, margin: 2 });
        server = createServer((request, response) => {
            if (request.url === "/qr.png") {
                response.writeHead(200, { "content-type": "image/png" });
                response.end(qrPng);
                return;
            }
            response.writeHead(200, { "content-type": "text/html" });
            response.end(FIXTURES[request.url] ?? page(""));
        });
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        origin = `http://127.0.0.1:${server.address().port}`;
        browser = await launchGuardedChromium();
        dir = mkdtempSync(join(tmpdir(), "screenshot-privacy-"));
    });
    after(async () => {
        await browser?.close();
        server?.close();
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    const open = async (path, viewport = { width: 390, height: 844 }) => {
        const context = await browser.newContext({ viewport });
        const target = await context.newPage();
        await target.goto(`${origin}${path}`);
        return { context, page: target };
    };
    const pixel = (png, x, y) => {
        const i = (y * png.width + x) * 4;
        return [png.data[i], png.data[i + 1], png.data[i + 2]];
    };

    test("in-memory screenshots stay unmasked for assertions", async () => {
        const { context, page: p } = await open("/registered");
        const png = PNG.sync.read(await p.screenshot());
        assert.equal(detectQrFinderPatterns(png).found, true);
        await context.close();
    });

    test("written screenshots mask registered regions and keep the layout", async () => {
        const { context, page: p } = await open("/registered");
        const file = join(dir, "registered.png");
        await p.screenshot({ path: file });
        const png = PNG.sync.read(readFileSync(file));
        assert.equal(detectQrFinderPatterns(png).found, false);
        const qrBox = await p.getByTestId("pairing-page-qr-code").boundingBox();
        assert.deepEqual(
            pixel(
                png,
                Math.round(qrBox.x + qrBox.width / 2),
                Math.round(qrBox.y + qrBox.height / 2),
            ),
            [255, 0, 255],
        );
        const codeBox = await p
            .getByTestId("desktop-sign-in-code")
            .boundingBox();
        assert.deepEqual(
            pixel(
                png,
                Math.round(codeBox.x + 4),
                Math.round(codeBox.y + codeBox.height / 2),
            ),
            [255, 0, 255],
        );
        // The rest of the page is still there (not a blank frame).
        const colors = new Set();
        for (let y = 0; y < png.height; y += 7)
            for (let x = 0; x < png.width; x += 7)
                colors.add(pixel(png, x, y).join(","));
        assert.ok(colors.size > 3, "labels and background survive");
        assert.equal(readFileSync(file).includes(Buffer.from(TOKEN)), false);
        await context.close();
    });

    test("a text-only registered region nested in a line is masked and proven before the write", async () => {
        const { context, page: p } = await open("/registered-text-nested");
        const file = join(dir, "registered-text-nested.png");
        await p.screenshot({ path: file });
        const png = PNG.sync.read(readFileSync(file));
        const box = await p.getByTestId("desktop-sign-in-code").boundingBox();
        assert.deepEqual(
            pixel(
                png,
                Math.round(box.x + box.width / 2),
                Math.round(box.y + box.height / 2),
            ),
            [255, 0, 255],
        );
        await context.close();
    });

    test("review r10: content outside a region's own box (transformed child, overflowing text) is masked and proven, or refused; never written unmasked", async () => {
        const { context, page: p } = await open("/registered-overflow");
        const file = join(dir, "registered-overflow.png");
        const moved = await p.locator("#moved").boundingBox();
        try {
            await p.screenshot({ path: file });
            const png = PNG.sync.read(readFileSync(file));
            assert.deepEqual(
                pixel(
                    png,
                    Math.round(moved.x + moved.width / 2),
                    Math.round(moved.y + moved.height / 2),
                ),
                [255, 0, 255],
            );
        } catch (error) {
            assert.equal(error.code, "mask-not-proven");
            assert.equal(existsSync(file), false);
        }
        await context.close();
    });

    test("review r11: a display:contents region with overflow:hidden is masked over its visible child, or refused; never written unmasked", async () => {
        const { context, page: p } = await open(
            "/registered-contents-overflow-hidden",
        );
        const file = join(dir, "registered-contents-overflow-hidden.png");
        const inner = await p.locator("#inner").boundingBox();
        try {
            await p.screenshot({ path: file });
            const png = PNG.sync.read(readFileSync(file));
            assert.deepEqual(
                pixel(
                    png,
                    Math.round(inner.x + inner.width / 2),
                    Math.round(inner.y + inner.height / 2),
                ),
                [255, 0, 255],
            );
        } catch (error) {
            assert.equal(error.code, "mask-not-proven");
            assert.equal(existsSync(file), false);
        }
        await context.close();
    });

    test("review r9: a display:contents region is either masked (its visible child painted) or refused; never written unmasked", async () => {
        const { context, page: p } = await open("/registered-contents");
        const file = join(dir, "registered-contents.png");
        const box = await p
            .locator('[data-testid="desktop-sign-in-code"] b')
            .boundingBox();
        try {
            await p.screenshot({ path: file });
            const png = PNG.sync.read(readFileSync(file));
            assert.deepEqual(
                pixel(
                    png,
                    Math.round(box.x + box.width / 2),
                    Math.round(box.y + box.height / 2),
                ),
                [255, 0, 255],
            );
        } catch (error) {
            assert.equal(error.code, "mask-not-proven");
            assert.equal(existsSync(file), false);
        }
        await context.close();
    });

    test("review r9: a clip showing one CSS pixel of a region is proven over that pixel, or refused", async () => {
        const { context, page: p } = await open("/registered");
        const box = await p.getByTestId("desktop-sign-in-code").boundingBox();
        const file = join(dir, "one-pixel-clip.png");
        const clip = {
            x: 0,
            y: Math.floor(box.y),
            width: Math.floor(box.x) + 1,
            height: Math.ceil(box.height),
        };
        try {
            await p.screenshot({ path: file, clip });
            const png = PNG.sync.read(readFileSync(file));
            assert.deepEqual(
                pixel(png, png.width - 1, Math.floor(png.height / 2)),
                [255, 0, 255],
            );
        } catch (error) {
            assert.equal(error.code, "mask-not-proven");
            assert.equal(existsSync(file), false);
        }
        await context.close();
    });

    test("locator and full-page screenshots are masked too", async () => {
        const { context, page: p } = await open("/tall");
        const full = join(dir, "full.png");
        await p.screenshot({ path: full, fullPage: true });
        assert.equal(
            detectQrFinderPatterns(PNG.sync.read(readFileSync(full))).found,
            false,
        );
        const element = join(dir, "element.png");
        await p.locator("body").screenshot({ path: element });
        assert.equal(
            detectQrFinderPatterns(PNG.sync.read(readFileSync(element))).found,
            false,
        );
        await context.close();
    });

    for (const [path, kind] of [
        ["/renamed-qr", "qr-svg"],
        ["/loose-token", "credential-token"],
        ["/loose-link", "app-link"],
        ["/letter-code", "credential-token"],
        ["/segmented-code", "credential-token"],
        ["/encoded-compartment", "credential-token"],
        ["/placeholder-code", "attribute-credential-token"],
        ["/hidden-inline-code", "credential-token"],
    ])
        test(`fails closed for ${kind} outside the registered regions (${path})`, async () => {
            const { context, page: p } = await open(path);
            const file = join(dir, `refused${path.replace("/", "-")}.png`);
            await assert.rejects(p.screenshot({ path: file }), (error) => {
                assert.equal(error.name, "ScreenshotPrivacyError");
                assert.match(error.message, new RegExp(kind));
                for (const raw of [PAYLOAD, TOKEN, LETTER_CODE, SEGMENTED_CODE])
                    assert.equal(error.message.includes(raw), false);
                return true;
            });
            assert.equal(existsSync(file), false, "nothing written");
            await context.close();
        });

    test("a QR drawn as pixels (no DOM marker) refuses the write", async () => {
        const { context, page: p } = await open("/qr-image");
        await p.locator("img").evaluate((img) => img.decode());
        const file = join(dir, "pixels.png");
        await assert.rejects(p.screenshot({ path: file }), {
            name: "ScreenshotPrivacyError",
        });
        assert.equal(existsSync(file), false);
        await context.close();
    });

    test("an element handle screenshot is masked; a detached one refuses without writing", async () => {
        const { context, page: p } = await open("/registered");
        const handle = await p.$("body");
        const file = join(dir, "handle.png");
        await handle.screenshot({ path: file });
        assert.equal(
            detectQrFinderPatterns(PNG.sync.read(readFileSync(file))).found,
            false,
        );
        const gone = await p.$("h1");
        await gone.evaluate((element) => element.remove());
        const goneFile = join(dir, "detached.png");
        await assert.rejects(gone.screenshot({ path: goneFile }), {
            name: "ScreenshotPrivacyError",
        });
        assert.equal(existsSync(goneFile), false);
        await context.close();
    });

    test("a private-looking test ID is never named; page errors and text never appear in the refusal", async () => {
        const { context, page: p } = await open("/private-test-id");
        await assert.rejects(
            p.screenshot({ path: join(dir, "id.png") }),
            (error) => {
                assert.equal(error.code, "private-content-outside-regions");
                assert.match(error.message, /test ID unknown/);
                for (const raw of ["SyntheticSecretTestId", TOKEN])
                    assert.equal(
                        `${error.message}${error.stack}`.includes(raw),
                        false,
                    );
                return true;
            },
        );
        await context.close();
    });

    test("private content in an open shadow root refuses the write", async () => {
        const { context, page: p } = await open("/shadow-token");
        const file = join(dir, "shadow.png");
        await assert.rejects(
            p.screenshot({ path: file }),
            (error) => error.code === "private-content-outside-regions",
        );
        assert.equal(existsSync(file), false);
        await context.close();
    });

    for (const path of [
        "/iframe",
        "/shadow-iframe",
        "/nested-shadow-iframe",
        "/closed-shadow-iframe",
        "/object",
    ])
        test(`a visible frame refuses the write before anything is written (${path})`, async () => {
            const { context, page: p } = await open(path);
            await p.waitForLoadState("load");
            const file = join(dir, `frame${path.replaceAll("/", "-")}.png`);
            await assert.rejects(
                p.screenshot({ path: file }),
                (error) => error.code === "unsupported-frame",
            );
            assert.equal(existsSync(file), false);
            await context.close();
        });

    test("a hidden iframe does not refuse the write", async () => {
        const { context, page: p } = await open("/hidden-iframe");
        const file = join(dir, "hidden-iframe.png");
        await p.screenshot({ path: file });
        assert.equal(existsSync(file), true);
        await context.close();
    });

    test("a viewport clip through a registered region is masked and proven", async () => {
        const { context, page: p } = await open("/registered");
        const box = await p.getByTestId("pairing-page-qr-code").boundingBox();
        const file = join(dir, "clip.png");
        await p.screenshot({
            path: file,
            clip: {
                x: 0,
                y: box.y - 10,
                width: 390,
                height: box.height / 2 + 10,
            },
        });
        const png = PNG.sync.read(readFileSync(file));
        assert.equal(detectQrFinderPatterns(png).found, false);
        assert.deepEqual(
            [
                ...png.data.subarray(
                    ((png.height - 3) * png.width +
                        Math.round(box.x + box.width / 2)) *
                        4,
                    ((png.height - 3) * png.width +
                        Math.round(box.x + box.width / 2)) *
                        4 +
                        3,
                ),
            ],
            [255, 0, 255],
        );
        await context.close();
    });

    test("a registered region partly outside the viewport is still proven masked", async () => {
        const { context, page: p } = await open("/registered", {
            width: 390,
            height: 200,
        });
        const file = join(dir, "partial.png");
        await p.evaluate(() => window.scrollTo(0, 120));
        await p.screenshot({ path: file });
        assert.equal(
            detectQrFinderPatterns(PNG.sync.read(readFileSync(file))).found,
            false,
        );
        await context.close();
    });
});
