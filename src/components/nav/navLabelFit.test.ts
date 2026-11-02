import {
    NAV_ITEM_MIN_WIDTH,
    NAV_LABEL_MIN_SCALE,
    fitNavLabels,
    navLabelBudget,
} from "@/src/components/nav/navLabelFit";

describe("nav tab label fit", () => {
    test("English at 390 keeps its 12px labels and natural widths", () => {
        // Home / Dashboard / Settings at Jura Bold 12 (whole-pixel layout).
        const fit = fitNavLabels([34, 64, 51], navLabelBudget(390));
        expect(fit.scale).toBe(1);
        expect(fit.caps).toEqual([48, 65, 52]);
    });

    test("German at 320 shrinks all three labels together, on one line", () => {
        // Startseite / Dashboard / Einstellungen.
        const budget = navLabelBudget(320);
        const fit = fitNavLabels([66, 64, 87], budget);
        expect(fit.scale).toBeLessThan(1);
        expect(fit.scale).toBeGreaterThanOrEqual(NAV_LABEL_MIN_SCALE);
        expect(fit.caps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(budget);
        // Each cap fits its label at the shared scale (no mid-word break).
        [66, 64, 87].forEach((width, i) =>
            expect(fit.caps[i]).toBeGreaterThanOrEqual(width * fit.scale),
        );
    });

    test("labels too long even at the minimum scale ellipsize within their share", () => {
        const budget = navLabelBudget(320);
        const fit = fitNavLabels([160, 150, 170], budget);
        expect(fit.scale).toBe(NAV_LABEL_MIN_SCALE);
        expect(fit.caps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(budget);
        fit.caps.forEach((cap) =>
            expect(cap).toBeGreaterThanOrEqual(NAV_ITEM_MIN_WIDTH),
        );
    });
});
