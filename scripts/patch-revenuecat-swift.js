#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");

const DESIGNATED_INITIALIZER = `    /// "Designated" initializer
    private init(stringRepresentation: String, underlyingColor: (any Sendable)?) {
        self.stringRepresentation = stringRepresentation
        self._underlyingColor = underlyingColor
    }
`;
const COLOR_STORAGE = "    fileprivate var _underlyingColor: (any Sendable)?\n";

/** Backport RevenueCat's Xcode 27 fix without changing its public API or SDK version. */
function patchRevenueCatSwiftSource(source) {
    // Upstream: https://github.com/RevenueCat/purchases-ios/commit/870899891ac9a05118ae6ee16d4ae189b2c1eac2
    const storageIndex = source.indexOf(COLOR_STORAGE);
    const initializerIndex = source.indexOf(DESIGNATED_INITIALIZER);
    const structEndIndex = source.indexOf("\n}", storageIndex);
    if (
        storageIndex === -1 ||
        initializerIndex === -1 ||
        structEndIndex === -1 ||
        source.indexOf(DESIGNATED_INITIALIZER, initializerIndex + 1) !== -1
    ) {
        throw new Error(
            "RevenueCat Swift compatibility patch: unexpected PaywallColor source",
        );
    }
    if (initializerIndex < structEndIndex) return source;

    return source
        .replace(`${DESIGNATED_INITIALIZER}\n`, "")
        .replace(
            `${COLOR_STORAGE}\n`,
            `${COLOR_STORAGE}\n${DESIGNATED_INITIALIZER}`,
        );
}

if (require.main === module) {
    const podsRoot = process.argv[2];
    if (!podsRoot)
        throw new Error(
            "RevenueCat Swift compatibility patch: missing Pods directory",
        );
    const sourcePath = path.join(
        podsRoot,
        "RevenueCat/Sources/Paywalls/PaywallColor.swift",
    );
    const original = fs.readFileSync(sourcePath, "utf8");
    const patched = patchRevenueCatSwiftSource(original);
    if (patched !== original) {
        // CocoaPods installs read-only source files; retain their original permissions.
        const mode = fs.statSync(sourcePath).mode;
        fs.chmodSync(sourcePath, mode | 0o200);
        try {
            fs.writeFileSync(sourcePath, patched);
        } finally {
            fs.chmodSync(sourcePath, mode);
        }
        console.log("[Conduit] Applied RevenueCat Xcode 27 compatibility fix");
    }
}

module.exports = { patchRevenueCatSwiftSource };
