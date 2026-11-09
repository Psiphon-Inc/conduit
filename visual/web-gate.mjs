import { randomBytes } from "node:crypto";
import {
    accessSync,
    constants,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";

import {
    CheckoutPathRefusal,
    createValidatedFolder,
    resolveFolderOutsideCheckout,
} from "./checkout-paths.mjs";
import { PROJECT_ROOT } from "./lib.mjs";
import { StaticServerRootError, startStaticServer } from "./static-server.mjs";
import { nodeOptionsImporting, runChildCoded } from "./verifier-pool.mjs";
import { verifyGateAcceptanceReport } from "./web-acceptance-coverage.mjs";
import {
    HANDOFF_FOLDERS,
    WEB_GATE_EXPORT_VARIANTS,
    WebGateArchiveError,
    archiveCommitSource,
    assertSanctionedDependencies,
    buildWebExport,
    hasFingerprint,
    isInside,
    mountDependencies,
    verifyHandoff,
    verifyToolingTree,
} from "./web-gate-archive.mjs";

// The web gate in two phases, each run by a TRUSTED HOST ADAPTER in its own
// fresh container (README, "Running the gate"). The phases never share a
// container: the build runs the app's build code, which must never be able
// to write what the verification reports; isolation comes from the host
// (the build container is removed, with every process in it, before the
// verify container starts), not from anything in this file.
//
//   --phase=build --scratch=<dir> --source-sha=<S>
//         (--tooling-sha=<T> | --tooling-draft)
//     Checks the inputs (tooling in place, dependencies, read-only), archives
//     the source into `<scratch>/build/source`, and builds exactly
//     `<scratch>/handoff/dist-plain/**` and `<scratch>/handoff/dist-synthetic-auth/**`
//     (`expo export --platform web` under `env -i`, output discarded, own
//     process group). It writes no evidence, no report and no receipt, and
//     refuses every verify-only option.
//
//   --phase=verify --scratch=<fresh dir> --handoff=<read-only dir>
//         --source-sha=<S> (--tooling-sha=<T> | --tooling-draft)
//         [--port=<n>] [--auth-port=<n>] [--no-verifiers]
//         [--verifier-concurrency=<n>] [--only=…] [--sections=…]
//         [--only-verifiers=…] [--accept-unverified=verify-hosted-auth.web.mjs]
//     Checks the handoff (canonical, read-only, outside the scratch and the
//     checkout, exactly the two export folders of regular files), extracts
//     a fresh app source from the read-only git objects only for static
//     inspection by verifiers (no build script runs), serves the handoff
//     exports read-only, runs the sweep and verifiers from the checkout's
//     read-only `visual/`, binds the acceptance report to this invocation
//     (run id and nonce) and recomputes its verdict, rechecks every pin,
//     and writes `<scratch>/evidence/{web-gate-receipt.json,acceptance/**,verifier-logs/**}`.
//     The receipt is the repository's verification facts; the host's own
//     final receipt is the authority on isolation.
//
// No `--phase`, an unknown option or an option of the other phase is
// refused before anything is written. Diagnostics are fixed codes: no
// argument, value or path is ever echoed.

/** A refusal with a fixed, tool-authored message (printed as is). */
class WebGateRefusal extends Error {
    constructor(message) {
        super(message);
        this.name = "WebGateRefusal";
    }
}

const CODED_ERRORS = [
    WebGateRefusal,
    CheckoutPathRefusal,
    WebGateArchiveError,
    StaticServerRootError,
];

/** Prints an error: tool-authored refusals as is, anything else coded only. */
function reportError(error) {
    console.error(
        CODED_ERRORS.some((type) => error instanceof type)
            ? `[web-gate] ${error.name}: ${error.message.split("\n")[0]}`
            : `[web-gate] ${typeof error?.name === "string" && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : "Error"}${typeof error?.code === "string" && /^[A-Z_]{1,20}$/.test(error.code) ? ` (${error.code})` : ""}`,
    );
}
for (const event of ["uncaughtException", "unhandledRejection"])
    process.on(event, (error) => {
        reportError(error);
        process.exit(1);
    });

const COMMIT = /^[0-9a-f]{40}$/;
const FLAG = /^$/;
/** Options both phases take, with their value grammar (FLAG: no value). */
const COMMON_OPTIONS = {
    phase: /^(build|verify)$/,
    scratch: /^\/.+/,
    "source-sha": COMMIT,
    "tooling-sha": COMMIT,
    "tooling-draft": FLAG,
};
/** Options only the verify phase takes. */
const VERIFY_OPTIONS = {
    handoff: /^\/.+/,
    port: /^[1-9][0-9]{0,4}$/,
    "auth-port": /^[1-9][0-9]{0,4}$/,
    "no-verifiers": FLAG,
};
/**
 * Options the verify phase passes on to the sweep. Anything else
 * (`--from-report`, `--auth-url`, `--verifiers`, `--evidence`, `--dist`, …)
 * is refused in both phases.
 */
const PASS_THROUGH = {
    "verifier-concurrency": /^[1-9][0-9]?$/,
    only: /^[a-z0-9-]+(,[a-z0-9-]+)*$/,
    sections: /^[a-z-]+(,[a-z-]+)*$/,
    "only-verifiers": /^verify-[a-z0-9.-]+\.mjs(,verify-[a-z0-9.-]+\.mjs)*$/,
    "accept-unverified": /^verify-hosted-auth\.web\.mjs$/,
};
/** Pass-through options that scope the run (its coverage is then partial). */
const SCOPING_OPTIONS = ["only", "sections", "only-verifiers"];

/**
 * The phase, its options and the pass-through arguments, or a refusal with
 * a fixed code: `argument-malformed`, `phase-required` (none, or more
 * than one), `option-not-accepted` (unknown, repeated, or of the other
 * phase), `value-malformed`, `scratch-required`, `source-sha-required`,
 * `tooling-unnamed`, `handoff-required`.
 */
function parseArguments(argv) {
    const given = argv.map((arg) => {
        const match = /^--([a-z-]+)(?:=(.*))?$/s.exec(arg);
        if (!match) throw new WebGateRefusal("argument-malformed");
        return { key: match[1], value: match[2] ?? "" };
    });
    const phases = given.filter(({ key }) => key === "phase");
    if (phases.length !== 1) throw new WebGateRefusal("phase-required");
    if (!COMMON_OPTIONS.phase.test(phases[0].value))
        throw new WebGateRefusal("value-malformed");
    const phase = phases[0].value;
    const accepted =
        phase === "build"
            ? COMMON_OPTIONS
            : { ...COMMON_OPTIONS, ...VERIFY_OPTIONS, ...PASS_THROUGH };
    const options = new Map();
    const passThrough = [];
    for (const { key, value } of given) {
        if (!Object.hasOwn(accepted, key) || options.has(key))
            throw new WebGateRefusal("option-not-accepted");
        if (!accepted[key].test(value))
            throw new WebGateRefusal("value-malformed");
        options.set(key, value);
        if (Object.hasOwn(PASS_THROUGH, key))
            passThrough.push({ key, arg: `--${key}=${value}` });
    }
    if (!options.has("scratch")) throw new WebGateRefusal("scratch-required");
    if (!options.has("source-sha"))
        throw new WebGateRefusal("source-sha-required");
    if (options.has("tooling-sha") === options.has("tooling-draft"))
        throw new WebGateRefusal("tooling-unnamed");
    if (phase === "verify" && !options.has("handoff"))
        throw new WebGateRefusal("handoff-required");
    return { phase, options, passThrough };
}

/** Refuses unless `path` is an existing, canonical, real folder this process cannot write. */
function assertReadOnlyInput(path, label) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (
        !stat ||
        stat.isSymbolicLink() ||
        !stat.isDirectory() ||
        realpathSync(path) !== path
    )
        throw new WebGateRefusal(
            `${label} must be an existing, canonical real folder`,
        );
    try {
        accessSync(path, constants.W_OK);
    } catch {
        return; // EROFS, EACCES or EPERM: the sandbox keeps it read-only.
    }
    throw new WebGateRefusal(
        `${label} is writable: the gate runs only with it as a read-only input (OS sandbox)`,
    );
}

