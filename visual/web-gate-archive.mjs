// Pinned, .env-free inputs for one web gate run, built by the gate itself
// in the same invocation (no reuse of earlier exports or manifests: the
// gate's in-memory receipt is the only provenance, see web-gate.mjs).
//
// - Source: `git archive <commit>` of the app (`archiveCommitSource`): the
//   commit's tree is checked first (regular files only: no symlinks,
//   submodules or unsafe paths), the tracked `.env*.example` files are
//   removed and any other `.env*` file is refused; the result is walked
//   again (regular files only) and fingerprinted.
// - Tooling: never copied. The verifiers run from the checkout's own
//   `visual/`, which the OS sandbox provides as a read-only input; before
//   any build, `verifyToolingTree` checks its layout (top-level `.mjs`,
//   `.json`, `.md` files only, plus the ignored `baselines/`; no nested
//   folders such as a `node_modules` shadow, no links) and that it is
//   exactly `visual/` of the selected tooling commit (git blob ids), or
//   names it an explicit DRAFT by fingerprint. `assertSanctionedDependencies`
//   allows exactly one dependency folder on the resolution path: the
//   checkout's real `node_modules` (no `node_modules` in any ancestor).
// - Dependencies for the build copy: the checkout's `node_modules`, mounted
//   by symlink at `<copy>/node_modules` only (the one link
//   `fingerprintDirectory` may skip). A symlink is NOT read-only protection:
//   only the OS sandbox makes dependencies, tooling and toolchain read-only.
// - Exports (`buildWebExport`): `expo export --platform web` under `env -i`
//   with exactly `exportEnvironment` (synthetic values only), then walked
//   (regular files only) and fingerprinted.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { buildSyntheticClerkPublishableKey } from "./synthetic-clerk-publishable-key.mjs";
import { runChildCoded } from "./verifier-pool.mjs";

/** The loopback HCB origin every export points at (a verifier's fake HCB). */
export const WEB_GATE_HOSTED_BASE_URL = "http://127.0.0.1:18181";

/** Export variants: `plain` (no auth SDK) and `synthetic-auth` (synthetic key). */
export const WEB_GATE_EXPORT_VARIANTS = Object.freeze([
    "plain",
    "synthetic-auth",
]);

/** The dependency mount: the only symlink a fingerprinted tree may hold. */
export const DEPENDENCY_MOUNT = "node_modules";

/** Thrown when an archive, copy or export is not plain regular files. */
export class WebGateArchiveError extends Error {
    constructor(message) {
        super(message);
        this.name = "WebGateArchiveError";
    }
}

/**
 * Every regular file under `root` (relative, sorted). Any symlink, FIFO,
 * socket or device anywhere is refused, except the exact relative paths in
 * `mounts` (skipped, not followed).
 */
export function listArchiveFiles(root, { mounts = [] } = {}) {
    const files = [];
    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            const rel = relative(root, path);
            if (mounts.includes(rel)) continue;
            if (entry.isDirectory()) walk(path);
            else if (entry.isFile()) files.push(rel);
            else
                throw new WebGateArchiveError(
                    `Web gate archive: ${rel} is not a regular file or folder (symlinks and special files are refused)`,
                );
        }
    };
    walk(root);
    return files.sort();
}

/**
 * SHA-256 over every file's relative path and content hash, in path order
 * (regular files only, see `listArchiveFiles`). The root itself must be a
 * real folder, not a symlink.
 */
export function fingerprintDirectory(root, options) {
    const stat = lstatSync(root);
    if (stat.isSymbolicLink() || !stat.isDirectory())
        throw new WebGateArchiveError(
            "Web gate archive: a fingerprinted root must be a real folder",
        );
    const files = listArchiveFiles(root, options);
    const hash = createHash("sha256");
    for (const path of files) {
        hash.update(path);
        hash.update("\0");
        hash.update(
            createHash("sha256")
                .update(readFileSync(join(root, path)))
                .digest("hex"),
        );
        hash.update("\n");
    }
    return { fingerprint: hash.digest("hex"), fileCount: files.length };
}

