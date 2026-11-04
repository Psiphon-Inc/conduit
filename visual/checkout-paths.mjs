import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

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
