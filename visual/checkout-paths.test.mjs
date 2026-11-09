// Pins where the web gate may write its export without tripping the sweep's
// working-tree check, and its refusal of scratch/evidence folders in the
// checkout (by canonical path) before anything is written:
//   node --test visual/checkout-paths.test.mjs
import assert from "node:assert/strict";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import {
    createValidatedFolder,
    resolveFolderOutsideCheckout,
    wouldDirtyCheckout,
} from "./checkout-paths.mjs";
import { PROJECT_ROOT } from "./lib.mjs";

test("paths outside the checkout never dirty it", () => {
    assert.equal(wouldDirtyCheckout(join(tmpdir(), "gate-export-x")), false);
});

test("ignored folders in the checkout are safe; tracked or unignored ones are not", () => {
    assert.equal(
        wouldDirtyCheckout(join(PROJECT_ROOT, "artifacts", "gate-export-x")),
        false,
    );
    assert.equal(wouldDirtyCheckout(join(PROJECT_ROOT, ".expo", "x")), false);
    assert.equal(wouldDirtyCheckout(join(PROJECT_ROOT, "dist")), false);
    assert.equal(wouldDirtyCheckout(join(PROJECT_ROOT, "web-export")), true);
    assert.equal(wouldDirtyCheckout(join(PROJECT_ROOT, "visual", "x")), true);
    assert.equal(wouldDirtyCheckout(PROJECT_ROOT), true);
});

describe("resolveFolderOutsideCheckout: validated before anything is written", () => {
    // Synthetic folders under the test's temporary folder; the checkout is
    // only ever referred to, never written (the sandbox denies it anyway).
    const scratch = realpathSync(
        mkdtempSync(join(tmpdir(), "checkout-paths-")),
    );
    after(() => rmSync(scratch, { recursive: true, force: true }));

    const refusal = (given, options, pattern) => {
        assert.throws(
            () => resolveFolderOutsideCheckout(given, options),
            (error) =>
                error.name === "CheckoutPathRefusal" &&
                pattern.test(error.message),
        );
    };

    test("the checkout, folders inside it (existing or not) and relative paths are refused", () => {
        const missingInside = join(
            PROJECT_ROOT,
            "visual",
            "no-such-scratch-x",
            "y",
        );
        for (const given of [
            PROJECT_ROOT,
            join(PROJECT_ROOT, "visual"),
            missingInside,
            `${PROJECT_ROOT}/artifacts/../visual/z`,
        ])
            refusal(given, { label: "--scratch" }, /outside the checkout/);
        assert.equal(
            existsSync(join(PROJECT_ROOT, "visual", "no-such-scratch-x")),
            false,
        );
        refusal("relative/scratch", { label: "--scratch" }, /absolute/);
    });

    test("a symlink alias into the checkout is refused by canonical path, with nothing created", () => {
        const alias = join(scratch, "alias-to-checkout");
        symlinkSync(PROJECT_ROOT, alias);
        refusal(join(alias, "visual"), {}, /outside the checkout/);
        refusal(
            join(alias, "new-folder-x", "deeper"),
            {},
            /outside the checkout/,
        );
        assert.equal(existsSync(join(PROJECT_ROOT, "new-folder-x")), false);
    });

    test("the folder itself must not be a symlink, a file or have a dangling link on its path", () => {
        const real = join(scratch, "real-empty");
        mkdirSync(real);
        const link = join(scratch, "link-to-real");
        symlinkSync(real, link);
        refusal(link, { empty: true }, /must not be a symlink/);
        writeFileSync(join(scratch, "a-file"), "synthetic");
        refusal(join(scratch, "a-file"), {}, /must be a folder/);
        refusal(join(scratch, "a-file", "child"), {}, /non-folder on its path/);
        symlinkSync(join(scratch, "nowhere"), join(scratch, "dangling"));
        refusal(join(scratch, "dangling", "child"), {}, /dangling symlink/);
        assert.equal(existsSync(join(scratch, "nowhere")), false);
    });

    test("empty: an existing non-empty folder is refused; a missing one is created only by createValidatedFolder", () => {
        const busy = join(scratch, "busy");
        mkdirSync(busy);
        writeFileSync(join(busy, "x"), "synthetic");
        refusal(busy, { empty: true }, /must be empty/);
        const target = resolveFolderOutsideCheckout(
            join(scratch, "new", "gate"),
            {
                empty: true,
            },
        );
        assert.deepEqual(target, {
            path: join(scratch, "new", "gate"),
            exists: false,
        });
        assert.equal(
            existsSync(join(scratch, "new")),
            false,
            "validation writes nothing",
        );
        assert.equal(createValidatedFolder(target), target.path);
        assert.equal(existsSync(target.path), true);
        // Ancestors that are links (e.g. macOS /var) resolve to their real path.
        const viaLink = join(scratch, "link-to-real", "inner");
        assert.equal(
            resolveFolderOutsideCheckout(viaLink).path,
            join(scratch, "real-empty", "inner"),
        );
    });

    test("fresh: an existing folder is refused; a missing one is created exclusively", () => {
        const existing = join(scratch, "existing-evidence");
        mkdirSync(existing);
        refusal(existing, { fresh: true }, /must not exist yet/);
        const target = resolveFolderOutsideCheckout(
            join(scratch, "evidence-new"),
            {
                fresh: true,
            },
        );
        mkdirSync(target.path); // appears between validation and creation
        assert.throws(
            () => createValidatedFolder(target),
            /appeared while it was created/,
        );
    });
});