/** `.env`-style files in `root` (regular files only). */
export function findEnvFiles(root, options) {
    return listArchiveFiles(root, options).filter((path) =>
        /(^|\/)\.env($|\.)/.test(path),
    );
}

/**
 * The complete environment of an export: `PATH` (to find node), scratch
 * HOME/TMPDIR/caches, and synthetic public values; nothing else.
 */
export function exportEnvironment({ variant, scratch, sourceShortSha }) {
    if (!WEB_GATE_EXPORT_VARIANTS.includes(variant))
        throw new WebGateArchiveError(
            `Web gate archive: unknown export variant ${variant}`,
        );
    const env = {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: join(scratch, "home"),
        TMPDIR: join(scratch, "tmp"),
        XDG_CACHE_HOME: join(scratch, "cache"),
        npm_config_cache: join(scratch, "cache", "npm"),
        CI: "1",
        EXPO_NO_TELEMETRY: "1",
        EXPO_OFFLINE: "1",
        CONDUIT_BUILD_GIT_HASH: sourceShortSha,
        EXPO_PUBLIC_HOSTED_BASE_URL: WEB_GATE_HOSTED_BASE_URL,
        EXPO_PUBLIC_HOSTED_PROVIDER: "google",
        EXPO_PUBLIC_VISUAL_LAB: "1",
    };
    if (variant === "synthetic-auth")
        env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY =
            buildSyntheticClerkPublishableKey();
    return env;
}

function git(projectRoot, args, options = {}) {
    const result = spawnSync("git", ["-C", projectRoot, ...args], {
        maxBuffer: 1024 * 1024 * 1024,
        ...options,
    });
    if (result.status !== 0)
        throw new WebGateArchiveError(
            `Web gate archive: git ${args[0]} failed`,
        );
    return result.stdout;
}

/** The commit's id, tree and short id (`sourceSha` resolved once). */
export function resolveCommit(projectRoot, sourceSha) {
    const commit = git(
        projectRoot,
        ["rev-parse", "--verify", `${sourceSha}^{commit}`],
        { encoding: "utf8" },
    ).trim();
    return {
        commit,
        tree: git(projectRoot, ["rev-parse", `${commit}^{tree}`], {
            encoding: "utf8",
        }).trim(),
        shortSha: git(projectRoot, ["rev-parse", "--short", commit], {
            encoding: "utf8",
        }).trim(),
    };
}

/**
 * Refuses a commit whose tree (under `pathspec`, if given) holds anything
 * but regular files: symlinks (mode 120000), submodules (160000) or a path
 * that is absolute or has `..`/empty components.
 */
export function assertRegularFileTree(projectRoot, commit, pathspec) {
    const listing = git(
        projectRoot,
        [
            "ls-tree",
            "-r",
            "-z",
            "--full-tree",
            commit,
            ...(pathspec ? ["--", pathspec] : []),
        ],
        { encoding: "utf8" },
    );
    for (const entry of listing.split("\0").filter(Boolean)) {
        const [meta, path] = entry.split("\t");
        const mode = meta.split(" ")[0];
        if (!["100644", "100755"].includes(mode))
            throw new WebGateArchiveError(
                `Web gate archive: ${commit} tracks a non-regular entry (mode ${mode}); refusing`,
            );
        if (
            path.startsWith("/") ||
            path.split("/").some((part) => ["", ".", ".."].includes(part))
        )
            throw new WebGateArchiveError(
                `Web gate archive: ${commit} tracks an unsafe path; refusing`,
            );
    }
}

