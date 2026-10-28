/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { isE2E, isE2EReducedMotion } from "@/src/common/e2e";

const KEYS = ["EXPO_PUBLIC_E2E", "EXPO_PUBLIC_E2E_REDUCED_MOTION"] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

function setEnv(values: Partial<Record<(typeof KEYS)[number], string>>) {
    for (const key of KEYS) {
        const value = values[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
}

afterEach(() => {
    for (const key of KEYS) {
        const value = saved[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
});

test.each([
    // [label, env, isE2E, isE2EReducedMotion]
    ["release build", {}, false, false],
    [
        "flag without E2E is ignored",
        { EXPO_PUBLIC_E2E_REDUCED_MOTION: "1" },
        false,
        false,
    ],
    ["real E2E build animates", { EXPO_PUBLIC_E2E: "true" }, true, false],
    [
        "real E2E build with the flag cleared",
        { EXPO_PUBLIC_E2E: "true", EXPO_PUBLIC_E2E_REDUCED_MOTION: "" },
        true,
        false,
    ],
    [
        "mock E2E build keeps reduced motion",
        { EXPO_PUBLIC_E2E: "true", EXPO_PUBLIC_E2E_REDUCED_MOTION: "1" },
        true,
        true,
    ],
    [
        "only the exact value 1 reduces motion",
        { EXPO_PUBLIC_E2E: "1", EXPO_PUBLIC_E2E_REDUCED_MOTION: "true" },
        true,
        false,
    ],
] as const)("%s", (_label, env, e2e, reduced) => {
    setEnv(env);
    expect(isE2E()).toBe(e2e);
    expect(isE2EReducedMotion()).toBe(reduced);
});

test("e2e-build.sh sets the reduced-motion flag for the Android mock build only", () => {
    const script: string = require("fs").readFileSync(
        require("path").join(__dirname, "../../scripts/e2e-build.sh"),
        "utf8",
    );
    const body = (name: string) => {
        const start = script.indexOf(`${name}() {`);
        return script.slice(start, script.indexOf("\n}\n", start));
    };
    expect(body("build_android_mock")).toContain(
        "EXPO_PUBLIC_E2E_REDUCED_MOTION=1",
    );
    expect(body("build_android_real")).toMatch(
        /EXPO_PUBLIC_E2E_REDUCED_MOTION= /,
    );
    expect(body("build_ios")).toMatch(/EXPO_PUBLIC_E2E_REDUCED_MOTION= /);
});
