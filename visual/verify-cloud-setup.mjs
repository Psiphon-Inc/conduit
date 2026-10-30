import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import {
    BASE_URL,
    PROJECT_ROOT,
    READY_SELECTOR,
    assertServerReachable,
    describeApcaExceptions,
    ensureDir,
    labUrl,
    measureTextApca,
    summarizeApcaExceptions,
} from "./lib.mjs";

// Cloud setup = Figma S3 · Set up Conduit Cloud (`1469:6634`). The lab
// (`/orb-lab?scenario=cloud-setup-states&setupStep=…`) renders the route's
// real step components with fixtures — no auth SDK, store, hosted API or
// purchase — so every S3 screen is reachable without signing in. The real
// signed-out `/hosted-setup` route is checked too (no credentials used).
// Evidence: artifacts/conduit-2.6/rc4-cloud-setup/web (CONDUIT_EVIDENCE_ROOT
// parent), incl. light + dark 390 captures of every screen.
const output = ensureDir(
    join(
        process.env.CONDUIT_EVIDENCE_ROOT ??
            join(
                PROJECT_ROOT,
                "artifacts",
                "conduit-2.6",
                "rc4-cloud-setup",
                "web",
            ),
        "cloud-setup",
    ),
);
const WIDTHS = [320, 390, 1280];
const SKINS = ["current", "classic-dark"];
const report = { apca: [], geometry: [], states: [] };

/** Exact Figma copy per screen, in reading order (subset that must appear). */
const SCREENS = {
    "sign-in": {
        figma: "1453:6029",
        root: "hosted-setup-sign-in",
        copy: [
            "Step 1 of 2",
            "Set up Conduit Cloud",
            "Sign in so your Cloud station is linked to your account. You can then check on it, change it and share it from any device.",
            "Sign in with Google",
            "Conduit only uses your account to link your Cloud station. It never sees what people do online.",
        ],
        targets: ["hosted-setup-close", "signin-google"],
        close: true,
        pill: true,
    },
    "sign-in-returning": {
        figma: "1453:6029 (returning copy)",
        root: "hosted-setup-sign-in",
        copy: ["Sign in to Conduit Cloud", "Sign in with Google"],
        targets: ["hosted-setup-close", "signin-google"],
        close: true,
        pill: false,
    },
    plan: {
        figma: "1453:6048",
        root: "hosted-setup-plan",
        copy: [
            "Step 2 of 2",
            "Choose a plan",
            "Friends & Family · Yearly",
            "Recommended",
            "$99.99",
            "/ year",
            "Friends & Family · Monthly",
            "$9.99",
            "/ month",
            "Continue",
            "Restore purchases",
            "Terms of Use",
            "Privacy Policy",
        ],
        targets: [
            "hosted-setup-close",
            "plan-yearly",
            "plan-monthly",
            "hosted-purchase",
            "hosted-restore",
        ],
        close: true,
        pill: true,
    },
    "plan-cancelled": {
        figma: "1453:6310 (5b)",
        root: "hosted-setup-plan",
        copy: [
            "Choose a plan",
            "Purchase cancelled. You haven’t been charged.",
            "Continue",
        ],
        targets: ["hosted-purchase", "hosted-restore"],
        close: true,
        pill: true,
    },
    "setting-up": {
        figma: "1507:8957 (5c)",
        root: "hosted-setup-setting-up",
        copy: [
            "Setting up your Cloud station…",
            "This can take a few minutes. You can close this screen. We'll let you know on Home when it's ready.",
            "Go to Home",
        ],
        targets: ["hosted-setup-go-home"],
        close: false,
        pill: false,
    },
    "needs-attention": {
        figma: "not drawn (S3 frame)",
        root: "hosted-setup-status",
        copy: [
            "Your Cloud station needs attention",
            "Check my Cloud station again",
            "Manage setup details",
            "Restore purchases",
        ],
        targets: ["hosted-setup-close", "hosted-restore"],
        close: true,
        pill: false,
    },
    offline: {
        figma: "not drawn (S3 frame)",
        root: "hosted-setup-offline",
        copy: ["No internet connection", "Try again", "Manage setup details"],
        targets: ["hosted-setup-close"],
        close: true,
        pill: false,
    },
    busy: {
        figma: "not drawn (S3 frame)",
        root: "hosted-setup-busy",
        copy: ["Connecting to Conduit Cloud..."],
        targets: ["hosted-setup-close"],
        close: true,
        pill: false,
    },
};

