import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { wouldDirtyCheckout } from "./checkout-paths.mjs";
import { PROJECT_ROOT } from "./lib.mjs";
import { startStaticServer } from "./static-server.mjs";

// Full web gate against a production export instead of a Metro dev server:
//
//   1. `expo export --platform web` once, with EXPO_PUBLIC_VISUAL_LAB=1 so the
//      `/orb-lab` fixtures exist without `__DEV__` (`src/app/orb-lab.web.tsx`);
//   2. serve it with production routing (`static-server.mjs`, like
//      `ci/web/nginx.conf`);
//   3. run `verify-web-acceptance.mjs --verifiers` against it, verifiers in
//      parallel (`--verifier-concurrency`, default 4).
//
// The same export also serves the hosted-auth verifier in full: it needs a
// production bundle (no Expo development overlay over the auth SDK's retry
// controls), which is what the export is, so `--auth-url` points at the same
// server.
//
// Usage: npm run web:gate -- [--port=8191] [--dist=<existing export>]
//          [--keep-dist] [--verifier-concurrency=<n>] [--only=…] [--sections=…]
//          [--no-verifiers]
// Evidence: CONDUIT_EVIDENCE_ROOT (default as verify-web-acceptance.mjs).

const options = new Map();
const passThrough = [];
for (const arg of process.argv.slice(2)) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error(`Unrecognized argument: ${arg}`);
    const [, key, value = "true"] = match;
    if (["port", "dist", "keep-dist", "no-verifiers"].includes(key))
        options.set(key, value);
    else passThrough.push(arg);
}
const port = Number(options.get("port") ?? 8191);
const providedDist = options.get("dist");
const keepDist = options.has("keep-dist") || Boolean(providedDist);

function timed(label, fn) {
    const started = Date.now();
    const result = fn();
    console.log(
        `[web-gate] ${label}: ${Math.round((Date.now() - started) / 1000)}s`,
    );
    return result;
}

function run(command, args, env = process.env) {
    const result = spawnSync(command, args, {
        cwd: PROJECT_ROOT,
        env,
        stdio: "inherit",
    });
    if (result.status !== 0)
        throw new Error(`${command} ${args.join(" ")} exited ${result.status}`);
}

const started = Date.now();
// The sweep fingerprints the checkout before and after the run and fails if
// it changed, so the export must not land at a path git would report. The
// temporary export goes to the system temp folder, or to the ignored
// `artifacts/` folder if TMPDIR points into the checkout; an explicit
// --dist inside the checkout must be git-ignored.
if (providedDist && wouldDirtyCheckout(providedDist))
    throw new Error(
        `--dist ${providedDist} is inside the checkout and not git-ignored; the gate's tree check would fail. Use a path outside the checkout or under artifacts/.`,
    );
const tempParent = wouldDirtyCheckout(tmpdir())
    ? join(PROJECT_ROOT, "artifacts")
    : tmpdir();
mkdirSync(tempParent, { recursive: true });
const dist =
    providedDist ?? mkdtempSync(join(tempParent, "conduit-web-gate-export-"));
let server;
let exitCode = 1;
try {
    if (!providedDist) {
        timed("git hash", () =>
            run(process.execPath, ["scripts/write-git-hash.js"]),
        );
        timed("expo export (web, visual lab on)", () =>
            run(
                "npx",
                ["expo", "export", "--platform", "web", "--output-dir", dist],
                { ...process.env, EXPO_PUBLIC_VISUAL_LAB: "1" },
            ),
        );
    } else if (!existsSync(join(dist, "index.html"))) {
        throw new Error(`--dist ${dist} has no index.html`);
    }
    server = await startStaticServer({ root: dist, port });
    console.log(`[web-gate] serving ${dist} at ${server.url}`);
    const gateStarted = Date.now();
    const verifierArgs = options.has("no-verifiers")
        ? []
        : ["--verifiers", `--auth-url=${server.url}`];
    exitCode = await new Promise((resolve) => {
        const child = spawn(
            process.execPath,
            [
                "visual/verify-web-acceptance.mjs",
                ...verifierArgs,
                ...passThrough,
            ],
            {
                cwd: PROJECT_ROOT,
                env: { ...process.env, CONDUIT_WEB_URL: server.url },
                stdio: "inherit",
            },
        );
        const forward = (signal) => child.kill(signal);
        process.once("SIGINT", forward);
        process.once("SIGTERM", forward);
        child.on("close", (code) => resolve(code ?? 1));
    });
    console.log(
        `[web-gate] acceptance + verifiers: ${Math.round((Date.now() - gateStarted) / 1000)}s`,
    );
} catch (error) {
    console.error(`[web-gate] ${error.message}`);
} finally {
    await server?.close();
    if (!keepDist) rmSync(dist, { recursive: true, force: true });
    else console.log(`[web-gate] export kept at ${dist}`);
    console.log(
        `[web-gate] total ${Math.round((Date.now() - started) / 1000)}s, exit ${exitCode}`,
    );
}
process.exitCode = exitCode;
