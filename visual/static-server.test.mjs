// Pins the gate's static server routing against `ci/web/nginx.conf`:
//   node --test visual/static-server.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { routeStaticRequest, startStaticServer } from "./static-server.mjs";

let root;
let server;
before(async () => {
    root = mkdtempSync(join(tmpdir(), "static-server-"));
    writeFileSync(join(root, "index.html"), "<!doctype html>app");
    mkdirSync(join(root, "_expo", "static", "js", "web"), { recursive: true });
    writeFileSync(join(root, "_expo", "static", "js", "web", "entry.js"), "1;");
    writeFileSync(join(root, "service-worker.js"), "self;");
    server = await startStaticServer({ root, port: 0 });
});
after(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
});

const get = (path) => fetch(new URL(path, server.url));

test("deep links fall back to index.html; existing files are served", async () => {
    for (const path of ["/", "/settings", "/orb-lab?scenario=x", "/a/b/c"]) {
        const response = await get(path);
        assert.equal(response.status, 200, path);
        assert.equal(await response.text(), "<!doctype html>app", path);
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

test("paths cannot escape the export folder", () => {
    assert.equal(routeStaticRequest(root, "/../../etc/passwd").status, 200);
    assert.equal(
        routeStaticRequest(root, "/../../etc/passwd").file,
        join(root, "index.html"),
    );
    assert.equal(routeStaticRequest(root, "/%E0%A4%A").status, 400);
});
