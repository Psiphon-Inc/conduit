// `node --test visual/web-gate-archive.test.mjs`: the pinned, .env-free
// gate inputs: tree checks (no symlinks, submodules or unsafe paths),
// regular-file walks and fingerprints, the draft tooling copy, the export
// environment allowlist, the synthetic auth SDK key, the end-of-run
// rechecks (pinned trees, the dependency mount) and the gate's refusal of
// reused or unpinned inputs and of scratch/evidence folders in the
// checkout, with nothing written. Uses scratch git repositories and
// synthetic files only; no export is built and no network is used.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    chmodSync,
    existsSync,
    linkSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
    SYNTHETIC_CLERK_FRONTEND_API,
    buildSyntheticClerkPublishableKey,
} from "./synthetic-clerk-publishable-key.mjs";
import {
    WEB_GATE_HOSTED_BASE_URL,
    archiveCommitSource,
    assertSanctionedDependencies,
    buildWebExport,
    exportEnvironment,
    fingerprintDirectory,
    hasFingerprint,
    isInside,
    listArchiveFiles,
    mountDependencies,
    verifyHandoff,
    verifyToolingTree,
} from "./web-gate-archive.mjs";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "web-gate-archive-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function repoWith(files, links = {}) {
    const repo = mkdtempSync(join(scratch, "repo-"));
    const git = (...args) => {
        const run = spawnSync("git", ["-C", repo, ...args], {
            encoding: "utf8",
            env: {
                PATH: process.env.PATH,
                GIT_AUTHOR_NAME: "Synthetic",
                GIT_AUTHOR_EMAIL: "synthetic@example.invalid",
                GIT_COMMITTER_NAME: "Synthetic",
                GIT_COMMITTER_EMAIL: "synthetic@example.invalid",
                GIT_CONFIG_NOSYSTEM: "1",
                HOME: scratch,
            },
        });
        assert.equal(run.status, 0, run.stderr);
        return run.stdout.trim();
    };
    git("init", "-q");
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(join(repo, path, ".."), { recursive: true });
        writeFileSync(join(repo, path), content);
    }
    for (const [path, target] of Object.entries(links)) {
        mkdirSync(join(repo, path, ".."), { recursive: true });
        symlinkSync(target, join(repo, path));
    }
    git("add", "-A");
    git("commit", "-q", "-m", "synthetic");
    return { repo, head: git("rev-parse", "HEAD") };
}

test("archives the commit without .env examples and fingerprints it", () => {
    const { repo, head } = repoWith({
        "src/app.txt": "app",
        ".env.local.example": "EXPO_PUBLIC_X=",
        "docs/.env.e2e.example": "Y=",
    });
    // An untracked .env in the checkout never reaches the archive.
    writeFileSync(join(repo, ".env"), "SYNTHETIC_ONLY=1");
    const result = archiveCommitSource({
        projectRoot: repo,
        sourceSha: "HEAD",
        source: join(scratch, "a"),
    });
    assert.equal(result.commit, head);
    assert.deepEqual(result.removedEnvExamples.sort(), [
        ".env.local.example",
        "docs/.env.e2e.example",
    ]);
    assert.equal(result.content.fileCount, 1);
    const again = archiveCommitSource({
        projectRoot: repo,
        sourceSha: head,
        source: join(scratch, "b"),
    });
    assert.equal(again.content.fingerprint, result.content.fingerprint);
});

test("refuses a commit that tracks a real environment file", () => {
    const { repo } = repoWith({ "src/app.txt": "app", ".env": "X=1" });
    assert.throws(
        () =>
            archiveCommitSource({
                projectRoot: repo,
                sourceSha: "HEAD",
                source: join(scratch, "c"),
            }),
        /tracks environment files/,
    );
});

test("refuses tracked symlinks before extracting (a .env link to an outside synthetic file too)", () => {
    const outside = join(scratch, "outside-synthetic.txt");
    writeFileSync(outside, "SYNTHETIC_OUTSIDE=1");
    for (const links of [{ ".env": outside }, { "src/link.txt": "app.txt" }]) {
        const { repo } = repoWith({ "src/app.txt": "app" }, links);
        const source = join(
            scratch,
            `links-${Object.keys(links)[0].replace(/\W/g, "")}`,
        );
        assert.throws(
            () =>
                archiveCommitSource({
                    projectRoot: repo,
                    sourceSha: "HEAD",
                    source,
                }),
            /non-regular entry \(mode 120000\)/,
        );
    }
});

