// Pins the gate's static server routing against `ci/web/nginx.conf` and its
// refusal of symlinks and special files (root and every ancestor, path
// components, folder indexes and the SPA fallback) and of unreadable paths:
//   node --test visual/static-server.test.mjs
// Synthetic files under the test's temporary folder only; loopback port 0.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import {
    resolveStaticRoot,
    routeStaticRequest,
    startStaticServer,
} from "./static-server.mjs";

const SHELL = "<!doctype html>app";
let scratch;
let root;
let server;
before(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "static-server-")));
    root = join(scratch, "export");
    mkdirSync(join(root, "_expo", "static", "js", "web"), { recursive: true });
    writeFileSync(join(root, "index.html"), SHELL);
    writeFileSync(join(root, "_expo", "static", "js", "web", "entry.js"), "1;");
    writeFileSync(join(root, "service-worker.js"), "self;");
    writeFileSync(join(scratch, "outside-synthetic.txt"), "outside");
    server = await startStaticServer({ root, port: 0 });
});
after(async () => {
    await server?.close();
    rmSync(scratch, { recursive: true, force: true });
});

const get = (path) => fetch(new URL(path, server.url));

/** A fresh export folder with `index.html` and the given extra setup. */
function exportWith(name, setup) {
    const dir = join(scratch, name);
    mkdirSync(dir);
    writeFileSync(join(dir, "index.html"), SHELL);
    setup?.(dir);
    return dir;
}

test("deep links fall back to index.html; existing files are served", async () => {
    for (const path of ["/", "/settings", "/orb-lab?scenario=x", "/a/b/c"]) {
        const response = await get(path);
        assert.equal(response.status, 200, path);
        assert.equal(await response.text(), SHELL, path);
        assert.match(response.headers.get("content-type"), /text\/html/);
    }
    const js = await get("/_expo/static/js/web/entry.js");
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type"), /javascript/);
    assert.equal(await js.text(), "1;");
});

test("missing assets, service worker or manifest are 404s, never the app shell", async () => {
    for (const path of [
        "/_expo/static/js/web/missing.js",
        "/icons/missing.png",
        "/fonts/x.woff2",
        "/manifest.webmanifest",
    ])
        assert.equal((await get(path)).status, 404, path);
    assert.equal((await get("/service-worker.js")).status, 200);
    assert.equal(await (await get("/healthz")).text(), "ok\n");
});

test("paths cannot escape the export folder; bad encodings are 400", () => {
    for (const path of ["/../../etc/passwd", "/%2e%2e/%2e%2e/etc/passwd"]) {
        const route = routeStaticRequest(root, path);
        assert.equal(route.status, 200, path);
        assert.equal(route.file, join(root, "index.html"), path);
    }
    assert.equal(routeStaticRequest(root, "/%E0%A4%A").status, 400);
    assert.equal(routeStaticRequest(root, "/x%00.js").status, 400);
    // A file used as a folder is missing (fallback), not an error.
    assert.equal(
        routeStaticRequest(root, "/index.html/x").file,
        join(root, "index.html"),
    );
});

test("internal and external symlinks are 403 as files, folders and folders on the way", () => {
    const dir = exportWith("links", (base) => {
        mkdirSync(join(base, "real"));
        writeFileSync(join(base, "real", "file.txt"), "inside");
        symlinkSync(join(base, "index.html"), join(base, "internal.txt"));
        symlinkSync(join(base, "real"), join(base, "internal-dir"));
        symlinkSync(
            join(scratch, "outside-synthetic.txt"),
            join(base, "external.txt"),
        );
        symlinkSync(scratch, join(base, "external-dir"));
    });
    assert.equal(routeStaticRequest(dir, "/real/file.txt").status, 200);
    for (const path of [
        "/internal.txt",
        "/internal-dir",
        "/internal-dir/",
        "/internal-dir/file.txt",
        "/internal-dir/missing.txt",
        "/internal-dir/missing-route",
        "/external.txt",
        "/external-dir/outside-synthetic.txt",
        "/external-dir/missing.js",
    ])
        assert.deepEqual(
            routeStaticRequest(dir, path),
            { status: 403, file: null },
            path,
        );
});

