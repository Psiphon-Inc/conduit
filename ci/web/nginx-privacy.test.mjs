// Real-nginx check of the web image's desktop sign-in privacy (W1/W2):
// `node --test ci/web/nginx-privacy.test.mjs`. Serves a synthetic page (or
// the real export with CONDUIT_WEB_DIST=<expo export dir>) through
// ci/web/nginx.conf and the security header snippets, loads it in headless
// Chromium (loopback only) and checks:
// - the document has exactly one Referrer-Policy (no-referrer), noindex
//   and no-store, while ordinary pages keep strict-origin-when-cross-origin;
// - no request the page makes (bundle, fonts, assets) reveals the page URL;
// - the access log never records the query (a synthetic sentinel).
// Skips when no `nginx` binary is installed. This proves the image's own
// nginx only: upstream proxies/CDNs and their logs are configured elsewhere.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { launchGuardedChromium } from "../../visual/verifier-network-guard.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SENTINEL = "SyntheticSentinelState_0123456789abcdef";
const CHALLENGE = "SentinelChallenge_0123456789-abcdefghijklmnop";
const QUERY = `?code_challenge=${CHALLENGE}&code_challenge_method=S256&state=${SENTINEL}&port=49152`;

function nginxBinary() {
    try {
        execFileSync("nginx", ["-v"], { stdio: "ignore" });
        return "nginx";
    } catch {
        return null;
    }
}