test("regular-file walks refuse symlinks and special files, except the exact dependency mount", () => {
    const root = mkdtempSync(join(scratch, "walk-"));
    writeFileSync(join(root, "a.txt"), "a");
    mkdirSync(join(root, "deep"));
    symlinkSync(
        join(scratch, "outside-synthetic.txt"),
        join(root, "deep", "hidden-link"),
    );
    assert.throws(() => listArchiveFiles(root), /not a regular file/);
    assert.throws(() => fingerprintDirectory(root), /not a regular file/);
    rmSync(join(root, "deep", "hidden-link"));
    const fifo = spawnSync("mkfifo", [join(root, "pipe")]);
    if (fifo.status === 0) {
        assert.throws(() => listArchiveFiles(root), /not a regular file/);
        rmSync(join(root, "pipe"));
    }
    symlinkSync(scratch, join(root, "node_modules"));
    assert.throws(() => listArchiveFiles(root), /not a regular file/);
    assert.deepEqual(listArchiveFiles(root, { mounts: ["node_modules"] }), [
        "a.txt",
    ]);
    // Only the exact path: a nested folder of that name is not a mount.
    rmSync(join(root, "node_modules"));
    mkdirSync(join(root, "x"));
    symlinkSync(scratch, join(root, "x", "node_modules"));
    assert.throws(
        () => listArchiveFiles(root, { mounts: ["node_modules"] }),
        /not a regular file/,
    );
});

test("extraction never merges into an existing folder", () => {
    const { repo } = repoWith({ "src/app.txt": "app" });
    const source = join(scratch, "prepopulated-source");
    mkdirSync(join(source, "src"), { recursive: true });
    writeFileSync(join(source, "src", "injected.ts"), "synthetic injection");
    assert.throws(
        () =>
            archiveCommitSource({
                projectRoot: repo,
                sourceSha: "HEAD",
                source,
            }),
        /extraction folder already exists/,
    );
});

describe("tooling verified in place (never copied)", () => {
    const toolingRepo = () =>
        repoWith({
            "visual/verify-x.mjs": "export {};",
            "visual/lib.mjs": "export const x = 1;",
            "visual/README.md": "synthetic",
            "src/app.txt": "app",
        });

    test("commit mode: exactly the commit's visual/ passes; the baselines folder is ignored", () => {
        const { repo, head } = toolingRepo();
        mkdirSync(join(repo, "visual", "baselines", "native"), {
            recursive: true,
        });
        writeFileSync(
            join(repo, "visual", "baselines", "native", "x.png"),
            "png",
        );
        const pinned = verifyToolingTree({
            projectRoot: repo,
            toolingSha: head,
        });
        assert.equal(pinned.kind, "commit");
        assert.equal(pinned.commit, head);
        assert.equal(pinned.fileCount, 3);
        const draft = verifyToolingTree({ projectRoot: repo, draft: true });
        assert.deepEqual([draft.kind, draft.commit], ["draft", null]);
        assert.equal(draft.fingerprint, pinned.fingerprint);
        assert.throws(
            () => verifyToolingTree({ projectRoot: repo }),
            /name the tooling/,
        );
        assert.throws(
            () =>
                verifyToolingTree({
                    projectRoot: repo,
                    toolingSha: head,
                    draft: true,
                }),
            /name the tooling/,
        );
    });

    test("review r7 repro: a prepopulated visual/node_modules/playwright shadow is refused in commit and draft mode (never resolved or run)", () => {
        const { repo, head } = toolingRepo();
        const shadow = join(repo, "visual", "node_modules", "playwright");
        mkdirSync(shadow, { recursive: true });
        writeFileSync(
            join(shadow, "package.json"),
            '{"main":"synthetic-only.mjs"}',
        );
        writeFileSync(
            join(shadow, "synthetic-only.mjs"),
            "export const syntheticMarker = true;\n",
        );
        for (const options of [{ toolingSha: head }, { draft: true }])
            assert.throws(
                () => verifyToolingTree({ projectRoot: repo, ...options }),
                /unexpected entry/,
            );
    });

    test("commit mode refuses a changed or extra file; any link, nested folder or odd file is refused in both modes", () => {
        const { repo, head } = toolingRepo();
        writeFileSync(join(repo, "visual", "lib.mjs"), "export const x = 2;");
        assert.throws(
            () => verifyToolingTree({ projectRoot: repo, toolingSha: head }),
            /not exactly the tooling commit/,
        );
        writeFileSync(join(repo, "visual", "lib.mjs"), "export const x = 1;");
        writeFileSync(join(repo, "visual", "extra.mjs"), "export {};");
        assert.throws(
            () => verifyToolingTree({ projectRoot: repo, toolingSha: head }),
            /not exactly the tooling commit/,
        );
        rmSync(join(repo, "visual", "extra.mjs"));
        for (const [make, undo] of [
            [
                () =>
                    symlinkSync(
                        join(scratch, "outside-synthetic.txt"),
                        join(repo, "visual", "link.mjs"),
                    ),
                () => rmSync(join(repo, "visual", "link.mjs")),
            ],
            [
                () => mkdirSync(join(repo, "visual", "nested")),
                () =>
                    rmSync(join(repo, "visual", "nested"), { recursive: true }),
            ],
            [
                () => writeFileSync(join(repo, "visual", ".npmrc"), "x"),
                () => rmSync(join(repo, "visual", ".npmrc")),
            ],
        ]) {
            make();
            for (const options of [{ toolingSha: head }, { draft: true }])
                assert.throws(
                    () => verifyToolingTree({ projectRoot: repo, ...options }),
                    /unexpected entry/,
                );
            undo();
        }
        assert.equal(
            verifyToolingTree({ projectRoot: repo, toolingSha: head }).kind,
            "commit",
        );
    });

    test("dependencies: only the checkout's real node_modules; a link or an ancestor node_modules is refused", () => {
        const parent = mkdtempSync(join(scratch, "deps-"));
        const project = join(parent, "project");
        mkdirSync(join(project, "node_modules"), { recursive: true });
        assertSanctionedDependencies(project);
        mkdirSync(join(parent, "node_modules"));
        assert.throws(
            () => assertSanctionedDependencies(project),
            /above the checkout/,
        );
        rmSync(join(parent, "node_modules"), { recursive: true });
        rmSync(join(project, "node_modules"), { recursive: true });
        symlinkSync(scratch, join(project, "node_modules"));
        assert.throws(
            () => assertSanctionedDependencies(project),
            /must be a real folder/,
        );
    });
});

