// `node --test visual/verifier-network-guard.browser.test.mjs`: the verifier
// network guard proven through a real guarded Chromium. RUN ONLY INSIDE AN
// OS SANDBOX (no external network, read-only checkout and toolchain,
// writable scratch only, allowlisted environment, resource limits): it
// launches a browser. Every refused target is a reserved name
// (`*.invalid`), a documentation address (192.0.2.0/24) or a loopback alias
// other than the three literal hosts; refusals are asserted from the
// guard's own records (route guard or deny proxy) and the page's failures.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
    launchGuardedChromium,
    networkGuardReport,
} from "./verifier-network-guard.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(here, "..");

/** Minimal RFC 6455 accept for the loopback WebSocket mock. */
function acceptWebSocket(request, socket) {
    const accept = createHash("sha1")
        .update(
            `${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
        )
        .digest("base64");
    socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const payload = Buffer.from("loopback-hello");
    socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
}

/**
 * Pages for the deterministic online fixture test. Their first script (in
 * `<head>`, before anything else of the document runs) records what
 * `navigator.onLine` reads and starts a refused fetch at parse time.
 */
const ONLINE_FIXTURE_PAGES = {
    "/online-probe": `<!doctype html><html><head><script>
        window.__onLineAtParse = navigator.onLine;
        window.__fetchAtParse = fetch("http://online-at-parse.example.invalid/")
            .then(() => "loaded", () => "failed");
    </script></head><body><iframe src="/online-frame"></iframe></body></html>`,
    "/online-frame": `<!doctype html><html><head><script>
        window.__onLineAtParse = navigator.onLine;
    </script></head><body>frame</body></html>`,
};

describe("guarded Chromium (real browser, loopback fixture only)", () => {
    let server;
    let origin;
    let browser;
    const hits = [];
    before(async () => {
        server = createServer((request, response) => {
            hits.push(request.url);
            if (request.url === "/sw.js") {
                response.writeHead(200, {
                    "content-type": "application/javascript",
                });
                response.end(`
                    self.addEventListener("message", async (event) => {
                        const results = {};
                        for (const url of event.data) {
                            try {
                                const r = await fetch(url);
                                results[url] = "status " + r.status;
                            } catch (error) {
                                results[url] = "failed";
                            }
                        }
                        event.source.postMessage(results);
                    });
                    self.addEventListener("install", () => self.skipWaiting());
                    self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
                `);
                return;
            }
            if (ONLINE_FIXTURE_PAGES[request.url]) {
                response.writeHead(200, { "content-type": "text/html" });
                response.end(ONLINE_FIXTURE_PAGES[request.url]);
                return;
            }
            response.writeHead(200, {
                "content-type": "text/html",
                // The localhost probe is cross-origin to the 127.0.0.1 page.
                "access-control-allow-origin": "*",
            });
            response.end("<!doctype html><title>loopback</title><p>ok</p>");
        });
        server.on("upgrade", acceptWebSocket);
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        origin = `http://127.0.0.1:${server.address().port}`;
        browser = await launchGuardedChromium();
    });
    after(async () => {
        await browser?.close();
        server?.close();
    });

    const fetchAll = (page, urls) =>
        page.evaluate(async (targets) => {
            const results = {};
            for (const url of targets) {
                try {
                    const response = await fetch(url, { cache: "no-store" });
                    results[url] = `status ${response.status}`;
                } catch {
                    results[url] = "failed";
                }
            }
            return results;
        }, urls);

    const socketOutcome = (page, url) =>
        page.evaluate(
            (target) =>
                new Promise((resolve) => {
                    const socket = new WebSocket(target);
                    socket.onmessage = (event) =>
                        resolve(`message ${event.data}`);
                    socket.onerror = () => resolve("error");
                    socket.onclose = () => resolve("closed");
                    setTimeout(() => resolve("timeout"), 5000);
                }),
            url,
        );

    test("loopback requests, loopback WebSockets and explicit mocks work", async () => {
        const context = await browser.newContext();
        await context.route("http://mock.example.invalid/**", (route) =>
            route.fulfill({
                status: 200,
                body: "mocked",
                headers: { "access-control-allow-origin": "*" },
            }),
        );
        const page = await context.newPage();
        await page.goto(`${origin}/start`);
        const port = new URL(origin).port;
        const results = await fetchAll(page, [
            `${origin}/a`,
            `http://localhost:${port}/b`,
            "http://mock.example.invalid/c",
        ]);
        assert.deepEqual(Object.values(results), [
            "status 200",
            "status 200",
            "status 200",
        ]);
        assert.equal(
            await socketOutcome(page, `ws://127.0.0.1:${port}/socket`),
            "message loopback-hello",
        );
        await context.close();
    });

    test("http, https and other non-literal hosts are refused before the network", async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(`${origin}/start`);
        const port = new URL(origin).port;
        const before = hits.length;
        const refused = [
            "http://example.invalid/http-probe?token=secret",
            "https://example.invalid/https-probe",
            "http://192.0.2.1/doc-net",
            `http://127.0.0.2:${port}/other-loopback`,
            `http://localhost.example.invalid:${port}/suffix`,
            `http://127.0.0.1.example.invalid:${port}/suffix`,
            `http://foo.localhost:${port}/subdomain`,
            `http://[::ffff:127.0.0.1]:${port}/mapped`,
        ];
        const results = await fetchAll(page, refused);
        for (const url of refused)
            assert.equal(results[url], "failed", `${url} must fail`);
        assert.equal(
            hits.length,
            before,
            "no refused probe reached the fixture",
        );
        const blockedHosts = networkGuardReport(browser).routeBlocked.map(
            (entry) => entry.host,
        );
        assert.ok(blockedHosts.includes("example.invalid"));
        assert.ok(blockedHosts.includes("192.0.2.1"));
        assert.ok(
            networkGuardReport(browser).routeBlocked.every(
                (entry) => !JSON.stringify(entry).includes("secret"),
            ),
            "reports carry no query",
        );
        await context.close();
    });

    test("ws and wss to external hosts are closed", async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(`${origin}/start`);
        for (const url of [
            "ws://example.invalid/socket",
            "wss://example.invalid/socket",
            "ws://192.0.2.1/socket",
        ])
            assert.notEqual(
                await socketOutcome(page, url),
                "timeout",
                `${url} must end`,
            );
        const blocked = networkGuardReport(browser).webSocketBlocked;
        assert.ok(blocked.some((entry) => entry.host === "example.invalid"));
        await context.close();
    });

    test("deterministic online fixture: navigator.onLine is true from the first script of every frame, page and popup, while the browser itself reports offline and the network stays refused", async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        const hitsBefore = hits.length;
        await page.goto(`${origin}/online-probe`);
        await page.frameLocator("iframe").locator("body").waitFor();
        const observed = await page.evaluate(async () => {
            const getter = Object.getOwnPropertyDescriptor(
                Navigator.prototype,
                "onLine",
            )?.get;
            // The browser's own value: workers never run init scripts.
            const workerOnLine = await new Promise((resolve) => {
                const worker = new Worker(
                    URL.createObjectURL(
                        new Blob(["postMessage(navigator.onLine)"], {
                            type: "text/javascript",
                        }),
                    ),
                );
                worker.onmessage = (event) => resolve(event.data);
                worker.onerror = () => resolve("worker-error");
                setTimeout(() => resolve("timeout"), 5000);
            });
            return {
                document: window.__onLineAtParse,
                frame: window.frames[0].__onLineAtParse,
                now: navigator.onLine,
                fixtureGetter:
                    typeof getter === "function" &&
                    !Function.prototype.toString
                        .call(getter)
                        .includes("[native code]"),
                hasSetter:
                    typeof Object.getOwnPropertyDescriptor(
                        Navigator.prototype,
                        "onLine",
                    )?.set === "function",
                workerOnLine,
                fetchAtParse: await window.__fetchAtParse,
            };
        });
        // Counterfactual: inside the no-network sandbox Chromium itself
        // reports offline (the value the app saw before the fixture).
        assert.equal(
            observed.workerOnLine,
            false,
            "the browser's own navigator.onLine (worker) is false in the no-network sandbox",
        );
        assert.equal(observed.document, true, "first script of the page");
        assert.equal(observed.frame, true, "first script of the iframe");
        assert.equal(observed.now, true);
        assert.equal(observed.fixtureGetter, true, "the fixture's getter");
        assert.equal(observed.hasSetter, false, "read-only");
        // The network guard is unchanged and already in place at parse time.
        assert.equal(observed.fetchAtParse, "failed");
        const port = new URL(origin).port;
        const results = await fetchAll(page, [
            "http://online-fixture.example.invalid/",
            "https://online-fixture.example.invalid/",
            `http://foo.localhost:${port}/online-alias`,
        ]);
        for (const outcome of Object.values(results))
            assert.equal(outcome, "failed");
        assert.notEqual(
            await socketOutcome(page, "ws://online-fixture.example.invalid/"),
            "message loopback-hello",
        );
        const report = networkGuardReport(browser);
        const routeHosts = report.routeBlocked.map((entry) => entry.host);
        for (const host of [
            "online-at-parse.example.invalid",
            "online-fixture.example.invalid",
        ])
            assert.ok(routeHosts.includes(host), `${host} refused`);
        assert.ok(
            report.webSocketBlocked.some(
                (entry) => entry.host === "online-fixture.example.invalid",
            ),
            "WebSocket refused",
        );
        const served = hits.slice(hitsBefore);
        assert.ok(
            served.includes("/online-probe") &&
                served.includes("/online-frame") &&
                served.every((path) =>
                    ["/online-probe", "/online-frame", "/favicon.ico"].includes(
                        path,
                    ),
                ),
            `only the loopback pages reached the fixture: ${served.join(", ")}`,
        );
        // Popups get the fixture before their first script too.
        const popupOpened = page.waitForEvent("popup");
        await page.evaluate(
            (url) => window.open(url, "_blank"),
            `${origin}/online-frame`,
        );
        const popup = await popupOpened;
        await popup.waitForLoadState();
        assert.equal(await popup.evaluate(() => window.__onLineAtParse), true);
        // Offline emulation would be hidden by the fixture: refused.
        await assert.rejects(context.setOffline(true), {
            name: "VerifierNetworkGuardError",
        });
        await context.close();

        // A page from browser.newPage (its own context) has it as well.
        const standalone = await browser.newPage();
        await standalone.goto(`${origin}/online-frame`);
        assert.equal(
            await standalone.evaluate(() => window.__onLineAtParse),
            true,
        );
        await standalone.close();
    });

    test("a later handler's route.continue() cannot reach the network: the deny proxy refuses it", async () => {
        const context = await browser.newContext();
        // Registered after the guard, so it runs first and bypasses it.
        await context.route("**/*", (route) => route.continue());
        const page = await context.newPage();
        await page.route("**/*", (route) => route.continue());
        await page.goto(`${origin}/start`);
        const port = new URL(origin).port;
        const results = await fetchAll(page, [
            "http://precedence.example.invalid/continue",
            "https://precedence.example.invalid/continue",
            "http://192.0.2.7/continue",
            // Loopback aliases: Chromium's implicit loopback bypass is off
            // (`<-loopback>`), so they too reach only the deny proxy.
            `http://foo.localhost:${port}/alias`,
            `http://127.0.0.2:${port}/alias`,
        ]);
        for (const outcome of Object.values(results))
            assert.notEqual(outcome, "status 200");
        const denied = networkGuardReport(browser).proxyDenied;
        assert.ok(
            denied.some((entry) => entry.host === "precedence.example.invalid"),
            "http request reached only the deny proxy",
        );
        assert.ok(
            denied.some((entry) =>
                entry.host.startsWith("precedence.example.invalid:443"),
            ),
            "https CONNECT reached only the deny proxy",
        );
        assert.ok(denied.some((entry) => entry.host === "192.0.2.7"));
        for (const alias of [`foo.localhost:${port}`, `127.0.0.2:${port}`])
            assert.ok(
                denied.some((entry) => entry.host === alias),
                `${alias} was refused by the deny proxy (not a direct connection)`,
            );
        await context.close();
    });

    test("popups, browser.newPage and later contexts are guarded too", async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(`${origin}/start`);
        const popupOpened = page.waitForEvent("popup");
        await page.evaluate(() =>
            window.open("http://popup.example.invalid/landing", "_blank"),
        );
        const popup = await popupOpened;
        await popup.waitForLoadState().catch(() => {});
        assert.ok(
            networkGuardReport(browser).routeBlocked.some(
                (entry) => entry.host === "popup.example.invalid",
            ),
        );
        const results = await fetchAll(popup, [
            "http://from-popup.example.invalid/",
        ]);
        assert.equal(Object.values(results)[0], "failed");
        await context.close();

        const standalone = await browser.newPage();
        await standalone.goto(`${origin}/start`);
        const standaloneResults = await fetchAll(standalone, [
            "http://standalone.example.invalid/",
        ]);
        assert.equal(Object.values(standaloneResults)[0], "failed");
        await standalone.close();
    });

    test("service worker fetches never leave the machine", async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(`${origin}/sw-host`);
        const results = await page.evaluate(async () => {
            const registration =
                await navigator.serviceWorker.register("/sw.js");
            const worker =
                registration.active ??
                registration.installing ??
                registration.waiting;
            await new Promise((resolve) => {
                if (worker.state === "activated") resolve();
                worker.addEventListener("statechange", () => {
                    if (worker.state === "activated") resolve();
                });
            });
            return new Promise((resolve) => {
                navigator.serviceWorker.addEventListener("message", (event) =>
                    resolve(event.data),
                );
                worker.postMessage([
                    "http://sw.example.invalid/from-worker",
                    "https://sw.example.invalid/from-worker",
                ]);
            });
        });
        for (const outcome of Object.values(results))
            assert.notEqual(outcome, "status 200");
        const report = networkGuardReport(browser);
        const seen = [...report.routeBlocked, ...report.proxyDenied].map(
            (entry) => entry.host,
        );
        assert.ok(
            seen.some((host) => host.startsWith("sw.example.invalid")),
            "the worker's attempt was refused by the route guard or the deny proxy",
        );
        await context.close();
    });

    test("options that would bypass the guard or persist page content are refused", async () => {
        for (const options of [
            { recordVideo: { dir: "/tmp/never" } },
            { clientCertificates: [] },
            { proxy: { server: "http://127.0.0.1:1" } },
        ]) {
            await assert.rejects(browser.newContext(options), {
                name: "VerifierNetworkGuardError",
            });
            await assert.rejects(browser.newPage(options), {
                name: "VerifierNetworkGuardError",
            });
        }
        await assert.rejects(browser.startTracing(), {
            name: "VerifierNetworkGuardError",
        });
        await assert.rejects(browser.newBrowserCDPSession(), {
            name: "VerifierNetworkGuardError",
        });
        // Browser.bind would start a Playwright server for remote clients.
        for (const options of [{}, { host: "127.0.0.1", port: 0 }])
            await assert.rejects(browser.bind("synthetic", options), {
                name: "VerifierNetworkGuardError",
            });
        const context = await browser.newContext();
        await assert.rejects(context.tracing.start(), {
            name: "VerifierNetworkGuardError",
        });
        const page = await context.newPage();
        await page.goto(`${origin}/start`);
        const cdp = await context.newCDPSession(page);
        for (const method of [
            "Tracing.start",
            "Page.captureScreenshot",
            "Target.createBrowserContext",
            "Network.setBypassServiceWorker",
        ])
            await assert.rejects(cdp.send(method, {}), {
                name: "VerifierNetworkGuardError",
            });
        await cdp.send("Input.synthesizeScrollGesture", {
            x: 10,
            y: 10,
            yDistance: -10,
            speed: 600,
            gestureSourceType: "touch",
        });
        await cdp.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [{ x: 10, y: 10 }],
        });
        await cdp.send("Input.dispatchTouchEvent", {
            type: "touchEnd",
            touchPoints: [],
        });
        await assert.rejects(page.pdf({ path: "/tmp/never.pdf" }), {
            name: "ScreenshotPrivacyError",
        });
        await context.close();
    });

    test("Node-side request contexts and unguarded context creation are refused; close still works", async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(`${origin}/start`);
        for (const call of [
            () => context.request.get(`${origin}/start`),
            () => page.request.get(`${origin}/start`),
            () => context.request.fetch("http://example.invalid/"),
            () => browser._newContextForReuse({}),
            () => browser._innerNewContext({ proxy: { server: "x" } }, false),
        ])
            await assert.rejects(call(), { name: "VerifierNetworkGuardError" });
        // `context.close()` disposes the request context: still allowed.
        await context.close();
        assert.equal(context.pages().length, 0);
    });
});

test("the preload guards a bare chromium.launch() and refuses other launchers", () => {
    const script = `
                import { chromium } from "playwright";
        import { networkGuardReport } from "./visual/verifier-network-guard.mjs";
        const browser = await chromium.launch();
        networkGuardReport(browser);
        let refused = 0;
        for (const attempt of [
            () => chromium.launchPersistentContext("/tmp/never"),
            () => chromium.connectOverCDP("http://127.0.0.1:1"),
        ]) {
            try { await attempt(); } catch (error) {
                if (error.name === "VerifierNetworkGuardError") refused += 1;
            }
        }
        await browser.close();
        console.log("guarded", refused);
    `;
    const run = spawnSync(
        process.execPath,
        [
            "--import",
            "./visual/verifier-network-guard-preload.mjs",
            "--input-type=module",
            "-e",
            script,
        ],
        { cwd: projectRoot, encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /guarded 2/);
});
