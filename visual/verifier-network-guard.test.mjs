// `node --test visual/verifier-network-guard.test.mjs`: the verifier network
// guard's logic, configuration and API surface, without launching a
// browser or opening a socket (the browser proofs are in
// verifier-network-guard.browser.test.mjs and need an OS sandbox).
//
// The source scan below is spelling-based: it keeps today's verifier
// sources on the guarded paths, it does not prevent anything; only the OS
// sandbox around the gate does.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as playwright from "playwright";

import {
    ALLOWED_CONTEXT_OPTIONS,
    GUARD_PROXY_BYPASS,
    NARROW_CDP_COMMANDS,
    PLAYWRIGHT_BROWSER_MEMBERS,
    PLAYWRIGHT_EGRESS_MEMBERS,
    assertContextOptionsAllowed,
    assertLoopbackBaseUrl,
    classifyBlockedRequest,
    installChromiumLaunchGuard,
    isLoopbackLiteralUrl,
    launchGuardedChromium,
} from "./verifier-network-guard.mjs";
import { verifierChildEnvironment } from "./verifier-pool.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(here, "..");

describe("isLoopbackLiteralUrl", () => {
    for (const url of [
        "http://127.0.0.1:8080/x?y=1",
        "https://localhost/",
        "ws://[::1]:9000/socket",
        "wss://LOCALHOST:443/",
        "data:text/plain,hello",
        "blob:http://127.0.0.1/uuid",
        "about:blank",
    ])
        test(`allows ${url}`, () =>
            assert.equal(isLoopbackLiteralUrl(url), true));
    for (const url of [
        "http://example.invalid/",
        "https://192.0.2.1/",
        "http://127.0.0.2/",
        "http://localhost.example.invalid/",
        "http://127.0.0.1.example.invalid/",
        "http://foo.localhost/",
        "http://localhost./",
        "http://[::ffff:127.0.0.1]/",
        "http://user:secret@127.0.0.1/",
        "file:///etc/hosts",
        "chrome-extension://abc/",
        "ftp://127.0.0.1/",
        "http://",
        "not a url",
    ])
        test(`refuses ${url}`, () =>
            assert.equal(isLoopbackLiteralUrl(url), false));
    test("blocked-request classifications carry no path or query", () => {
        assert.deepEqual(
            classifyBlockedRequest("https://example.invalid:8443/p?token=x#y"),
            { scheme: "https", host: "example.invalid:8443" },
        );
        assert.deepEqual(classifyBlockedRequest("::"), {
            scheme: "malformed",
            host: "malformed",
        });
    });
    test("the app base URL must be literal loopback http(s)", () => {
        assert.equal(
            assertLoopbackBaseUrl("http://127.0.0.1:8191").port,
            "8191",
        );
        for (const bad of [
            "http://example.invalid",
            "ws://127.0.0.1",
            "http://127.0.0.1.example.invalid",
            "nope",
        ])
            assert.throws(() => assertLoopbackBaseUrl(bad), {
                name: "VerifierNetworkGuardError",
            });
    });
});

