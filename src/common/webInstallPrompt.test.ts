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
import { isMobileWebDevice } from "@/src/common/webInstallPrompt";

const AGENTS = {
    iPhone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    android:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36",
    androidTablet:
        "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    windows:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
    linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
};

const nav = globalThis.navigator as Navigator;
const win = globalThis as unknown as { matchMedia?: unknown };
const saved = ["userAgent", "platform", "maxTouchPoints", "userAgentData"].map(
    (key) => [key, Object.getOwnPropertyDescriptor(nav, key)] as const,
);
const savedMatchMedia = win.matchMedia;

function browser({
    userAgent,
    platform = "",
    maxTouchPoints = 0,
    mobileHint,
    coarseOnly = false,
}: {
    userAgent: string;
    platform?: string;
    maxTouchPoints?: number;
    mobileHint?: boolean;
    coarseOnly?: boolean;
}) {
    const set = (key: string, value: unknown) =>
        Object.defineProperty(nav, key, { configurable: true, value });
    set("userAgent", userAgent);
    set("platform", platform);
    set("maxTouchPoints", maxTouchPoints);
    set(
        "userAgentData",
        mobileHint === undefined ? undefined : { mobile: mobileHint },
    );
    win.matchMedia = (query: string) => ({
        matches: coarseOnly && query === "(pointer: coarse) and (hover: none)",
    });
}

afterEach(() => {
    for (const [key, descriptor] of saved)
        if (descriptor) Object.defineProperty(nav, key, descriptor);
        else delete (nav as unknown as Record<string, unknown>)[key];
    win.matchMedia = savedMatchMedia;
});

describe("isMobileWebDevice", () => {
    test.each([
        ["iPhone", { userAgent: AGENTS.iPhone, platform: "iPhone" }],
        ["Android phone", { userAgent: AGENTS.android, platform: "Linux" }],
        [
            "Android tablet",
            { userAgent: AGENTS.androidTablet, platform: "Linux" },
        ],
        [
            "iPad (desktop-class user agent)",
            { userAgent: AGENTS.mac, platform: "MacIntel", maxTouchPoints: 5 },
        ],
        [
            "a mobile client hint",
            { userAgent: AGENTS.linux, platform: "Linux", mobileHint: true },
        ],
        [
            "a phone requesting the desktop site (touch-only pointer)",
            { userAgent: AGENTS.linux, platform: "Linux", coarseOnly: true },
        ],
    ])("%s is a phone or tablet browser", (_name, setup) => {
        browser(setup);
        expect(isMobileWebDevice()).toBe(true);
    });

    test.each([
        ["Windows", { userAgent: AGENTS.windows, platform: "Win32" }],
        ["macOS", { userAgent: AGENTS.mac, platform: "MacIntel" }],
        [
            "Linux, desktop client hint",
            { userAgent: AGENTS.linux, platform: "Linux", mobileHint: false },
        ],
        [
            "a touch-screen laptop (fine pointer)",
            {
                userAgent: AGENTS.windows,
                platform: "Win32",
                maxTouchPoints: 10,
            },
        ],
    ])("%s is a desktop browser", (_name, setup) => {
        browser(setup);
        expect(isMobileWebDevice()).toBe(false);
    });
});
