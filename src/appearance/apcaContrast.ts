import { hexToRgbChannels } from "@/src/common/colorUtils";

/*
 * Colour-contrast arithmetic for paint tests: APCA Lc as `visual/lib.mjs`
 * measures pixels, plus alpha compositing of owned `#rrggbb` / `rgb[a]()`
 * tokens. Not used at runtime.
 */

/** APCA-W3 0.0.98G Lc magnitude, as `visual/lib.mjs` measures pixels. */
export function apcaLc(text: Rgb, background: Rgb): number {
    const y = ([r, g, b]: Rgb) =>
        0.2126729 * (r / 255) ** 2.4 +
        0.7151522 * (g / 255) ** 2.4 +
        0.072175 * (b / 255) ** 2.4;
    const clamp = (value: number) =>
        value > 0.022 ? value : value + (0.022 - value) ** 1.414;
    const yt = clamp(y(text));
    const yb = clamp(y(background));
    const s =
        yb > yt
            ? (yb ** 0.56 - yt ** 0.57) * 1.14
            : (yb ** 0.65 - yt ** 0.62) * 1.14;
    return Math.abs(s) < 0.1 ? 0 : Math.abs(s) * 100 - 2.7;
}

export type Rgb = readonly [number, number, number];
export interface Rgba {
    readonly rgb: Rgb;
    readonly alpha: number;
}

export function parseColor(color: string): Rgba {
    const match = /^rgba?\(([^)]+)\)$/.exec(color);
    if (match) {
        const [r = 0, g = 0, b = 0, alpha = 1] = match[1]
            .split(",")
            .map(Number);
        return { rgb: [r, g, b], alpha };
    }
    const { r, g, b } = hexToRgbChannels(color);
    return { rgb: [r, g, b], alpha: 1 };
}

export function over(top: string, bottom: Rgb): Rgb {
    const { rgb, alpha } = parseColor(top);
    const channel = (index: 0 | 1 | 2) =>
        rgb[index] * alpha + bottom[index] * (1 - alpha);
    return [channel(0), channel(1), channel(2)];
}