/** The scratch folder both phases need: fresh, empty, outside the checkout. */
function checkScratch(options) {
    const scratchTarget = resolveFolderOutsideCheckout(options.get("scratch"), {
        label: "--scratch",
        empty: true,
    });
    // The guard preload's file URL cannot name a path with a backslash.
    if (scratchTarget.path.includes("\\"))
        throw new WebGateRefusal("--scratch must not contain a backslash");
    return scratchTarget;
}

/**
 * The tooling both phases run: verified in place (exact commit or explicit
 * draft), read-only, with only the sanctioned dependency folder.
 */
function checkTooling(options) {
    const tooling = verifyToolingTree({
        projectRoot: PROJECT_ROOT,
        toolingSha: options.get("tooling-sha"),
        draft: options.has("tooling-draft"),
    });
    const toolingVisual = join(PROJECT_ROOT, "visual");
    assertReadOnlyInput(toolingVisual, "the tooling (visual/)");
    assertSanctionedDependencies(PROJECT_ROOT);
    assertReadOnlyInput(join(PROJECT_ROOT, "node_modules"), "node_modules");
    return {
        tooling,
        toolingVisual,
        toolingIntact: () =>
            hasFingerprint(toolingVisual, tooling.fingerprint, {
                mounts: ["baselines"],
            }),
    };
}