function extractCommit(projectRoot, commit, destination, pathspec) {
    assertRegularFileTree(projectRoot, commit, pathspec);
    // A fresh, exclusive destination: never merge into existing files.
    mkdirSync(dirname(destination), { recursive: true });
    try {
        mkdirSync(destination);
    } catch {
        throw new WebGateArchiveError(
            "Web gate archive: the extraction folder already exists",
        );
    }
    const archive = git(projectRoot, [
        "archive",
        "--format=tar",
        commit,
        ...(pathspec ? ["--", pathspec] : []),
    ]);
    const untar = spawnSync("tar", ["-x", "-C", destination], {
        input: archive,
    });
    if (untar.status !== 0)
        throw new WebGateArchiveError("Web gate archive: tar failed");
}

/**
 * The app source of `sourceSha` in `source` (see the file comment).
 * Returns `{ commit, tree, shortSha, removedEnvExamples, content }`.
 */
export function archiveCommitSource({ projectRoot, sourceSha, source }) {
    const { commit, tree, shortSha } = resolveCommit(projectRoot, sourceSha);
    extractCommit(projectRoot, commit, source);
    const removedEnvExamples = findEnvFiles(source).filter((path) =>
        /\.example$/.test(path),
    );
    for (const path of removedEnvExamples) rmSync(join(source, path));
    const envFiles = findEnvFiles(source);
    if (envFiles.length)
        throw new WebGateArchiveError(
            "Web gate archive: the commit tracks environment files; refusing to export",
        );
    return {
        commit,
        tree,
        shortSha,
        removedEnvExamples,
        content: fingerprintDirectory(source),
    };
}

/** Files a tooling tree may hold at its top level (no subfolders). */
const TOOLING_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:mjs|json|md)$/;
/** The one folder a tooling tree may hold: ignored local goldens (never imported). */
const TOOLING_IGNORED_FOLDER = "baselines";

/** Git's blob id of `content` (sha1 of `blob <size>\0<content>`). */
function gitBlobId(content) {
    return createHash("sha1")
        .update(`blob ${content.length}\0`)
        .update(content)
        .digest("hex");
}

/**
 * Checks the checkout's `visual/` in place, the tree the verifiers will
 * run from (never a copy): a real folder holding only top-level tooling
 * files (`TOOLING_FILE`) and the ignored `baselines/` folder, nothing
 * nested (a `node_modules` shadow or any other folder), no link or special
 * file. With `toolingSha`, its files must be exactly `visual/` of that
 * commit (same paths, same git blob ids; the commit's tree is checked for
 * links and unsafe paths first); otherwise it is an explicit DRAFT named by
 * its fingerprint. Returns `{ kind: "commit", commit, tree, fingerprint,
 * fileCount }` or `{ kind: "draft", commit: null, fingerprint, fileCount }`.
 */
export function verifyToolingTree({ projectRoot, toolingSha, draft }) {
    if (Boolean(toolingSha) === Boolean(draft))
        throw new WebGateArchiveError(
            "Web gate archive: name the tooling: a commit or an explicit draft",
        );
    const visual = join(projectRoot, "visual");
    const top = lstatSync(visual);
    if (top.isSymbolicLink() || !top.isDirectory())
        throw new WebGateArchiveError(
            "Web gate archive: visual/ must be a real folder",
        );
    for (const entry of readdirSync(visual, { withFileTypes: true })) {
        const ok = entry.isFile()
            ? TOOLING_FILE.test(entry.name)
            : entry.isDirectory() && entry.name === TOOLING_IGNORED_FOLDER;
        if (!ok)
            throw new WebGateArchiveError(
                "Web gate archive: visual/ holds an unexpected entry (only top-level tooling files and baselines/)",
            );
    }
    const files = listArchiveFiles(visual, {
        mounts: [TOOLING_IGNORED_FOLDER],
    });
    const { fingerprint, fileCount } = fingerprintDirectory(visual, {
        mounts: [TOOLING_IGNORED_FOLDER],
    });
    if (draft) return { kind: "draft", commit: null, fingerprint, fileCount };
    const { commit, tree } = resolveCommit(projectRoot, toolingSha);
    assertRegularFileTree(projectRoot, commit, "visual");
    const expected = new Map();
    for (const entry of git(
        projectRoot,
        ["ls-tree", "-r", "-z", "--full-tree", commit, "--", "visual"],
        { encoding: "utf8" },
    )
        .split("\0")
        .filter(Boolean)) {
        const [meta, path] = entry.split("\t");
        expected.set(path.slice("visual/".length), meta.split(" ")[2]);
    }
    const same =
        expected.size === files.length &&
        files.every(
            (rel) =>
                expected.get(rel) ===
                gitBlobId(readFileSync(join(visual, rel))),
        );
    if (!same)
        throw new WebGateArchiveError(
            "Web gate archive: visual/ is not exactly the tooling commit",
        );
    return { kind: "commit", commit, tree, fingerprint, fileCount };
}

