// Pins where the web gate may write its export without tripping the sweep's
// working-tree check: node --test visual/checkout-paths.test.mjs
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { wouldDirtyCheckout } from "./checkout-paths.mjs";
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