/** The build phase (see the file comment). Returns the exit code. */
async function runBuildPhase(options) {
    const scratchTarget = checkScratch(options);
    const { toolingIntact } = checkTooling(options);
    const scratch = createValidatedFolder(scratchTarget, "--scratch");
    for (const dir of ["home", "tmp", "cache"])
        mkdirSync(join(scratch, dir), { recursive: true });
    const buildSource = join(scratch, "build", "source");
    const source = archiveCommitSource({
        projectRoot: PROJECT_ROOT,
        sourceSha: options.get("source-sha"),
        source: buildSource,
    });
    mountDependencies(PROJECT_ROOT, buildSource);
    const handoff = createValidatedFolder(
        { path: join(scratch, "handoff"), exists: false },
        "handoff",
    );
    for (const variant of WEB_GATE_EXPORT_VARIANTS) {
        const built = await buildWebExport({
            source: buildSource,
            scratch,
            sourceShortSha: source.shortSha,
            variant,
            dist: join(handoff, HANDOFF_FOLDERS[variant]),
        });
        console.log(
            `[web-gate] build ${HANDOFF_FOLDERS[variant]}: ${built.fileCount} files, fingerprint ${built.fingerprint}`,
        );
    }
    if (!toolingIntact())
        throw new WebGateRefusal("the tooling changed during the build");
    console.log(
        `[web-gate] build of ${source.commit} done; the handoff holds only the two export folders`,
    );
    return 0;
}

