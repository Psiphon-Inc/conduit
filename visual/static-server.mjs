import {
    closeSync,
    constants,
    createReadStream,
    fstatSync,
    lstatSync,
    openSync,
    realpathSync,
} from "node:fs";
import { createServer } from "node:http";
import {
    dirname,
    extname,
    join,
    normalize,
    relative,
    resolve,
    sep,
} from "node:path";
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

/** Thrown when the served root is not a real folder (a symlink or missing). */
export class StaticServerRootError extends Error {
    constructor(message) {
        super(message);
        this.name = "StaticServerRootError";
    }
}

/**
 * The canonical served folder: `root` must be an existing real folder, not
 * a symlink itself (its ancestors may be, e.g. macOS `/var`), and is served
 * from its real path, so every containment check below compares canonical
 * paths.
 */
export function resolveStaticRoot(root) {
    let stat;
    try {
        stat = lstatSync(resolve(root));
    } catch {
        throw new StaticServerRootError("Static server: the root is missing");
    }
    if (stat.isSymbolicLink() || !stat.isDirectory())
        throw new StaticServerRootError(
            "Static server: the root must be a real folder, not a symlink",
        );
    return realpathSync(resolve(root));
}

/**
 * The canonical root and the identity (device, inode) of it and of every
 * ancestor folder up to `/`, taken when the server starts.
 */
export function pinStaticRoot(root) {
    const base = resolveStaticRoot(root);
    const folders = [];
    for (let path = base; ; path = dirname(path)) {
        const stat = lstatSync(path);
        folders.push({ path, dev: stat.dev, ino: stat.ino });
        if (dirname(path) === path) break;
    }
    return { base, folders };
}

/**
 * Whether the pinned root and every ancestor are still the same real
 * folders (a completed rename, replacement or symlink anywhere on the path
 * fails). Checked on every request; nothing guards the instant between
 * this check and the open.
 */
export function isStaticRootPinned({ folders }) {
    return folders.every(({ path, dev, ino }) => {
        const stat = lstatOrNull(path);
        return (
            stat !== null &&
            !stat.error &&
            stat.isDirectory() &&
            !stat.isSymbolicLink() &&
            stat.dev === dev &&
            stat.ino === ino
        );
    });
}

/**
 * `lstat` of `path`: null when nothing is there (ENOENT, ENOTDIR), and
 * `{ error: true }` for any other failure (EACCES, ELOOP, …), which callers
 * refuse instead of treating as missing.
 */
function lstatOrNull(path) {
    try {
        return lstatSync(path);
    } catch (error) {
        return error.code === "ENOENT" || error.code === "ENOTDIR"
            ? null
            : { error: true };
    }
}

/**
 * What is at `path` under `base`: `{ file }` (a regular file, or a folder's
 * regular index.html), `{ missing: true }`, `{ refused: true }` (`base` is
 * no longer a real folder, or a component from `base` to the file,
 * inclusive, is a symlink or anything but a regular file/folder) or
 * `{ error: true }` (a component cannot be read, e.g. EACCES).
 */
function regularFileAt(base, path) {
    const baseStat = lstatOrNull(base);
    if (!baseStat || baseStat.error) return { error: true };
    if (!baseStat.isDirectory() || baseStat.isSymbolicLink())
        return { refused: true };
    let current = base;
    for (const part of relative(base, path).split(sep).filter(Boolean)) {
        current = join(current, part);
        const stat = lstatOrNull(current);
        if (!stat) return { missing: true };
        if (stat.error) return { error: true };
        if (!stat.isFile() && !stat.isDirectory()) return { refused: true };
    }
    const stat = lstatOrNull(current);
    if (!stat) return { missing: true };
    if (stat.error) return { error: true };
    if (stat.isFile()) return { file: current };
    // A folder: its index.html, under the same rules.
    const index = lstatOrNull(join(current, "index.html"));
    if (!index) return { missing: true };
    if (index.error) return { error: true };
    if (!index.isFile()) return { refused: true };
    return { file: join(current, "index.html") };
}

/**
 * Resolves a request path to `{status, file}` under the canonical `root`
 * with the production routing above: symlinks and special files are 403
 * wherever they are (the requested path, a folder on the way, a folder's
 * index.html or the SPA fallback `index.html`), as is a root that is no
 * longer a real folder; a component that cannot be read (EACCES) is a
 * 500, never treated as missing. Exported for tests. No guarantee against
 * a concurrent rename between this check and the open (see `openNoFollow`).
 */
export function routeStaticRequest(root, pathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return { status: 400, file: null };
    }
    if (decoded.includes("\0")) return { status: 400, file: null };
    const base = resolve(root);
    const target = resolve(base, `.${normalize(`/${decoded}`)}`);
    if (target !== base && !target.startsWith(`${base}${sep}`))
        return { status: 403, file: null };
    const found = regularFileAt(base, target);
    if (found.error) return { status: 500, file: null };
    if (found.refused) return { status: 403, file: null };
    if (found.file) return { status: 200, file: found.file };
    if (EXACT_ONLY.has(decoded) || ASSET_EXTENSIONS.has(extname(decoded)))
        return { status: 404, file: null };
    const fallback = regularFileAt(base, join(base, "index.html"));
    if (fallback.file) return { status: 200, file: fallback.file };
    if (fallback.error) return { status: 500, file: null };
    return { status: fallback.refused ? 403 : 404, file: null };
}

/**
 * Opens `file` read-only without following a final symlink (O_NOFOLLOW)
 * and checks it is still a regular file; null otherwise.
 */
function openNoFollow(file) {
    let fd;
    try {
        fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
        const stat = fstatSync(fd);
        if (stat.isFile()) return { fd, size: stat.size };
    } catch {
        // Refused or vanished: handled by the caller.
    }
    if (fd !== undefined) closeSync(fd);
    return null;
}

/** Starts the server; resolves to `{url, close()}` once it listens. */
export function startStaticServer({ root, port = 0, host = "127.0.0.1" }) {
    const pinned = pinStaticRoot(root);
    const { base } = pinned;
    if (!regularFileAt(base, join(base, "index.html")).file)
        throw new StaticServerRootError(
            "Static server: no regular index.html in the root (run expo export first)",
        );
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
        if (!isStaticRootPinned(pinned)) {
            response.writeHead(403, { "Content-Type": "text/plain" });
            response.end("403\n");
            return;
        }
        const { status, file } = routeStaticRequest(base, pathname);
        const opened = file ? openNoFollow(file) : null;
        if (!opened) {
            const code = file ? 403 : status;
            response.writeHead(code, { "Content-Type": "text/plain" });
            response.end(`${code}\n`);
            return;
        }
        const type =
            TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
        response.writeHead(200, {
            "Content-Type": type,
            "Content-Length": opened.size,
            "X-Content-Type-Options": "nosniff",
            ...(type.startsWith("text/html")
                ? { "Cache-Control": "no-cache" }
                : {}),
        });
        if (request.method === "HEAD") {
            closeSync(opened.fd);
            response.end();
            return;
        }
        createReadStream(null, { fd: opened.fd }).pipe(response);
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