describe("coverage: every browser in the verifier tooling is guarded", () => {
    const sources = [
        ...readdirSync(here)
            .filter((name) => name.endsWith(".mjs"))
            .map((name) => join("visual", name)),
        ...readdirSync(join(projectRoot, "ci", "web"))
            .filter((name) => name.endsWith(".mjs"))
            .map((name) => join("ci", "web", name)),
    ];
    const guardFiles = new Set([
        "visual/verifier-network-guard.mjs",
        "visual/verifier-network-guard.test.mjs",
        "visual/verifier-network-guard.browser.test.mjs",
        "visual/verifier-network-guard-preload.mjs",
    ]);
    const forbidden = [
        [/\bchromium\s*\.\s*launch\b/, "chromium.launch"],
        [/launchPersistentContext/, "launchPersistentContext"],
        [/connectOverCDP|\.connect\(\s*["'`]ws/, "CDP/remote connect"],
        [/\b(firefox|webkit)\b\s*\./, "other engines"],
        [/recordVideo|recordHar/, "video/HAR recording"],
        [/tracing\s*\.\s*start|startTracing/, "tracing"],
        [
            /clientCertificates|ignoreDefaultArgs|httpCredentials/,
            "unsupported options",
        ],
        [
            /launchServer|_electron|_android|newBrowserCDPSession/,
            "other launchers",
        ],
        [/\.pdf\(/, "PDF output"],
        [
            /request\s*\.\s*newContext|\b(page|context)\s*\.\s*request\s*\./,
            "Node-side request contexts",
        ],
        [
            /import\s*\{[^}]*\bchromium\b[^}]*\}\s*from\s*["']playwright/,
            "importing chromium",
        ],
        [/ariaSnapshot|accessibility\s*\.\s*snapshot/, "accessibility dumps"],
        [
            /writeFileSync\([^;]*\.screenshot\(/s,
            "screenshot buffers written outside the privacy guard",
        ],
    ];
    for (const file of sources) {
        if (guardFiles.has(file)) continue;
        test(`${file} launches browsers only through the guard`, () => {
            const text = readFileSync(join(projectRoot, file), "utf8");
            for (const [pattern, name] of forbidden)
                assert.equal(
                    pattern.test(text),
                    false,
                    `${file}: ${name} is not allowed; use launchGuardedChromium`,
                );
            if (/^visual\/verify-.*\.mjs$/.test(file))
                assert.equal(
                    /writeFileSync\([^;]*JSON\.stringify/s.test(text),
                    false,
                    `${file}: write reports with writeEvidenceJson`,
                );
        });
    }
    test("inventory: the 15 standalone verifiers and the sweep use the guard", () => {
        const verifiers = readdirSync(here)
            .filter((name) => /^verify-.*\.mjs$/.test(name))
            .sort();
        assert.equal(
            verifiers.filter((name) => name !== "verify-web-acceptance.mjs")
                .length,
            15,
        );
        for (const name of verifiers)
            assert.match(
                readFileSync(join(here, name), "utf8"),
                /launchGuardedChromium\(/,
                `${name} must launch through launchGuardedChromium`,
            );
    });
});

describe("launch configuration (static)", () => {
    test("no launch options at all: args, ignoreDefaultArgs, proxy, channel are refused before launching", async () => {
        for (const options of [
            { args: ["--proxy-server=direct://"] },
            { args: ["-proxy-server=direct://"] },
            { args: ["-host-resolver-rules=MAP * 127.0.0.1"] },
            { ignoreDefaultArgs: true },
            { ignoreDefaultArgs: ["--disable-quic"] },
            { proxy: { server: "http://127.0.0.1:1" } },
            { channel: "chrome" },
            { headless: false },
            null,
            "nope",
        ])
            await assert.rejects(launchGuardedChromium(options), {
                name: "VerifierNetworkGuardError",
            });
        await assert.rejects(launchGuardedChromium({}, {}), {
            name: "VerifierNetworkGuardError",
        });
    });

    test("the bypass list removes the implicit loopback bypass and names only the three literal hosts", () => {
        assert.equal(
            GUARD_PROXY_BYPASS,
            "<-loopback>,127.0.0.1,localhost,[::1]",
        );
    });

    test("pinned Playwright: it passes bypass tokens through and adds <-loopback> only when none is named", () => {
        const require = createRequire(import.meta.url);
        const core = readFileSync(
            join(
                dirname(require.resolve("playwright-core/package.json")),
                "lib",
                "coreBundle.js",
            ),
            "utf8",
        );
        // If these change, re-check GUARD_PROXY_BYPASS against the new code.
        assert.match(
            core,
            /proxyBypassRules\.push\(\.\.\.proxy\.bypass\.split\(","\)\.map\(\(t\) => t\.trim\(\)\)\.map\(\(t\) => t\.startsWith\("\."\) \? "\*" \+ t : t\)\)/,
        );
        assert.match(
            core,
            /\["localhost", "127\.0\.0\.1", "::1", "\[::\]", "\[::1\]", "<loopback>", "<-loopback>"\]\.some/,
        );
        assert.equal(
            require("playwright-core/package.json").version,
            "1.62.1",
            "Playwright changed: re-check the proxy, args and client-certificate paths",
        );
    });

    test("context options are an allowlist: proxy, client certificates, recording, credentials refused", () => {
        assertContextOptionsAllowed({
            viewport: { width: 1, height: 1 },
            serviceWorkers: "block",
            reducedMotion: "reduce",
        });
        for (const key of [
            "clientCertificates",
            "proxy",
            "recordVideo",
            "recordHar",
            "httpCredentials",
            "acceptDownloads",
            "baseURL",
            "extraHTTPHeaders",
            "storageState",
        ])
            assert.throws(() => assertContextOptionsAllowed({ [key]: {} }), {
                name: "VerifierNetworkGuardError",
            });
        assert.ok(!ALLOWED_CONTEXT_OPTIONS.includes("clientCertificates"));
    });

    test("only the two touch input CDP commands verify-onboarding needs are allowed", () => {
        assert.deepEqual(
            [...NARROW_CDP_COMMANDS],
            ["Input.synthesizeScrollGesture", "Input.dispatchTouchEvent"],
        );
    });
});

/** Own method names of `object`'s class prototype (the real API, not instance stubs). */
function prototypeMethods(object) {
    const prototype = Object.getPrototypeOf(object);
    return Object.getOwnPropertyNames(prototype)
        .filter(
            (name) =>
                name !== "constructor" &&
                typeof Object.getOwnPropertyDescriptor(prototype, name)
                    .value === "function",
        )
        .sort();
}

describe("preload: every real egress member of the pinned Playwright is refused", () => {
    // Members that start, attach to or connect nothing (pinned so a new
    // Playwright member must be classified before the tests pass).
    const NON_EGRESS = {
        browserType: ["_browserFromConnectResult", "executablePath", "name"],
        android: ["setDefaultTimeout"],
        electron: [],
        request: [],
    };
    const owners = () => ({
        browserType: [
            playwright.chromium,
            playwright.firefox,
            playwright.webkit,
        ],
        android: [playwright._android],
        electron: [playwright._electron],
        request: [playwright.request],
    });

    test("inventory: each owner's real methods are exactly the guarded egress members plus the known safe ones", () => {
        for (const [owner, objects] of Object.entries(owners()))
            for (const object of objects)
                assert.deepEqual(
                    prototypeMethods(object),
                    [
                        ...PLAYWRIGHT_EGRESS_MEMBERS[owner],
                        ...NON_EGRESS[owner],
                    ].sort(),
                    owner,
                );
        // No stub for an API that does not exist: Android has no `launch`.
        assert.equal("launch" in playwright._android, false);
        assert.equal(typeof playwright._electron.launch, "function");
    });

    test("after installChromiumLaunchGuard, every egress member of every owner refuses (Electron separately)", async () => {
        const original = playwright.chromium.launch;
        await installChromiumLaunchGuard();
        assert.notEqual(playwright.chromium.launch, original);
        await assert.rejects(
            playwright.chromium.launch({ ignoreDefaultArgs: true }),
            { name: "VerifierNetworkGuardError" },
        );
        for (const engine of owners().browserType)
            for (const member of PLAYWRIGHT_EGRESS_MEMBERS.browserType) {
                if (engine === playwright.chromium && member === "launch")
                    continue;
                await assert.rejects(
                    engine[member]("http://127.0.0.1:1"),
                    { name: "VerifierNetworkGuardError" },
                    `${engine.name()}.${member}`,
                );
            }
        for (const engine of owners().browserType)
            await assert.rejects(engine._serverLauncher.launchServer({}), {
                name: "VerifierNetworkGuardError",
            });
        for (const member of PLAYWRIGHT_EGRESS_MEMBERS.android)
            await assert.rejects(
                playwright._android[member]("ws://127.0.0.1:1"),
                { name: "VerifierNetworkGuardError" },
                `_android.${member}`,
            );
        await assert.rejects(
            playwright._android._serverLauncher.launchServer({}),
            { name: "VerifierNetworkGuardError" },
        );
        assert.equal("launch" in playwright._android, false, "not invented");
        await assert.rejects(
            playwright._electron.launch({ executablePath: "/nonexistent" }),
            { name: "VerifierNetworkGuardError" },
            "_electron.launch",
        );
        await assert.rejects(playwright.request.newContext(), {
            name: "VerifierNetworkGuardError",
        });
    });

    test("the real preload in a child process (NODE_OPTIONS from nodeOptionsImporting, allowlisted env) refuses the egress members", () => {
        const run = spawnSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                [
                    'import * as pw from "playwright";',
                    "const results = [];",
                    "for (const [label, call] of [",
                    '  ["chromium.connectOverCDP", () => pw.chromium.connectOverCDP("http://127.0.0.1:1")],',
                    '  ["firefox.launch", () => pw.firefox.launch()],',
                    '  ["_android.devices", () => pw._android.devices()],',
                    '  ["_android.connect", () => pw._android.connect("ws://127.0.0.1:1")],',
                    '  ["_electron.launch", () => pw._electron.launch({})],',
                    '  ["request.newContext", () => pw.request.newContext()],',
                    '  ["chromium.launch(options)", () => pw.chromium.launch({ args: ["--x"] })],',
                    "]) {",
                    "  try { await call(); results.push(`${label}:allowed`); }",
                    "  catch (error) { results.push(`${label}:${error.name}`); }",
                    "}",
                    "console.log(JSON.stringify(results));",
                ].join("\n"),
            ],
            {
                cwd: projectRoot,
                encoding: "utf8",
                env: verifierChildEnvironment(
                    {
                        PATH: process.env.PATH,
                        HOME: process.env.HOME,
                        TMPDIR: process.env.TMPDIR,
                        NODE_OPTIONS:
                            "--require=/nonexistent/synthetic-inherited.cjs",
                    },
                    join(here, "verifier-network-guard-preload.mjs"),
                ),
            },
        );
        assert.equal(run.status, 0, run.stderr);
        for (const entry of JSON.parse(run.stdout.trim()))
            assert.match(entry, /:VerifierNetworkGuardError$/, entry);
    });
});

describe("guarded browser: the pinned Browser class is inventoried (Browser.bind starts a server)", () => {
    test("every method of the client Browser class is refused, wrapped or allowed, and bind is refused", () => {
        // The class is not exported: read it from the pinned package source.
        const require = createRequire(import.meta.url);
        const core = readFileSync(
            join(
                dirname(require.resolve("playwright-core/package.json")),
                "lib",
                "coreBundle.js",
            ),
            "utf8",
        );
        const start = core.indexOf("Browser2 = class extends ChannelOwner {");
        assert.ok(start > 0, "Browser class not found: re-inventory");
        const end = core.indexOf("\n    };\n", start);
        const methods = [
            ...core
                .slice(start, end)
                .matchAll(
                    /^ {6}(?:static )?(?:async )?([A-Za-z_][A-Za-z0-9_]*)\(/gm,
                ),
        ]
            .map((match) => match[1])
            .filter((name) => !["constructor", "from"].includes(name))
            .sort();
        assert.deepEqual(
            methods,
            [
                ...PLAYWRIGHT_BROWSER_MEMBERS.refused,
                ...PLAYWRIGHT_BROWSER_MEMBERS.wrapped,
                ...PLAYWRIGHT_BROWSER_MEMBERS.allowed,
            ].sort(),
        );
        assert.ok(PLAYWRIGHT_BROWSER_MEMBERS.refused.includes("bind"));
        assert.match(
            core.slice(start, end),
            /async bind\(title, options = \{\}\) \{\n\s+const \{ endpoint \} = await this\._channel\.startServer/,
        );
    });

    test("the guard applies every refused Browser member on launch (source check; the refusal itself needs a browser)", () => {
        const source = readFileSync(
            join(here, "verifier-network-guard.mjs"),
            "utf8",
        );
        assert.match(
            source,
            /for \(const member of PLAYWRIGHT_BROWSER_MEMBERS\.refused\)/,
        );
    });
});
