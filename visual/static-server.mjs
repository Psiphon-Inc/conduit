import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Minimal static server for an `expo export --platform web` folder, routed
 * like production (`ci/web/nginx.conf`): an existing file is served as is;
 * a missing static asset (by extension) or service worker / manifest is a
 * 404; every other path falls back to `index.html` (`try_files $uri $uri/
 * /index.html`), so deep links reach the single-page app. `/healthz` answers
 * `ok`. No caching headers beyond `no-cache` on HTML, so each test browser
 * reads the current build.
 *
 * CLI: `node visual/static-server.mjs <dir> [--port=8191] [--host=127.0.0.1]`
 */

const TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
    ".txt": "text/plain; charset=utf-8",
};
// nginx.conf's `location ~* \.(?:avif|css|…|woff2)$ { try_files $uri =404; }`.
const ASSET_EXTENSIONS = new Set([
    ".avif",
    ".css",
    ".gif",
    ".ico",
    ".jpg",
    ".jpeg",
    ".js",
    ".png",
    ".svg",
    ".ttf",
    ".wasm",
    ".webp",
    ".woff",
    ".woff2",
]);
const EXACT_ONLY = new Set(["/service-worker.js", "/manifest.webmanifest"]);
const LOOPBACK = new Set(["127.0.0.1", "0.0.0.0", "::1", "localhost"]);

function fileAt(path) {
    try {
        const stat = statSync(path);
        if (stat.isFile()) return path;
        if (stat.isDirectory()) {
            const index = join(path, "index.html");
            if (statSync(index).isFile()) return index;
        }
    } catch {
        // Missing: handled by the caller.
    }
    return null;
}

/**
 * Resolves a request path to `{status, file}` under `root` with the
 * production routing above. Exported for tests.
 */
export function routeStaticRequest(root, pathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return { status: 400, file: null };
    }
    const base = resolve(root);
    const target = resolve(base, `.${normalize(`/${decoded}`)}`);
    if (target !== base && !target.startsWith(`${base}${sep}`))
        return { status: 403, file: null };
    const file = fileAt(target);
    if (file) return { status: 200, file };
    if (EXACT_ONLY.has(decoded) || ASSET_EXTENSIONS.has(extname(decoded)))
        return { status: 404, file: null };
    return { status: 200, file: join(base, "index.html") };
}

/** Starts the server; resolves to `{url, close()}` once it listens. */
export function startStaticServer({ root, port = 0, host = "127.0.0.1" }) {
    if (!fileAt(join(root, "index.html")))
        throw new Error(`No index.html in ${root}: run expo export first`);
    const server = createServer((request, response) => {
        const { pathname } = new URL(request.url ?? "/", "http://localhost");
        if (pathname === "/healthz") {
            response.writeHead(200, { "Content-Type": "text/plain" });
            response.end("ok\n");
            return;
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
            response.writeHead(405, { Allow: "GET, HEAD" });
            response.end();
            return;
        }
        const { status, file } = routeStaticRequest(root, pathname);
        if (!file) {
            response.writeHead(status, { "Content-Type": "text/plain" });
            response.end(`${status}\n`);
            return;
        }
        const type =
            TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
        response.writeHead(200, {
            "Content-Type": type,
            "Content-Length": statSync(file).size,
            "X-Content-Type-Options": "nosniff",
            ...(type.startsWith("text/html")
                ? { "Cache-Control": "no-cache" }
                : {}),
        });
        if (request.method === "HEAD") {
            response.end();
            return;
        }
        createReadStream(file).pipe(response);
    });
    return new Promise((resolvePromise, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
            const address = server.address();
            resolvePromise({
                // Same origin as the dev server's `localhost` URLs.
                url: `http://${LOOPBACK.has(host) ? "localhost" : host}:${address.port}`,
                close: () =>
                    new Promise((done) => {
                        server.closeAllConnections?.();
                        server.close(() => done());
                    }),
            });
        });
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const options = Object.fromEntries(
        process.argv
            .slice(2)
            .filter((arg) => arg.startsWith("--"))
            .map((arg) => arg.slice(2).split("=")),
    );
    const root = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
    if (!root) {
        console.error(
            "Usage: node visual/static-server.mjs <dir> [--port=8191] [--host=127.0.0.1]",
        );
        process.exit(2);
    }
    const server = await startStaticServer({
        root,
        port: Number(options.port ?? 8191),
        host: options.host ?? "127.0.0.1",
    });
    console.log(`Serving ${root} at ${server.url}`);
    const stop = () => server.close().then(() => process.exit(0));
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
}
