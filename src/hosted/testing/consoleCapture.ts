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
// Test-only: everything written to the console while capturing, rendered
// in full (error names, messages, stacks and causes) so a test can assert
// that a raw value never reached any log.

const METHODS = ["log", "info", "warn", "error", "debug"] as const;

/** Starts capturing console output; `restore()` puts the console back. */
export function captureConsole(): {
    text(): string;
    restore(): void;
} {
    const calls: unknown[][] = [];
    const spies = METHODS.map((method) =>
        jest.spyOn(console, method).mockImplementation((...args) => {
            calls.push(args);
        }),
    );
    return {
        text: () =>
            calls.map((args) => args.map(renderLogged).join(" ")).join("\n"),
        restore: () => spies.forEach((spy) => spy.mockRestore()),
    };
}

function renderLogged(value: unknown, depth = 0): string {
    if (depth > 4) return "";
    if (value instanceof Error) {
        const cause =
            "cause" in value ? renderLogged(value.cause, depth + 1) : "";
        return `${value.name}: ${value.message}\n${value.stack ?? ""}\n${cause}`;
    }
    if (typeof value === "string") return value;
    try {
        return JSON.stringify(value, (_key, nested: unknown) =>
            nested instanceof Error ? renderLogged(nested, depth + 1) : nested,
        );
    } catch {
        return String(value);
    }
}