test("a symlinked or special index.html is refused, as the folder index and as the SPA fallback", () => {
    const internal = exportWith("index-internal", (base) => {
        writeFileSync(join(base, "real-index.html"), SHELL);
        rmSync(join(base, "index.html"));
        symlinkSync(join(base, "real-index.html"), join(base, "index.html"));
    });
    const external = exportWith("index-external", (base) => {
        rmSync(join(base, "index.html"));
        symlinkSync(
            join(scratch, "outside-synthetic.txt"),
            join(base, "index.html"),
        );
        mkdirSync(join(base, "docs"));
        symlinkSync(
            join(scratch, "outside-synthetic.txt"),
            join(base, "docs", "index.html"),
        );
    });
    for (const dir of [internal, external])
        for (const path of ["/", "/settings", "/deep/missing/route"])
            assert.deepEqual(
                routeStaticRequest(dir, path),
                { status: 403, file: null },
                `${dir} ${path}`,
            );
    assert.equal(routeStaticRequest(external, "/docs/").status, 403);
    const fifo = exportWith("index-fifo", (base) => {
        rmSync(join(base, "index.html"));
        spawnSync("mkfifo", [join(base, "index.html")]);
    });
    assert.equal(routeStaticRequest(fifo, "/settings").status, 403);
    assert.throws(() => startStaticServer({ root: internal }), {
        name: "StaticServerRootError",
    });
});

test("the root must be a real folder: a symlinked root is refused before serving", () => {
    const real = exportWith("root-real");
    const alias = join(scratch, "root-alias");
    symlinkSync(real, alias);
    assert.throws(() => resolveStaticRoot(alias), {
        name: "StaticServerRootError",
    });
    assert.throws(() => startStaticServer({ root: alias }), {
        name: "StaticServerRootError",
    });
    assert.throws(() => resolveStaticRoot(join(scratch, "no-such-root")), {
        name: "StaticServerRootError",
    });
    assert.equal(resolveStaticRoot(real), real);
});

test("changes after start: a root or index replaced by a symlink is refused", async () => {
    const dir = exportWith("swapped");
    const target = exportWith("swapped-target");
    const swapped = await startStaticServer({ root: dir, port: 0 });
    try {
        const fetchPath = (path) => fetch(new URL(path, swapped.url));
        assert.equal((await fetchPath("/settings")).status, 200);
        rmSync(join(dir, "index.html"));
        symlinkSync(
            join(scratch, "outside-synthetic.txt"),
            join(dir, "index.html"),
        );
        const refused = await fetchPath("/settings");
        assert.equal(refused.status, 403);
        assert.equal((await refused.text()).includes("outside"), false);
        // The root itself moved away and replaced by a link to a real export.
        renameSync(dir, `${dir}-moved`);
        symlinkSync(target, dir);
        assert.equal((await fetchPath("/settings")).status, 403);
    } finally {
        await swapped.close();
    }
});

test("review r7 repro: a root ANCESTOR replaced by a link after start is refused (completed rename, then HTTP)", async () => {
    const parent = join(scratch, "served-parent");
    const dir = join(parent, "dist");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), "synthetic intended export");
    const other = join(scratch, "outside-parent");
    mkdirSync(join(other, "dist"), { recursive: true });
    writeFileSync(
        join(other, "dist", "index.html"),
        "synthetic outside export",
    );
    writeFileSync(
        join(other, "dist", "outside.txt"),
        "synthetic outside sentinel",
    );
    const served = await startStaticServer({ root: dir, port: 0 });
    try {
        const fetchPath = (path) => fetch(new URL(path, served.url));
        assert.equal(
            await (await fetchPath("/settings")).text(),
            "synthetic intended export",
        );
        renameSync(parent, `${parent}-moved`);
        symlinkSync(other, parent);
        for (const path of ["/settings", "/outside.txt", "/"]) {
            const response = await fetchPath(path);
            const text = await response.text();
            assert.equal(response.status, 403, path);
            assert.equal(text.includes("synthetic outside"), false, path);
        }
    } finally {
        await served.close();
    }
});

test("review r7 repro: an unreadable component (EACCES) is a 500, never the SPA fallback", async () => {
    const dir = exportWith("permission-root");
    mkdirSync(join(dir, "locked"));
    writeFileSync(join(dir, "locked", "exists.txt"), "synthetic");
    const served = await startStaticServer({ root: dir, port: 0 });
    chmodSync(join(dir, "locked"), 0);
    try {
        assert.deepEqual(routeStaticRequest(dir, "/locked/exists.txt"), {
            status: 500,
            file: null,
        });
        const response = await fetch(new URL("/locked/exists.txt", served.url));
        assert.equal(response.status, 500);
        assert.equal((await response.text()).includes(SHELL), false);
        // A plain missing path still falls back.
        assert.equal(routeStaticRequest(dir, "/missing/route").status, 200);
    } finally {
        chmodSync(join(dir, "locked"), 0o700);
        await served.close();
    }
});