test("export environments are an allowlist of synthetic values", () => {
    const plain = exportEnvironment({
        variant: "plain",
        scratch: "/scratch",
        sourceShortSha: "abc1234",
    });
    const auth = exportEnvironment({
        variant: "synthetic-auth",
        scratch: "/scratch",
        sourceShortSha: "abc1234",
    });
    assert.equal(plain.HOME, "/scratch/home");
    assert.equal(plain.TMPDIR, "/scratch/tmp");
    assert.equal(plain.CONDUIT_BUILD_GIT_HASH, "abc1234");
    assert.equal(plain.EXPO_PUBLIC_HOSTED_BASE_URL, WEB_GATE_HOSTED_BASE_URL);
    assert.equal(plain.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY, undefined);
    assert.equal(
        auth.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
        buildSyntheticClerkPublishableKey(),
    );
    const allowed = new Set([
        "PATH",
        "HOME",
        "TMPDIR",
        "XDG_CACHE_HOME",
        "npm_config_cache",
        "CI",
        "EXPO_NO_TELEMETRY",
        "EXPO_OFFLINE",
        "CONDUIT_BUILD_GIT_HASH",
        "EXPO_PUBLIC_HOSTED_BASE_URL",
        "EXPO_PUBLIC_HOSTED_PROVIDER",
        "EXPO_PUBLIC_VISUAL_LAB",
        "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
    ]);
    for (const name of Object.keys(auth))
        assert.ok(allowed.has(name), `${name} is not on the allowlist`);
    assert.throws(() =>
        exportEnvironment({
            variant: "real",
            scratch: "/s",
            sourceShortSha: "a",
        }),
    );
});

test("the synthetic auth SDK key parses exactly to the reserved host", () => {
    const key = buildSyntheticClerkPublishableKey();
    assert.match(key, /^pk_test_[A-Za-z0-9+/=]+$/);
    const decoded = Buffer.from(key.slice("pk_test_".length), "base64");
    assert.equal(decoded.toString("utf8"), `${SYNTHETIC_CLERK_FRONTEND_API}$`);
    assert.equal(decoded.includes(0), false, "no NUL byte");
    assert.throws(() => buildSyntheticClerkPublishableKey("clerk.example.com"));
});

