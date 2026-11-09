import { spawnSync } from "node:child_process";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    realpathSync,
} from "node:fs";
import {
    basename,
    dirname,
    isAbsolute,
    join,
    relative,
    resolve,
    sep,
} from "node:path";

import { PROJECT_ROOT } from "./lib.mjs";

/** Real path of `path`, resolving its nearest existing ancestor. */
function realish(path) {
    const absolute = resolve(path);
    if (existsSync(absolute)) return realpathSync(absolute);
    const parent = dirname(absolute);
    return parent === absolute
        ? absolute
        : join(realish(parent), basename(absolute));
}

/**
 * True when files written under `path` would show up in the checkout's
 * `git status`: the path lies inside `root` and git does not ignore it. The
 * web gate fingerprints the working tree at the start and the end of a run
 * and fails if it changed, so build output must never land there.
 */
export function wouldDirtyCheckout(path, root = PROJECT_ROOT) {
    const target = realish(path);
    const base = realish(root);
    if (target !== base && !target.startsWith(`${base}${sep}`)) return false;
    const inside = relative(base, target);
    if (!inside) return true;
    const ignored = spawnSync(
        "git",
        ["check-ignore", "-q", "--no-index", `${inside}/`],
        { cwd: base },
    );
    return ignored.status !== 0;
}

/** Thrown when a folder the web gate would write to is refused. */
export class CheckoutPathRefusal extends Error {
    constructor(message) {
        super(message);
        this.name = "CheckoutPathRefusal";
    }
}

/** `lstat` of `path`, or null when nothing is there (ENOENT, ENOTDIR). */
function lstatIfPresent(path) {
    try {
        return lstatSync(path);
    } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
        throw error;
    }
}

/** Whether `path` is `root` or inside it (both absolute). */
function within(root, path) {
    const rel = relative(root, path);
    return (
        rel === "" ||
        (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
    );
}

/**
 * Validates, without writing anything, a folder the web gate will create
 * or fill, and returns `{ path, exists }` with `path` canonical:
 * - `given` must be absolute;
 * - its nearest existing ancestor is found with `lstat` and resolved to its
 *   real path (a dangling symlink on the way is refused), then the missing
 *   rest is appended;
 * - refused when the lexical or the canonical path is the checkout `root`
 *   or inside it (a symlink alias into the checkout too), or when the folder
 *   itself exists as a symlink or not as a folder;
 * - with `empty`, an existing folder must be empty; with `fresh`, the
 *   folder must not exist at all (it is created exclusively).
 * Nothing guards against a concurrent change after this check;
 * `createValidatedFolder` re-checks once it has created the folder.
 */
export function resolveFolderOutsideCheckout(
    given,
    {
        root = PROJECT_ROOT,
        label = "folder",
        empty = false,
        fresh = false,
    } = {},
) {
    if (typeof given !== "string" || !isAbsolute(given))
        throw new CheckoutPathRefusal(`${label} must be an absolute path`);
    const lexical = resolve(given);
    const checkout = realpathSync(root);
    if (within(resolve(root), lexical) || within(checkout, lexical))
        throw new CheckoutPathRefusal(`${label} must be outside the checkout`);
    const missing = [];
    let existing = lexical;
    let stat = lstatIfPresent(existing);
    while (!stat) {
        const parent = dirname(existing);
        if (parent === existing)
            throw new CheckoutPathRefusal(`${label} has no existing ancestor`);
        missing.unshift(basename(existing));
        existing = parent;
        stat = lstatIfPresent(existing);
    }
    if (!missing.length && stat.isSymbolicLink())
        throw new CheckoutPathRefusal(`${label} must not be a symlink`);
    let base;
    try {
        base = realpathSync(existing);
    } catch {
        throw new CheckoutPathRefusal(
            `${label} has a dangling symlink on its path`,
        );
    }
    if (!lstatSync(base).isDirectory())
        throw new CheckoutPathRefusal(
            missing.length
                ? `${label} has a non-folder on its path`
                : `${label} must be a folder`,
        );
    const path = join(base, ...missing);
    if (within(checkout, path))
        throw new CheckoutPathRefusal(`${label} must be outside the checkout`);
    if (fresh && !missing.length)
        throw new CheckoutPathRefusal(`${label} must not exist yet`);
    if (empty && !missing.length && readdirSync(path).length)
        throw new CheckoutPathRefusal(`${label} must be empty`);
    return { path, exists: missing.length === 0 };
}

/**
 * Creates the folder `resolveFolderOutsideCheckout` validated and checks
 * it is still that canonical real folder; returns its path.
 */
export function createValidatedFolder({ path, exists }, label = "folder") {
    // A folder validated as missing is created exclusively (its parent
    // recursively): if it appeared meanwhile, creation fails.
    if (exists === false) {
        mkdirSync(dirname(path), { recursive: true });
        try {
            mkdirSync(path);
        } catch {
            throw new CheckoutPathRefusal(
                `${label} appeared while it was created`,
            );
        }
    } else mkdirSync(path, { recursive: true });
    const stat = lstatSync(path);
    if (
        stat.isSymbolicLink() ||
        !stat.isDirectory() ||
        realpathSync(path) !== path
    )
        throw new CheckoutPathRefusal(`${label} changed while it was created`);
    return path;
}