/** The verify phase (see the file comment). Returns the exit code. */
async function runVerifyPhase(options, passThrough) {
    const started = Date.now();
    // Every refusal before anything is written: paths first, then the
    // handoff's content, then the tooling.
    const scratchTarget = checkScratch(options);
    const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
    if (!browsersPath || !isAbsolute(browsersPath))
        throw new WebGateRefusal(
            "PLAYWRIGHT_BROWSERS_PATH=<absolute, read-only browsers folder> is required",
        );
    assertReadOnlyInput(browsersPath, "PLAYWRIGHT_BROWSERS_PATH");
    const handoffPath = options.get("handoff");
    assertReadOnlyInput(handoffPath, "--handoff");
    if (
        isInside(scratchTarget.path, handoffPath) ||
        isInside(handoffPath, scratchTarget.path) ||
        isInside(realpathSync(PROJECT_ROOT), handoffPath)
    )
        throw new WebGateRefusal(
            "--handoff must be outside the scratch folder and the checkout",
        );
    const handoff = verifyHandoff(handoffPath);
    const { tooling, toolingVisual, toolingIntact } = checkTooling(options);

    // Writes start here.
    const scratch = createValidatedFolder(scratchTarget, "--scratch");
    const runId = `run-${Date.now().toString(36)}`;
    const nonce = randomBytes(16).toString("hex");
    for (const dir of ["home", "tmp", "cache"])
        mkdirSync(join(scratch, dir), { recursive: true });
    const evidence = createValidatedFolder(
        { path: join(scratch, "evidence"), exists: false },
        "evidence",
    );
    // A fresh source, only for verifiers that read it (no script runs).
    const appSource = join(scratch, "app", "source");
    const source = archiveCommitSource({
        projectRoot: PROJECT_ROOT,
        sourceSha: options.get("source-sha"),
        source: appSource,
    });
    const handoffIntact = () =>
        handoff.every(({ dist, fingerprint }) =>
            hasFingerprint(dist, fingerprint),
        );
    const gatePartialReasons = [
        ...(options.has("no-verifiers") ? ["verifiers-not-requested"] : []),
        ...passThrough
            .filter(({ key }) => SCOPING_OPTIONS.includes(key))
            .map(({ key }) => `--${key}`),
    ];
    const receipt = {
        schema: "conduit-web-gate-receipt/4",
        phase: "verify",
        run: runId,
        source: {
            commit: source.commit,
            tree: source.tree,
            contentFingerprint: source.content.fingerprint,
        },
        tooling:
            tooling.kind === "commit"
                ? {
                      kind: "commit",
                      commit: tooling.commit,
                      tree: tooling.tree,
                      fingerprint: tooling.fingerprint,
                  }
                : { kind: "DRAFT", fingerprint: tooling.fingerprint },
        handoff: {
            provenance: "adapter-supplied",
            exports: handoff.map(({ variant, fingerprint, fileCount }) => ({
                variant,
                fingerprint,
                fileCount,
            })),
        },
        coverage: null,
        integrity: null,
        exit: 1,
    };
    const servers = [];
    try {
        const distOf = (variant) =>
            handoff.find((entry) => entry.variant === variant).dist;
        const plain = await startStaticServer({
            root: distOf("plain"),
            port: Number(options.get("port") ?? 8191),
        });
        servers.push(plain);
        const auth = await startStaticServer({
            root: distOf("synthetic-auth"),
            port: Number(options.get("auth-port") ?? 8192),
        });
        servers.push(auth);
        console.log(
            `[web-gate] verify ${runId}: source ${source.commit}, tooling ${tooling.kind === "commit" ? tooling.commit : `DRAFT ${tooling.fingerprint}`}`,
        );
        const acceptance = await runChildCoded({
            command: process.execPath,
            args: [
                join(toolingVisual, "verify-web-acceptance.mjs"),
                ...(options.has("no-verifiers")
                    ? []
                    : ["--verifiers", `--auth-url=${auth.url}`]),
                ...passThrough.map(({ arg }) => arg),
            ],
            cwd: PROJECT_ROOT,
            env: {
                PATH: process.env.PATH ?? "/usr/bin:/bin",
                HOME: join(scratch, "home"),
                TMPDIR: join(scratch, "tmp"),
                PLAYWRIGHT_BROWSERS_PATH: browsersPath,
                CONDUIT_WEB_URL: plain.url,
                CONDUIT_EVIDENCE_ROOT: evidence,
                CONDUIT_APP_SOURCE_ROOT: appSource,
                CONDUIT_GATE_RUN: runId,
                CONDUIT_GATE_NONCE: nonce,
                NODE_OPTIONS: nodeOptionsImporting(
                    join(toolingVisual, "verifier-network-guard-preload.mjs"),
                ),
            },
        });
        const changed = [];
        if (!hasFingerprint(appSource, source.content.fingerprint))
            changed.push("app-source");
        if (!toolingIntact()) changed.push("tooling");
        if (!handoffIntact()) changed.push("handoff");
        let saved = null;
        try {
            saved = JSON.parse(
                readFileSync(
                    join(evidence, "acceptance", "report.json"),
                    "utf8",
                ),
            );
        } catch {
            saved = null;
        }
        const verdict = verifyGateAcceptanceReport(saved, {
            run: runId,
            nonce,
        });
        receipt.integrity = {
            verifiedAtEnd: changed.length === 0,
            changedDuringRun: changed,
            acceptanceExit: acceptance.status,
            acceptanceClean: acceptance.clean,
        };
        receipt.coverage = {
            level:
                verdict.coverage === "full" && !gatePartialReasons.length
                    ? "full"
                    : verdict.coverage === "none"
                      ? "none"
                      : "partial",
            passed: verdict.passed,
            gateReasons: gatePartialReasons,
            acceptance: verdict,
        };
        receipt.exit =
            changed.length || !acceptance.clean || !verdict.passed ? 1 : 0;
        console.log(
            `[web-gate] verify: coverage ${receipt.coverage.level}, exit ${receipt.exit}, ${Math.round((Date.now() - started) / 1000)}s`,
        );
        return receipt.exit;
    } finally {
        for (const server of servers) await server.close();
        if (existsSync(evidence))
            writeFileSync(
                join(evidence, "web-gate-receipt.json"),
                `${JSON.stringify(receipt, null, 2)}\n`,
            );
    }
}

let exitCode = 1;
try {
    const { phase, options, passThrough } = parseArguments(
        process.argv.slice(2),
    );
    exitCode =
        phase === "build"
            ? await runBuildPhase(options)
            : await runVerifyPhase(options, passThrough);
} catch (error) {
    reportError(error);
    exitCode = 1;
}
process.exitCode = exitCode;