test("isInside", () => {
    assert.equal(isInside("/a/b", "/a/b"), true);
    assert.equal(isInside("/a/b", "/a/b/c"), true);
    assert.equal(isInside("/a/b", "/a/bc"), false);
    assert.equal(isInside("/a/b", "/a"), false);
});

test("pinned-tree rechecks: content changes, injected files or links and a moved dependency mount are detected", () => {
    const root = mkdtempSync(join(scratch, "pinned-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "hooks.web.tsx"), "synthetic source");
    const { fingerprint } = fingerprintDirectory(root);
    assert.equal(hasFingerprint(root, fingerprint), true);
    writeFileSync(
        join(root, "src", "hooks.web.tsx"),
        "synthetic source changed",
    );
    assert.equal(hasFingerprint(root, fingerprint), false, "content change");
    writeFileSync(join(root, "src", "hooks.web.tsx"), "synthetic source");
    writeFileSync(join(root, "src", "injected.ts"), "synthetic injection");
    assert.equal(hasFingerprint(root, fingerprint), false, "added file");
    rmSync(join(root, "src", "injected.ts"));
    symlinkSync(join(scratch, "outside-synthetic.txt"), join(root, "src", "x"));
    assert.equal(hasFingerprint(root, fingerprint), false, "added link");
    rmSync(join(root, "src", "x"));
    assert.equal(hasFingerprint(root, fingerprint), true);
    assert.equal(hasFingerprint(join(root, "gone"), fingerprint), false);
    // The dependency mount: only where sanctioned.
    const project = mkdtempSync(join(scratch, "project-"));
    mkdirSync(join(project, "node_modules"));
    mountDependencies(project, root);
    assert.equal(
        hasFingerprint(root, fingerprint),
        false,
        "an unsanctioned mount",
    );
    assert.equal(
        hasFingerprint(root, fingerprint, { mounts: ["node_modules"] }),
        true,
    );
    rmSync(join(root, "node_modules"));
    // Review r7 repro: the root replaced by a link to identical bytes, and
    // an ancestor replaced likewise, are changes.
    const moved = `${root}-moved`;
    renameSync(root, moved);
    symlinkSync(moved, root);
    assert.equal(hasFingerprint(root, fingerprint), false, "root link");
    rmSync(root);
    const outer = mkdtempSync(join(scratch, "outer-"));
    const inner = join(outer, "pinned");
    renameSync(moved, inner);
    assert.equal(hasFingerprint(inner, fingerprint), true);
    renameSync(outer, `${outer}-moved`);
    symlinkSync(`${outer}-moved`, outer);
    assert.equal(hasFingerprint(inner, fingerprint), false, "ancestor link");
});

describe("the export handoff (build output, read-only input of the verify phase)", () => {
    const makeHandoff = (extra) => {
        const handoff = mkdtempSync(join(scratch, "handoff-"));
        for (const folder of ["dist-plain", "dist-synthetic-auth"]) {
            mkdirSync(join(handoff, folder, "_expo", "static", "js", "web"), {
                recursive: true,
            });
            writeFileSync(
                join(handoff, folder, "index.html"),
                `<!doctype html>${folder}`,
            );
            writeFileSync(
                join(
                    handoff,
                    folder,
                    "_expo",
                    "static",
                    "js",
                    "web",
                    "entry-0a1b.js",
                ),
                "1;",
            );
            mkdirSync(
                join(
                    handoff,
                    folder,
                    "assets",
                    "node_modules",
                    "@scope",
                    "pkg",
                ),
                {
                    recursive: true,
                },
            );
            writeFileSync(
                join(
                    handoff,
                    folder,
                    "assets",
                    "node_modules",
                    "@scope",
                    "pkg",
                    "icon.(x)+v=1.png",
                ),
                "png",
            );
        }
        extra?.(handoff);
        return handoff;
    };

    test("exactly the two export folders of regular files pass; fingerprints match fingerprintDirectory", () => {
        const handoff = makeHandoff();
        const exports = verifyHandoff(handoff);
        assert.deepEqual(
            exports.map(({ variant, fileCount }) => [variant, fileCount]),
            [
                ["plain", 3],
                ["synthetic-auth", 3],
            ],
        );
        assert.equal(
            exports[0].fingerprint,
            fingerprintDirectory(join(handoff, "dist-plain")).fingerprint,
        );
    });

    test("an independent Python reading of the same rule gives the same fingerprints (host compatibility)", (t) => {
        const handoff = makeHandoff();
        const python = String.raw`
import hashlib, os, sys
root = sys.argv[1]
files = []
for folder, _dirs, names in os.walk(root):
    for name in names:
        files.append(os.path.relpath(os.path.join(folder, name), root).replace(os.sep, "/"))
files.sort()
digest = hashlib.sha256()
for path in files:
    with open(os.path.join(root, path), "rb") as handle:
        content = hashlib.sha256(handle.read()).hexdigest()
    digest.update(path.encode("ascii") + b"\0" + content.encode("ascii") + b"\n")
print(digest.hexdigest(), len(files))
`;
        for (const { dist, fingerprint, fileCount } of verifyHandoff(handoff)) {
            const run = spawnSync("python3", ["-c", python, dist], {
                encoding: "utf8",
            });
            if (run.error || run.status !== 0) {
                t.skip("python3 is not available");
                return;
            }
            assert.equal(run.stdout.trim(), `${fingerprint} ${fileCount}`);
        }
    });

    test("anything else is refused: extra or missing entries, links, hardlinks, FIFOs, odd names, no index.html", () => {
        const cases = [
            [
                (h) => writeFileSync(join(h, "stray.txt"), "x"),
                /exactly the two/,
            ],
            [
                (h) => rmSync(join(h, "dist-plain"), { recursive: true }),
                /exactly the two/,
            ],
            [
                (h) =>
                    symlinkSync(
                        join(scratch, "outside-synthetic.txt"),
                        join(h, "dist-plain", "link.js"),
                    ),
                /link or a special file/,
            ],
            [
                (h) =>
                    linkSync(
                        join(h, "dist-plain", "index.html"),
                        join(h, "dist-plain", "hard.html"),
                    ),
                /link or a special file/,
            ],
            [
                (h) => spawnSync("mkfifo", [join(h, "dist-plain", "pipe")]),
                /link or a special file/,
            ],
            [
                (h) =>
                    writeFileSync(join(h, "dist-plain", "space name.js"), "x"),
                /unexpected path/,
            ],
            [
                (h) => writeFileSync(join(h, "dist-plain", "é.js"), "x"),
                /unexpected path/,
            ],
            [
                (h) =>
                    writeFileSync(join(h, "dist-plain", "back\\slash.js"), "x"),
                /unexpected path/,
            ],
            [
                (h) => rmSync(join(h, "dist-plain", "index.html")),
                /regular index.html/,
            ],
            [
                (h) => {
                    rmSync(join(h, "dist-synthetic-auth"), { recursive: true });
                    symlinkSync(
                        join(h, "dist-plain"),
                        join(h, "dist-synthetic-auth"),
                    );
                },
                /regular index.html/,
            ],
        ];
        for (const [mutate, pattern] of cases)
            assert.throws(
                () => verifyHandoff(makeHandoff(mutate)),
                pattern,
                String(mutate),
            );
    });
});

describe("the gate entrypoint: phases, fixed-code refusals, nothing written", () => {
    const SHA = "0123456789abcdef0123456789abcdef01234567";
    const CANARY = "qzxwvutrnmlkjhgf";
    const gate = (args, env = {}) =>
        spawnSync(process.execPath, ["visual/web-gate.mjs", ...args], {
            cwd: projectRoot,
            encoding: "utf8",
            env: {
                PATH: process.env.PATH,
                HOME: scratch,
                TMPDIR: scratch,
                ...env,
            },
        });
    const fresh = join(scratch, "fresh-scratch");
    const build = [
        `--scratch=${fresh}`,
        "--phase=build",
        `--source-sha=${SHA}`,
        "--tooling-draft",
    ];
    const verifyArgs = (handoff = "/usr/share") => [
        `--scratch=${fresh}`,
        "--phase=verify",
        `--source-sha=${SHA}`,
        "--tooling-draft",
        `--handoff=${handoff}`,
    ];
    const refused = (args, code, env) => {
        const run = gate(args, env);
        assert.equal(run.status, 1, args.join(" "));
        assert.match(run.stderr, new RegExp(code), args.join(" "));
        return run;
    };

    test("review r8 repro: unknown or malformed arguments print fixed codes only; no caller key, value or path is echoed", () => {
        for (const [args, code] of [
            [[`--${CANARY}`], "phase-required"],
            [[`--${CANARY}=${CANARY}`], "phase-required"],
            [["--phase=build", `--${CANARY}=${CANARY}`], "option-not-accepted"],
            [[...build, `--${CANARY}`], "option-not-accepted"],
            [[CANARY], "argument-malformed"],
            [[`--phase=${CANARY}`], "value-malformed"],
            [
                [...build.slice(1), `--scratch=relative-${CANARY}`],
                "value-malformed",
            ],
            [[...build, `--only=${CANARY};x`], "option-not-accepted"],
            [[...verifyArgs(), `--only=${CANARY};x`], "value-malformed"],
        ]) {
            const run = refused(args, code);
            assert.equal(
                `${run.stdout}${run.stderr}`.includes(CANARY),
                false,
                args.join(" "),
            );
        }
        assert.equal(existsSync(fresh), false);
    });

    test("no phase is refused before anything is written; each phase refuses the other's options and replay flags", () => {
        refused(
            [`--scratch=${fresh}`, `--source-sha=${SHA}`, "--tooling-draft"],
            "phase-required",
        );
        for (const flag of [
            "--handoff=/usr/share",
            "--port=8191",
            "--auth-port=8192",
            "--no-verifiers",
            "--accept-unverified=verify-hosted-auth.web.mjs",
            "--only=home",
            "--sections=history",
            "--only-verifiers=verify-home.mjs",
            "--verifier-concurrency=2",
        ])
            refused([...build, flag], "option-not-accepted");
        for (const flag of [
            "--from-report",
            "--auth-url=http://127.0.0.1:1",
            "--verifiers",
            "--evidence=/tmp/x",
            "--dist=/x",
            "--manifest=/x/m.json",
            "--keep-dist",
        ]) {
            refused([...build, flag], "option-not-accepted");
            refused([...verifyArgs(), flag], "option-not-accepted");
        }
        refused([...build, "--tooling-draft"], "option-not-accepted"); // repeated
        refused(
            build.filter((a) => a !== "--tooling-draft"),
            "tooling-unnamed",
        );
        refused([...build, `--tooling-sha=${SHA}`], "tooling-unnamed");
        refused(
            build.filter((a) => !a.startsWith("--source-sha")),
            "source-sha-required",
        );
        refused(
            verifyArgs().filter((a) => !a.startsWith("--handoff")),
            "handoff-required",
        );
        assert.equal(existsSync(fresh), false, "nothing was created");
    });

    test("scratch: inside the checkout (existing, missing or by alias), a link or non-empty is refused, writing nothing", () => {
        const missingInside = join(
            projectRoot,
            "visual",
            "synthetic-gate-scratch",
        );
        const alias = join(scratch, "alias-to-checkout");
        symlinkSync(projectRoot, alias);
        const withScratch = (path) => [`--scratch=${path}`, ...build.slice(1)];
        for (const given of [
            join(projectRoot, "visual"),
            missingInside,
            join(alias, "synthetic-gate-scratch"),
        ])
            refused(
                withScratch(given),
                "--scratch must be outside the checkout",
            );
        assert.equal(existsSync(missingInside), false);
        assert.equal(
            existsSync(join(projectRoot, "synthetic-gate-scratch")),
            false,
        );
        const real = mkdtempSync(join(scratch, "real-"));
        symlinkSync(real, join(scratch, "scratch-link"));
        refused(
            withScratch(join(scratch, "scratch-link")),
            "--scratch must not be a symlink",
        );
        const busy = mkdtempSync(join(scratch, "busy-"));
        writeFileSync(join(busy, "x"), "x");
        refused(withScratch(busy), "--scratch must be empty");
    });

    test("verify: browsers folder and handoff must be existing, canonical, read-only, outside the scratch; the handoff exactly two exports", () => {
        refused(verifyArgs(), "PLAYWRIGHT_BROWSERS_PATH=.* is required");
        const writable = mkdtempSync(join(scratch, "browsers-"));
        symlinkSync(writable, join(scratch, "browsers-link"));
        for (const [path, pattern] of [
            [
                join(scratch, "no-such-browsers"),
                "existing, canonical real folder",
            ],
            [join(scratch, "browsers-link"), "existing, canonical real folder"],
            [writable, "is writable"],
        ])
            refused(verifyArgs(), pattern, { PLAYWRIGHT_BROWSERS_PATH: path });
        const ro = { PLAYWRIGHT_BROWSERS_PATH: "/usr/share" };
        refused(verifyArgs(writable), "--handoff is writable", ro);
        refused(
            verifyArgs(join(scratch, "browsers-link")),
            "--handoff must be an existing",
            ro,
        );
        // A read-only handoff (test-only permission bits) holding the scratch.
        const holder = mkdtempSync(join(scratch, "ro-handoff-"));
        chmodSync(holder, 0o555);
        try {
            refused(
                [
                    `--scratch=${join(holder, "s")}`,
                    ...verifyArgs(holder).slice(1),
                ],
                "--handoff must be outside the scratch folder",
                ro,
            );
        } finally {
            chmodSync(holder, 0o755);
        }
        // Read-only, outside, but not a handoff: refused by its content.
        refused(verifyArgs("/usr/share"), "exactly the two export folders", ro);
        assert.equal(existsSync(fresh), false, "nothing was created");
    });
});

describe("review r9 repro: the build caller rejects every unclean step (clean is authoritative), with synthetic build steps only", () => {
    // A synthetic "source": its scripts/write-git-hash.js and
    // node_modules/.bin/expo are tiny Node scripts written here; no product
    // code, Expo or export runs.
    const syntheticSource = (gitHashScript, expoScript = null) => {
        const source = mkdtempSync(join(scratch, "synthetic-build-"));
        mkdirSync(join(source, "scripts"));
        writeFileSync(
            join(source, "scripts", "write-git-hash.js"),
            gitHashScript,
        );
        mkdirSync(join(source, "node_modules", ".bin"), { recursive: true });
        const expo = join(source, "node_modules", ".bin", "expo");
        writeFileSync(
            expo,
            `#!${process.execPath}\n${
                expoScript ??
                'const fs = require("node:fs"); const out = process.argv[process.argv.indexOf("--output-dir") + 1]; fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(out + "/index.html", "synthetic");'
            }\n`,
        );
        chmodSync(expo, 0o755);
        return source;
    };
    const build = (source) =>
        buildWebExport({
            source,
            scratch: mkdtempSync(join(scratch, "build-scratch-")),
            sourceShortSha: "abc1234",
            variant: "plain",
            dist: join(source, "dist-out"),
        });
    const holderPids = [];
    after(() => {
        for (const file of holderPids)
            if (existsSync(file))
                try {
                    process.kill(Number(readFileSync(file, "utf8")), "SIGKILL");
                } catch {
                    // Already gone.
                }
    });

    test("a clean synthetic build resolves (the predicate accepts clean steps)", async () => {
        const built = await build(syntheticSource("0;"));
        assert.equal(built.fileCount, 1);
    });

    test("a step whose detached child holds the output pipes (exit 0, pipesHeld) fails the build", async () => {
        const source = mkdtempSync(join(scratch, "holder-pid-"));
        const pidFile = join(source, "holder.pid");
        holderPids.push(pidFile);
        const holder = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 5000);`;
        await assert.rejects(
            build(
                syntheticSource(
                    `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(holder)}], { detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref();`,
                ),
            ),
            /write-git-hash left its output pipes held open/,
        );
    });

    test("a step that leaves a same-group process fails the build, also in the expo step", async () => {
        const survivor =
            'require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { stdio: "ignore" }).unref();';
        await assert.rejects(
            build(syntheticSource(survivor)),
            /write-git-hash left a process running/,
        );
        await assert.rejects(
            build(syntheticSource("0;", survivor)),
            /expo export \(plain\) left a process running/,
        );
    });

    test("a step whose process group cannot be proven empty (a group probe error other than ESRCH) fails the build", async () => {
        const original = process.kill;
        process.kill = (pid, signal) => {
            if (pid < 0 && signal === 0)
                throw Object.assign(new Error("synthetic"), { code: "EPERM" });
            return original.call(process, pid, signal);
        };
        try {
            await assert.rejects(
                build(syntheticSource("0;")),
                /write-git-hash left a process group that cannot be proven empty/,
            );
        } finally {
            process.kill = original;
        }
    });

    test("a failing or missing step fails the build", async () => {
        await assert.rejects(
            build(syntheticSource("process.exit(4);")),
            /write-git-hash exited 4/,
        );
        const source = syntheticSource("0;");
        rmSync(join(source, "node_modules", ".bin", "expo"));
        await assert.rejects(
            build(source),
            /expo export \(plain\) did not start/,
        );
    });
});