async function freePort() {
    return new Promise((resolve) => {
        const server = createServer();
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

const binary = nginxBinary();
let work;
let port;
let nginx;
let accessLog;

before(async () => {
    if (!binary) return;
    work = mkdtempSync(join(tmpdir(), "conduit-nginx-privacy-"));
    port = await freePort();
    const html = join(work, "html");
    const snippets = join(work, "snippets");
    mkdirSync(snippets, { recursive: true });
    if (process.env.CONDUIT_WEB_DIST) {
        cpSync(process.env.CONDUIT_WEB_DIST, html, { recursive: true });
    } else {
        // Synthetic page shaped like the export: script, stylesheet, font, image.
        mkdirSync(join(html, "_expo"), { recursive: true });
        writeFileSync(
            join(html, "index.html"),
            '<!doctype html><html><head><link rel="stylesheet" href="/_expo/app.css"></head>' +
                '<body><img src="/_expo/pixel.png" alt=""><script src="/_expo/app.js"></script></body></html>',
        );
        writeFileSync(
            join(html, "_expo", "app.css"),
            "@font-face{font-family:F;src:url(/_expo/font.ttf)} body{font-family:F}",
        );
        writeFileSync(join(html, "_expo", "font.ttf"), "synthetic");
        writeFileSync(join(html, "_expo", "pixel.png"), "synthetic");
        writeFileSync(
            join(html, "_expo", "app.js"),
            'fetch("/_expo/data.json").catch(() => {});',
        );
        writeFileSync(join(html, "_expo", "data.json"), "{}");
    }
    for (const name of [
        "security-headers.conf",
        "security-headers-common.conf",
    ]) {
        writeFileSync(
            join(snippets, name),
            readFileSync(join(here, name), "utf8").replaceAll(
                "/etc/nginx/snippets",
                snippets,
            ),
        );
    }
    accessLog = join(work, "access.log");
    const site = readFileSync(join(here, "nginx.conf"), "utf8")
        .replaceAll("/etc/nginx/snippets", snippets)
        .replaceAll("/usr/share/nginx/html", html)
        .replaceAll("/var/log/nginx/access.log", accessLog)
        .replace("listen 8080;", `listen 127.0.0.1:${port};`);
    writeFileSync(join(work, "site.conf"), site);
    // The image's main config (nginxinc/nginx-unprivileged): every other
    // request logs the full request line with its `main` format.
    writeFileSync(
        join(work, "nginx.conf"),
        `daemon off;\npid ${join(work, "nginx.pid")};\nerror_log ${join(work, "error.log")};\n` +
            `events {}\nhttp {\n  types { text/html html; text/css css; application/javascript js; application/json json; font/ttf ttf; image/png png; }\n` +
            `  log_format main '$remote_addr - $remote_user [$time_local] "$request" '\n` +
            `    '$status $body_bytes_sent "$http_referer" '\n` +
            `    '"$http_user_agent" "$http_x_forwarded_for"';\n` +
            `  access_log ${accessLog} main;\n` +
            `  client_body_temp_path ${work}; proxy_temp_path ${work}; fastcgi_temp_path ${work}; uwsgi_temp_path ${work}; scgi_temp_path ${work};\n` +
            `  include ${join(work, "site.conf")};\n}\n`,
    );
    execFileSync(binary, ["-t", "-p", work, "-c", join(work, "nginx.conf")], {
        stdio: "ignore",
    });
    nginx = spawn(binary, ["-p", work, "-c", join(work, "nginx.conf")], {
        stdio: "ignore",
    });
    for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
            await fetch(`http://127.0.0.1:${port}/healthz`);
            return;
        } catch {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }
    throw new Error("nginx privacy test: nginx did not start");
});

after(() => {
    nginx?.kill();
    if (work) rmSync(work, { recursive: true, force: true });
});

/** Loads `path` and returns the document headers and every request's Referer. */
async function load(path) {
    const browser = await launchGuardedChromium();
    try {
        const context = await browser.newContext();
        const requests = [];
        await context.route("**/*", (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== "127.0.0.1") return route.abort();
            return route.continue();
        });
        const page = await context.newPage();
        page.on("request", (request) => requests.push(request));
        const response = await page.goto(`http://127.0.0.1:${port}${path}`, {
            waitUntil: "networkidle",
        });
        const headers = await response.headersArray();
        const finalUrl = page.url();
        const referers = await Promise.all(
            requests.map(async (request) => ({
                url: new URL(request.url()).pathname,
                referer: (await request.allHeaders()).referer ?? null,
            })),
        );
        return { headers, referers, finalUrl };
    } finally {
        await browser.close();
    }
}

const values = (headers, name) =>
    headers
        .filter((header) => header.name.toLowerCase() === name)
        .map((header) => header.value);

// The canonical paths and the variants nginx serves as (or near) them:
// one percent-decoding, repeated slashes, dot segments, a trailing slash,
// another letter case, double encoding, `;` parameters.
const DESKTOP_PATHS = [
    `/desktop-sign-in${QUERY}`,
    `/desktop-sign-in/done?status=pending&state=${SENTINEL}`,
    `/%64esktop-sign-in${QUERY}`,
    `/desktop%2Dsign-in${QUERY}`,
    `/desktop-sign-in/${QUERY}`,
    `//desktop-sign-in${QUERY}`,
    `/x/../desktop-sign-in${QUERY}`,
    `/x%2F..%2Fdesktop-sign-in${QUERY}`,
    `/Desktop-Sign-In${QUERY}`,
    `/%2564esktop-sign-in${QUERY}`,
    `/desktop-sign-in;x${QUERY}`,
    `/desktop-sign-in%2Fdone?status=pending&state=${SENTINEL}`,
    `/desktop-sign-in/./done?error=sign_in.denied&state=${SENTINEL}`,
];

for (const path of DESKTOP_PATHS) {
    test(
        `${path.split("?")[0]}: no-referrer document, no query in the address bar, Referer or log`,
        {
            skip: binary ? false : "nginx is not installed",
        },
        async () => {
            const { headers, referers, finalUrl } = await load(path);
            assert.deepEqual(values(headers, "referrer-policy"), [
                "no-referrer",
            ]);
            assert.deepEqual(values(headers, "x-robots-tag"), [
                "noindex, nofollow",
            ]);
            assert.deepEqual(values(headers, "cache-control"), ["no-store"]);
            assert.deepEqual(values(headers, "x-frame-options"), ["DENY"]);
            const subresources = referers.filter(
                (entry) => !/desktop/i.test(entry.url),
            );
            assert.ok(subresources.length > 0, "the page loads subresources");
            // No request reveals the link's query: the document sends no
            // Referer; Chromium still names the page for fonts from inline
            // @font-face rules, which is why the app removes the query from
            // the address bar first (public/index.html).
            assert.deepEqual(
                subresources.filter(
                    (entry) =>
                        entry.referer !== null &&
                        (entry.referer.includes(SENTINEL) ||
                            entry.referer.includes(CHALLENGE)),
                ),
                [],
            );
            assert.ok(
                subresources.some(
                    (entry) =>
                        entry.url.endsWith(".js") && entry.referer === null,
                ),
                "the bundle request carries no Referer",
            );
            if (process.env.CONDUIT_WEB_DIST) {
                // The real export's early script: the address bar keeps no
                // state or challenge (only a canonical W2 result).
                assert.equal(finalUrl.includes(SENTINEL), false, finalUrl);
                assert.equal(finalUrl.includes(CHALLENGE), false, finalUrl);
                assert.deepEqual(
                    subresources.filter(
                        (entry) =>
                            entry.referer !== null &&
                            entry.referer.includes("?") &&
                            !/[?](status=pending|error=[a-z_.]+)$/.test(
                                entry.referer,
                            ),
                    ),
                    [],
                );
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
            const log = readFileSync(accessLog, "utf8");
            assert.equal(
                log.includes(SENTINEL),
                false,
                "no state in the access log",
            );
            assert.equal(
                log.includes(CHALLENGE),
                false,
                "no challenge in the access log",
            );
        },
    );
}

/** Sends a raw request line (paths a browser would not send as is). */
async function rawRequest(target) {
    const { connect } = await import("node:net");
    return new Promise((resolve, reject) => {
        const socket = connect(port, "127.0.0.1", () => {
            socket.write(
                `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`,
            );
        });
        let response = "";
        socket.on("data", (chunk) => (response += chunk));
        socket.on("end", () => resolve(response));
        socket.on("error", reject);
    });
}

for (const target of [
    `/desktop-sign-in%${QUERY}`,
    `/desktop-sign-in%zz${QUERY}`,
    `/desktop-sign-in/..%2F..%2Fdesktop-sign-in${QUERY}`,
]) {
    test(
        `malformed ${target.split("?")[0]}: never logs the query`,
        {
            skip: binary ? false : "nginx is not installed",
        },
        async () => {
            const response = await rawRequest(target);
            assert.match(response, /^HTTP\/1\.1 [0-9]{3}/);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const log = readFileSync(accessLog, "utf8");
            assert.equal(log.includes(SENTINEL), false, "no state in the log");
            assert.equal(
                log.includes(CHALLENGE),
                false,
                "no challenge in the log",
            );
        },
    );
}

test(
    "ordinary pages keep their single strict-origin-when-cross-origin policy",
    {
        skip: binary ? false : "nginx is not installed",
    },
    async () => {
        const { headers } = await load("/account?probe=ordinary");
        assert.deepEqual(values(headers, "referrer-policy"), [
            "strict-origin-when-cross-origin",
        ]);
        assert.deepEqual(values(headers, "x-robots-tag"), []);
        // Ordinary requests keep the image's `main` log line, once.
        await new Promise((resolve) => setTimeout(resolve, 200));
        const lines = readFileSync(accessLog, "utf8")
            .split("\n")
            .filter((line) => line.includes('"GET /account?probe=ordinary'));
        assert.equal(lines.length, 1, lines.join("\n"));
        assert.match(
            lines[0],
            /"GET \/account\?probe=ordinary HTTP\/1\.1" 200 /,
        );
    },
);
