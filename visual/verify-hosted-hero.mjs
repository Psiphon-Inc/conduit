import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";

import {
    ARTIFACT_ROOT,
    BASE_URL,
    assertServerReachable,
    ensureDir,
} from "./lib.mjs";

// Real signed-out setup, no account credentials or backend mutations.
const output = ensureDir(join(ARTIFACT_ROOT, "hosted-hero"));
const viewports = [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
    { width: 320, height: 740 },
    { width: 600, height: 900 },
];
await assertServerReachable();
const browser = await chromium.launch();
try {
    for (const viewport of viewports) {
        const context = await browser.newContext({
            viewport,
            serviceWorkers: "block",
        });
        // Observe actual painted frames as well as settled layout, so a window-
        // sized first frame or a resize that briefly moves the orb is caught.
        await context.addInitScript(() => {
            window.hostedHeroFrames = { painted: 0, failures: [] };
            function inspectHeroFrame() {
                const hero = document.querySelector(
                    '[data-testid="hosted-sign-in-hero"]',
                );
                const band = document.querySelector(
                    '[data-testid="hosted-sign-in-hero-band"]',
                );
                const orb = document.querySelector(
                    '[data-testid="hosted-sign-in-hero-orb"]',
                );
                if (
                    hero &&
                    band &&
                    orb &&
                    getComputedStyle(hero).opacity !== "0"
                ) {
                    const container = band.getBoundingClientRect();
                    const sphere = orb.getBoundingClientRect();
                    const center = sphere.x + sphere.width / 2;
                    const containerCenter = container.x + container.width / 2;
                    window.hostedHeroFrames.painted++;
                    if (
                        Math.abs(center - containerCenter) > 1 ||
                        sphere.left < container.left - 1 ||
                        sphere.right > container.right + 1
                    ) {
                        window.hostedHeroFrames.failures.push({
                            viewport: innerWidth,
                            container: container.toJSON(),
                            orb: sphere.toJSON(),
                        });
                    }
                }
                requestAnimationFrame(inspectHeroFrame);
            }
            requestAnimationFrame(inspectHeroFrame);
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(new URL("/hosted-setup", BASE_URL).toString());
        await page.getByTestId("hosted-setup-ready").waitFor();
        await page.getByTestId("hosted-sign-in-hero-orb").waitFor();

        async function verifyHeroLayout(label) {
            await page.waitForFunction(
                () => window.hostedHeroFrames.painted > 0,
            );
            // Allow onLayout to report the new size on native/web scheduling.
            await page.waitForFunction(() => {
                const hero = document.querySelector(
                    '[data-testid="hosted-sign-in-hero"]',
                );
                const halo = hero?.querySelector(
                    'circle[fill="url(#hero-halo)"]',
                );
                return (
                    halo &&
                    Math.abs(
                        Number(halo.getAttribute("r")) / 0.52 -
                            hero.getBoundingClientRect().width,
                    ) < 1
                );
            });
            const geometry = await page
                .getByTestId("hosted-sign-in-hero-band")
                .evaluate((band) => {
                    const orb = band.querySelector(
                        '[data-testid="hosted-sign-in-hero-orb"]',
                    );
                    const body = orb.querySelector(
                        'circle[fill="url(#hero-body-rest)"]',
                    );
                    const halo = band.querySelector(
                        'circle[fill="url(#hero-halo)"]',
                    );
                    return {
                        band: band.getBoundingClientRect().toJSON(),
                        orb: orb.getBoundingClientRect().toJSON(),
                        body: body.getBoundingClientRect().toJSON(),
                        halo: halo.getBoundingClientRect().toJSON(),
                    };
                });
            const { band, orb, body, halo } = geometry;
            for (const [name, rect] of Object.entries({ orb, body, halo })) {
                assert.ok(
                    Math.abs(
                        rect.x + rect.width / 2 - (band.x + band.width / 2),
                    ) < 1,
                    `${label}: ${name} must be centered in the band`,
                );
            }
            assert.ok(
                orb.width > 0 && band.width > 0,
                `${label}: illustration has area`,
            );
            assert.ok(
                orb.left >= band.left - 1 && orb.right <= band.right + 1,
                `${label}: orb and glow fit horizontally`,
            );
            // The diffuse glow/halo may bleed vertically; the solid body must not.
            assert.ok(
                body.top >= band.top - 1 && body.bottom <= band.bottom + 1,
                `${label}: orb body fits vertically`,
            );
            await page.screenshot({ path: join(output, `${label}.png`) });
            assert.deepEqual(
                await page.evaluate(() => window.hostedHeroFrames.failures),
                [],
                `${label}: no off-center or horizontally clipped painted frames`,
            );
            console.log(
                `${label}: band=${band.width}, orb=${orb.width}, centered and unclipped`,
            );
        }

        await verifyHeroLayout(`initial-${viewport.width}`);
        // Exercise both directions on the same mounted hero, without navigation.
        for (const width of [320, 1440, 390, viewport.width]) {
            await page.setViewportSize({ width, height: viewport.height });
            await verifyHeroLayout(`from-${viewport.width}-resize-${width}`);
        }
        assert.deepEqual(errors, [], "No uncaught app errors");
        await context.close();
    }
    console.log(`Hosted hero layout verification passed. Captures: ${output}`);
} finally {
    await browser.close();
}
