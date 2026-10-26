const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { patchRevenueCatSwiftSource } = require("./patch-revenuecat-swift");

// Minimized from RevenueCat 5.67.1; reproduces Swift 6.4's synthesized-init clash.
const originalSource = `public struct PaywallColor {
    public var stringRepresentation: String
    fileprivate var _underlyingColor: (any Sendable)?

}

extension PaywallColor {
    public init(stringRepresentation: String) throws {
        self.init(stringRepresentation: stringRepresentation, underlyingColor: nil)
    }
}

private extension PaywallColor {
    /// "Designated" initializer
    private init(stringRepresentation: String, underlyingColor: (any Sendable)?) {
        self.stringRepresentation = stringRepresentation
        self._underlyingColor = underlyingColor
    }

}
`;

test("moves the designated initializer into PaywallColor, suppressing synthesis", () => {
    const patched = patchRevenueCatSwiftSource(originalSource);
    const declaration = patched.split("\nextension PaywallColor")[0];
    expect(declaration).toContain("private init(stringRepresentation:");
    expect(patched.match(/private init\(/g)).toHaveLength(1);
    expect(patchRevenueCatSwiftSource(patched)).toBe(patched);
});

test("rejects unexpected RevenueCat source rather than silently missing the fix", () => {
    expect(() =>
        patchRevenueCatSwiftSource("public struct PaywallColor {}"),
    ).toThrow(
        "RevenueCat Swift compatibility patch: unexpected PaywallColor source",
    );
});

test("the pod-install command patches read-only CocoaPods sources idempotently", () => {
    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "revenuecat-swift-test-"),
    );
    const sourcePath = path.join(
        directory,
        "RevenueCat/Sources/Paywalls/PaywallColor.swift",
    );
    try {
        fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
        fs.writeFileSync(sourcePath, originalSource, { mode: 0o444 });
        for (let run = 0; run < 2; run++) {
            const result = spawnSync(
                process.execPath,
                [path.join(__dirname, "patch-revenuecat-swift.js"), directory],
                { encoding: "utf8" },
            );
            expect(result.stderr).toBe("");
            expect(result.status).toBe(0);
        }
        expect(fs.readFileSync(sourcePath, "utf8")).toBe(
            patchRevenueCatSwiftSource(originalSource),
        );
        expect(fs.statSync(sourcePath).mode & 0o777).toBe(0o444);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

const swiftTest = process.platform === "darwin" ? test : test.skip;
swiftTest(
    "the actual Swift compiler accepts the backported initializer pattern",
    () => {
        const result = spawnSync(
            "xcrun",
            ["swiftc", "-typecheck", "-swift-version", "5", "-"],
            {
                input: patchRevenueCatSwiftSource(originalSource),
                encoding: "utf8",
            },
        );
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
    },
);
