// QR finder pattern detector for screenshots held in memory: tells whether
// an image still shows a QR code (three finder patterns: the 1:1:3:1:1
// dark/light squares in its corners) without decoding or storing what it
// encodes. The screenshot privacy guard refuses to write an image where it
// finds one, whatever the DOM said.

/** Fraction of a module a run may differ from its expected length. */
const RUN_TOLERANCE = 0.75;

function luminanceAt(png, x, y) {
    const i = (y * png.width + x) * 4;
    const alpha = png.data[i + 3] / 255;
    const gray =
        0.299 * png.data[i] + 0.587 * png.data[i + 1] + 0.114 * png.data[i + 2];
    // Transparent pixels read as white (the usual page background).
    return gray * alpha + 255 * (1 - alpha);
}

function grayscale(png) {
    const gray = new Uint8Array(png.width * png.height);
    for (let y = 0; y < png.height; y++)
        for (let x = 0; x < png.width; x++)
            gray[y * png.width + x] = luminanceAt(png, x, y);
    return gray;
}

/** Otsu's threshold over a 256-bin histogram. */
function otsuThreshold(gray) {
    const histogram = new Array(256).fill(0);
    for (const value of gray) histogram[value] += 1;
    const total = gray.length;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * histogram[t];
    let sumBackground = 0;
    let weightBackground = 0;
    let best = 128;
    let bestVariance = -1;
    for (let t = 0; t < 256; t++) {
        weightBackground += histogram[t];
        if (weightBackground === 0) continue;
        const weightForeground = total - weightBackground;
        if (weightForeground === 0) break;
        sumBackground += t * histogram[t];
        const meanBackground = sumBackground / weightBackground;
        const meanForeground = (sum - sumBackground) / weightForeground;
        const variance =
            weightBackground *
            weightForeground *
            (meanBackground - meanForeground) ** 2;
        if (variance > bestVariance) {
            bestVariance = variance;
            best = t;
        }
    }
    return best;
}

/** Whether five run lengths form a finder pattern; returns the module size or 0. */
function finderModule(runs) {
    const total = runs.reduce((a, b) => a + b, 0);
    if (total < 7) return 0;
    const module = total / 7;
    const limit = module * RUN_TOLERANCE;
    const ok =
        Math.abs(runs[0] - module) < limit &&
        Math.abs(runs[1] - module) < limit &&
        Math.abs(runs[2] - 3 * module) < 3 * limit &&
        Math.abs(runs[3] - module) < limit &&
        Math.abs(runs[4] - module) < limit;
    return ok ? module : 0;
}

/** The 5 runs along one axis around (x, y), which must be dark. */
function runsAround(isDark, x, y, dx, dy, width, height) {
    const inside = (px, py) => px >= 0 && py >= 0 && px < width && py < height;
    if (!isDark(x, y)) return null;
    const count = (sx, sy, stepX, stepY, dark) => {
        let n = 0;
        let px = sx;
        let py = sy;
        while (inside(px, py) && isDark(px, py) === dark) {
            n += 1;
            px += stepX;
            py += stepY;
        }
        return { n, px, py };
    };
    // Center run, both directions.
    const back = count(x, y, -dx, -dy, true);
    const forward = count(x + dx, y + dy, dx, dy, true);
    const center = back.n + forward.n;
    const light1 = count(back.px, back.py, -dx, -dy, false);
    const dark1 = count(light1.px, light1.py, -dx, -dy, true);
    const light2 = count(forward.px, forward.py, dx, dy, false);
    const dark2 = count(light2.px, light2.py, dx, dy, true);
    return [dark1.n, light1.n, center, light2.n, dark2.n];
}

function findFinders(gray, width, height, threshold, darkBelow) {
    const isDark = (x, y) =>
        darkBelow
            ? gray[y * width + x] < threshold
            : gray[y * width + x] >= threshold;
    const clusters = [];
    for (let y = 0; y < height; y++) {
        const runs = [];
        const starts = [];
        let x = 0;
        while (x < width) {
            const dark = isDark(x, y);
            const start = x;
            while (x < width && isDark(x, y) === dark) x += 1;
            runs.push({ dark, length: x - start });
            starts.push(start);
        }
        for (let i = 0; i + 4 < runs.length; i++) {
            if (!runs[i].dark) continue;
            const module = finderModule(
                runs.slice(i, i + 5).map((run) => run.length),
            );
            if (!module) continue;
            const cx = Math.floor(starts[i + 2] + runs[i + 2].length / 2);
            const vertical = runsAround(isDark, cx, y, 0, 1, width, height);
            const verticalModule = vertical && finderModule(vertical);
            if (!verticalModule) continue;
            if (Math.abs(verticalModule - module) > module * 0.5) continue;
            const existing = clusters.find(
                (c) =>
                    Math.abs(c.x - cx) < module * 3 &&
                    Math.abs(c.y - y) < module * 3,
            );
            if (existing) existing.hits += 1;
            else clusters.push({ x: cx, y, module, hits: 1 });
        }
    }
    return clusters.filter((c) => c.hits >= 2);
}

/**
 * Three finder patterns placed like a QR code's: a corner pattern with one
 * partner straight to its right or left and one straight above or below,
 * at about the same distance, at least 14 modules (a version 1 code) apart.
 * Text glyphs and icons that happen to match the 1:1:3:1:1 run ratio do not
 * line up like this.
 */
function qrCornerTriple(finders) {
    for (const corner of finders)
        for (const horizontal of finders)
            for (const vertical of finders) {
                if (
                    horizontal === corner ||
                    vertical === corner ||
                    horizontal === vertical
                )
                    continue;
                const module =
                    (corner.module + horizontal.module + vertical.module) / 3;
                const tolerance = Math.max(2, module * 2);
                if (Math.abs(horizontal.y - corner.y) > tolerance) continue;
                if (Math.abs(vertical.x - corner.x) > tolerance) continue;
                const dx = Math.abs(horizontal.x - corner.x);
                const dy = Math.abs(vertical.y - corner.y);
                if (dx < module * 13 || dy < module * 13) continue;
                if (Math.abs(dx - dy) > Math.max(dx, dy) * 0.15) continue;
                return [corner, horizontal, vertical];
            }
    return null;
}

/**
 * Whether `png` (a pngjs image: width, height, RGBA data) shows a QR code:
 * three finder patterns of similar module size placed like a QR code's
 * corners (`qrCornerTriple`), in either polarity (dark on light or light on
 * dark). Returns `{ found, finders, centers }`
 * (image coordinates and module size of the matched patterns, no content).
 */
export function detectQrFinderPatterns(png) {
    const gray = grayscale(png);
    let best = 0;
    for (const threshold of new Set([otsuThreshold(gray), 128]))
        for (const darkBelow of [true, false]) {
            const finders = findFinders(
                gray,
                png.width,
                png.height,
                threshold,
                darkBelow,
            );
            for (const reference of finders) {
                const similar = finders.filter(
                    (f) =>
                        f.module / reference.module < 1.6 &&
                        reference.module / f.module < 1.6,
                );
                best = Math.max(best, similar.length);
                const triple = similar.length >= 3 && qrCornerTriple(similar);
                if (triple)
                    return {
                        found: true,
                        finders: similar.length,
                        centers: triple.map(({ x, y, module }) => ({
                            x,
                            y,
                            module,
                        })),
                    };
            }
        }
    return { found: false, finders: best, centers: [] };
}