/**
 * Refuses any dependency folder on the module resolution path of the
 * checkout except its own real `node_modules`: that one must be a real
 * folder (not a link), and no ancestor folder of the checkout may hold a
 * `node_modules` entry (it would be searched next).
 */
export function assertSanctionedDependencies(projectRoot) {
    const sanctioned = lstatSync(join(projectRoot, DEPENDENCY_MOUNT), {
        throwIfNoEntry: false,
    });
    if (!sanctioned?.isDirectory() || sanctioned.isSymbolicLink())
        throw new WebGateArchiveError(
            "Web gate archive: the checkout's node_modules must be a real folder",
        );
    for (let folder = dirname(projectRoot); ; folder = dirname(folder)) {
        if (
            lstatSync(join(folder, DEPENDENCY_MOUNT), { throwIfNoEntry: false })
        )
            throw new WebGateArchiveError(
                "Web gate archive: a node_modules above the checkout would shadow its dependencies",
            );
        if (dirname(folder) === folder) break;
    }
}

/** Mounts the checkout's dependencies at `<root>/node_modules` (not read-only by itself). */
export function mountDependencies(projectRoot, root) {
    const target = join(projectRoot, DEPENDENCY_MOUNT);
    if (!lstatSync(target).isDirectory())
        throw new WebGateArchiveError(
            "Web gate archive: the checkout's node_modules must be a real folder",
        );
    symlinkSync(target, join(root, DEPENDENCY_MOUNT));
}

/**
 * Whether `root` still has the fingerprint `expected`
 * (`fingerprintDirectory` with `options`): `root` must be given canonical
 * and still be that real folder (a root, or any ancestor, replaced by a
 * link to identical bytes is a change); a changed, added or removed file,
 * or a symlink or special file anywhere except the exact `mounts`, is a
 * change.
 */
export function hasFingerprint(root, expected, options) {
    try {
        if (realpathSync(root) !== root) return false;
        return fingerprintDirectory(root, options).fingerprint === expected;
    } catch (error) {
        if (error instanceof WebGateArchiveError || error?.code === "ENOENT")
            return false;
        throw error;
    }
}

/**
 * Runs `expo export --platform web` for `variant` from `source` into
 * `dist` under exactly `exportEnvironment`, each step in its own process
 * group with its output discarded (`runChildCoded`: build logs can carry
 * target-controlled text); a step fails the build unless its result is
 * `clean` (exit 0 with no survivor, a provably empty group and closed
 * pipes). Resolves to
 * `{ variant, dist, environment, fingerprint, fileCount, seconds }`.
 */
