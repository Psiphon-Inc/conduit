/**
 * Shared Android blur mapping for every glass surface (glass cards, the
 * floating nav and the Ryve button): matches CSS `blur(<cssPx>px)` on every
 * density with no expo-blur tint, so blur ⊕ the surface's fill is exactly
 * the Figma fill.
 *
 * Tokens hold the **CSS length = Figma BACKGROUND_BLUR ÷ 2** (Figma 28 →
 * `backdrop-blur-[14px]`, 20 → 10px, 8 → 4px). Web uses it verbatim.
 *
 * The Android chain (expo-blur 57 → Dimezis BlurView 3.1, bytecode-checked):
 * - `ExpoBlurView` hands Dimezis `radius = intensity / blurReductionFactor`
 *   and `setupWith(target)` uses scaleFactor 4;
 * - on API 31+ `RenderNodeBlurController.applyBlur` calls
 *   `RenderEffect.createBlurEffect(radius × 4)` on the full-size node, and
 *   HWUI turns that radius into σ = 0.57735 × r + 0.5 px;
 * - CSS `blur(L)` is a Gaussian with σ = L CSS px = L dp.
 *
 * So `radius = (L × density − 0.5) / (4 × 0.57735)`. expo-blur's tint overlay
 * is `⌊255 × intensity / 100 × k⌋` alpha (k = 0.44 default/white, 0.69
 * dark), which is 0 for any intensity below 0.56. We therefore pass a fixed
 * intensity of 0.5 and put the radius into `blurReductionFactor = 0.5 /
 * radius`.
 *
 * Radii at density 1 / 1.5 / 2 / 2.625 (Pixel 7) / 3 / 4:
 * - L = 14 (cards): 5.85 / 8.88 / 11.91 / 15.70 / 17.97 / 24.03;
 * - L = 10 (nav): 4.11 / 6.28 / 8.44 / 11.15 / 12.77 / 17.10;
 * - L = 4 (Ryve): 1.52 / 2.38 / 3.25 / 4.33 / 4.98 / 6.71.
 */
export const ANDROID_TINTLESS_BLUR_INTENSITY = 0.5;
const DIMEZIS_SCALE_FACTOR = 4;
const HWUI_RADIUS_TO_SIGMA = 0.57735;
const HWUI_SIGMA_OFFSET_PX = 0.5;

/** Dimezis radius whose blur equals CSS `blur(<cssPx>px)` at `density`. */
export function androidBlurRadius(cssPx: number, density: number): number {
    const sigmaPx = cssPx * density;
    return Math.max(
        0,
        (sigmaPx - HWUI_SIGMA_OFFSET_PX) /
            (DIMEZIS_SCALE_FACTOR * HWUI_RADIUS_TO_SIGMA),
    );
}

/** expo-blur `intensity` / `blurReductionFactor` for CSS `blur(<cssPx>px)`, tint-free. */
export function androidBlurProps(
    cssPx: number,
    density: number,
): { readonly intensity: number; readonly blurReductionFactor: number } {
    const radius = androidBlurRadius(cssPx, density);
    return {
        intensity: ANDROID_TINTLESS_BLUR_INTENSITY,
        blurReductionFactor: ANDROID_TINTLESS_BLUR_INTENSITY / radius,
    };
}

/** expo-blur tint overlay alpha (0–1) at an intensity (`default` 0.44, `dark` 0.69). */
export function expoBlurTintAlpha(
    intensity: number,
    tint: "default" | "dark" = "default",
): number {
    const k = tint === "dark" ? 0.69 : 0.44;
    return Math.floor(255 * (intensity / 100) * k) / 255;
}