async function labPage(browser, { width, height = 844, skin, step }) {
    const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: "reduce",
        serviceWorkers: "block",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(
        labUrl({
            scenario: "cloud-setup-states",
            viewport: "fit",
            chrome: "0",
            skin,
            setupStep: step,
        }),
    );
    await page.waitForSelector(READY_SELECTOR);
    await page.getByTestId(SCREENS[step].root).first().waitFor();
    return { page, context, errors };
}

async function visibleTexts(page, root) {
    return page.evaluate((root) => {
        const scope = document.querySelector(`[data-testid="${root}"]`);
        return Array.from(scope?.querySelectorAll('[dir="auto"]') ?? [])
            .map((element) => element.textContent?.trim() ?? "")
            .filter(Boolean);
    }, root);
}

async function box(page, testID) {
    const handle = page.getByTestId(testID).first();
    const value = await handle.boundingBox();
    assert(value, `${testID} missing`);
    return value;
}

await assertServerReachable();
const browser = await chromium.launch();
try {
    for (const skin of SKINS) {
        for (const width of WIDTHS) {
            for (const [step, screen] of Object.entries(SCREENS)) {
                const label = `${step}-${width}-${skin}`;
                const { page, context, errors } = await labPage(browser, {
                    width,
                    skin,
                    step,
                });
                try {
                    // Copy: every Figma string, in reading order.
                    const texts = await visibleTexts(page, screen.root);
                    let cursor = -1;
                    for (const expected of screen.copy) {
                        const index = texts.indexOf(expected, cursor + 1);
                        assert(
                            index > cursor,
                            `${label}: “${expected}” missing or out of order in ${JSON.stringify(texts)}`,
                        );
                        cursor = index;
                    }
                    assert.equal(
                        (await page.getByTestId("cloud-setup-step").count()) >
                            0,
                        screen.pill,
                        `${label}: step pill`,
                    );
                    assert.equal(
                        (await page.getByTestId("hosted-setup-close").count()) >
                            0,
                        screen.close,
                        `${label}: close ×`,
                    );
                    assert.equal(
                        await page
                            .getByTestId("hosted-setup-promotion")
                            .count(),
                        0,
                        `${label}: no promotional hero`,
                    );
                    // Targets ≥ 44 and nothing off-screen sideways.
                    for (const id of screen.targets) {
                        const target = await box(page, id);
                        assert(
                            target.width >= 44 && target.height >= 44,
                            `${label}: ${id} target ${target.width}×${target.height}`,
                        );
                    }
                    const overflow = await page.evaluate(
                        () =>
                            document.documentElement.scrollWidth -
                            window.innerWidth,
                    );
                    assert(overflow <= 0, `${label}: overflow ${overflow}px`);
                    // Figma geometry: 44px close row, 44px title row, 8 apart.
                    const closeRow = await box(page, "cloud-setup-close-row");
                    assert(
                        Math.abs(closeRow.height - 44) <= 0.5,
                        `${label}: close row ${closeRow.height}`,
                    );
                    const content = Math.min(width, 600) - 32;
                    assert(
                        Math.abs(closeRow.width - content) <= 1,
                        `${label}: content width ${closeRow.width} ≠ ${content}`,
                    );
                    if (screen.close) {
                        const close = await box(page, "hosted-setup-close");
                        // The 24px glyph sits flush with the right margin.
                        assert(
                            Math.abs(
                                close.x +
                                    close.width -
                                    10 -
                                    (closeRow.x + closeRow.width),
                            ) <= 1,
                            `${label}: × not flush right`,
                        );
                    }
                    report.geometry.push({
                        label,
                        closeRow,
                    });
                    // APCA of every text (card/backdrop floors per ).
                    const entries = await measureTextApca(
                        page,
                        `[data-testid="${screen.root}"]`,
                    );
                    assert(entries.length > 0, `${label}: no text measured`);
                    for (const entry of entries) {
                        report.apca.push({ state: label, ...entry });
                        assert.equal(entry.alpha, 1, `${label}: opaque text`);
                        assert(
                            entry.lc >= entry.required,
                            `${label}: APCA Lc ${entry.lc} < ${entry.required} for “${entry.text}” ${entry.color} on ${entry.background}`,
                        );
                    }
                    if (width === 390) {
                        await page.screenshot({
                            path: join(output, `${step}-${skin}-390.png`),
                        });
                    }
                    report.states.push(label);
                    assert.deepEqual(errors, [], `${label}: page errors`);
                } finally {
                    await context.close();
                }
            }
        }
    }

    // Plan radios: one checked; pressing the other moves the check and
    // keeps the card content in place (border 0.5 → 2 with less padding).
    {
        const { page, context } = await labPage(browser, {
            width: 390,
            skin: "current",
            step: "plan",
        });
        const checked = async (id) =>
            page.getByTestId(id).first().getAttribute("aria-checked");
        assert.equal(await checked("plan-yearly"), "true");
        assert.equal(await checked("plan-monthly"), "false");
        const priceBefore = await box(page, "plan-monthly-price");
        await page.getByTestId("plan-monthly").first().click();
        assert.equal(await checked("plan-monthly"), "true");
        assert.equal(await checked("plan-yearly"), "false");
        const priceAfter = await box(page, "plan-monthly-price");
        assert(
            Math.abs(priceAfter.x - priceBefore.x) <= 0.5 &&
                Math.abs(priceAfter.y - priceBefore.y) <= 0.5,
            "Selecting a plan must not move its content",
        );
        await context.close();
    }

    // Real signed-out route: the S3 sign-in, then × leaves to Home.
    {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 },
            serviceWorkers: "block",
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(new URL("/", BASE_URL).toString());
        await page.getByTestId("hosted-cta").click();
        await page.getByTestId("hosted-setup-ready").waitFor();
        await page.getByTestId("signin-google").waitFor();
        await page.getByTestId("cloud-setup-step").waitFor();
        const texts = await visibleTexts(page, "hosted-setup-sign-in");
        assert(texts.includes("Set up Conduit Cloud"), "route title");
        assert.equal(await page.getByTestId("app-bottom-nav").count(), 0);
        await page.screenshot({ path: join(output, "route-sign-in-390.png") });
        await page.getByRole("button", { name: "Close", exact: true }).click();
        await page.getByTestId("hosted-cta").waitFor();
        assert.deepEqual(errors, [], "route: page errors");
        await context.close();
    }

    const summary = summarizeApcaExceptions(report.apca);
    writeFileSync(
        join(output, "report.json"),
        JSON.stringify({ ...report, exceptions: summary }, null, 2),
    );
    const lowest = report.apca.reduce(
        (min, entry) => (entry.lc < min.lc ? entry : min),
        report.apca[0],
    );
    console.log(
        `Cloud setup (Figma S3) verified: ${Object.keys(SCREENS).length} screens × ${WIDTHS.join("/")} × ${SKINS.join("/")}; copy/order, step pill, close ×, targets ≥ 44, no overflow, close-row geometry, plan radios, signed-out route; ${report.apca.length} APCA samples, lowest Lc ${lowest.lc} (“${lowest.text}”, ${lowest.state}). ${describeApcaExceptions(summary)} Evidence: ${output}`,
    );
} finally {
    await browser.close();
}