export async function buildWebExport({
    source,
    scratch,
    sourceShortSha,
    variant,
    dist,
}) {
    if (existsSync(dist))
        throw new WebGateArchiveError(
            `Web gate archive: ${variant} export folder already exists`,
        );
    const environment = exportEnvironment({
        variant,
        scratch,
        sourceShortSha,
    });
    const run = async (command, args, label) => {
        const result = await runChildCoded({
            command,
            args,
            cwd: source,
            env: environment,
        });
        // `clean` is authoritative: exit 0 AND a clean lifecycle (no
        // survivor, provably empty group, pipes closed, spawned at all).
        if (!result.clean)
            throw new WebGateArchiveError(
                `Web gate archive: ${label} ${
                    result.spawnFailed
                        ? "did not start"
                        : result.survivors
                          ? "left a process running"
                          : result.groupUnprovable
                            ? "left a process group that cannot be proven empty"
                            : result.pipesHeld
                              ? "left its output pipes held open"
                              : `exited ${result.status ?? result.signal}`
                }`,
            );
    };
    const started = Date.now();
    await run(
        process.execPath,
        ["scripts/write-git-hash.js"],
        "write-git-hash",
    );
    await run(
        join(source, DEPENDENCY_MOUNT, ".bin", "expo"),
        ["export", "--platform", "web", "--output-dir", dist, "--clear"],
        `expo export (${variant})`,
    );
    return {
        variant,
        dist,
        environment,
        seconds: Math.round((Date.now() - started) / 1000),
        ...fingerprintDirectory(dist),
    };
}

/** The handoff folder of each export variant (`<handoff>/<folder>`). */
export const HANDOFF_FOLDERS = Object.freeze({
    plain: "dist-plain",
    "synthetic-auth": "dist-synthetic-auth",
});

/** A handoff path component: printable ASCII except `\` (and never `.`/`..`). */
const HANDOFF_COMPONENT = /^[\x21-\x5b\x5d-\x7e]+$/;

/**
 * Checks an export handoff folder (the build phase's output, supplied by
 * the host to the verify phase) and fingerprints each variant. The folder
 * must hold exactly the two `HANDOFF_FOLDERS`, each a real folder with a
 * regular `index.html`; every entry anywhere must be a real folder or a
 * regular file with one link (no symlink, hardlink, FIFO, socket or
 * device) and every path component printable ASCII without `\`, `.` or
 * `..` (so the sorted path order is the same in any language). Returns
 * `[{ variant, dist, fingerprint, fileCount }]` (`fingerprintDirectory`).
 */
export function verifyHandoff(handoff) {
    const expected = Object.values(HANDOFF_FOLDERS).sort();
    const entries = readdirSync(handoff).sort();
    if (
        entries.length !== expected.length ||
        entries.some((name, index) => name !== expected[index])
    )
        throw new WebGateArchiveError(
            "Web gate archive: the handoff must hold exactly the two export folders",
        );
    const walk = (dir) => {
        for (const name of readdirSync(dir)) {
            if (!HANDOFF_COMPONENT.test(name) || name === "." || name === "..")
                throw new WebGateArchiveError(
                    "Web gate archive: the handoff holds an unexpected path",
                );
            const path = join(dir, name);
            const stat = lstatSync(path);
            if (stat.isDirectory()) walk(path);
            else if (!stat.isFile() || stat.nlink !== 1)
                throw new WebGateArchiveError(
                    "Web gate archive: the handoff holds a link or a special file",
                );
        }
    };
    return Object.entries(HANDOFF_FOLDERS).map(([variant, folder]) => {
        const dist = join(handoff, folder);
        const top = lstatSync(dist);
        const index = lstatSync(join(dist, "index.html"), {
            throwIfNoEntry: false,
        });
        if (top.isSymbolicLink() || !top.isDirectory() || !index?.isFile())
            throw new WebGateArchiveError(
                "Web gate archive: each handoff export must be a real folder with a regular index.html",
            );
        walk(dist);
        return { variant, dist, ...fingerprintDirectory(dist) };
    });
}

/** Whether `path` is `root` or inside it (both already resolved). */
export function isInside(root, path) {
    const rel = relative(root, path);
    return (
        rel === "" ||
        (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep))
    );
}
