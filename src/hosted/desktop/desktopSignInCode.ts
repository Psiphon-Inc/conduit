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
// The one-time desktop sign-in code (HCB S1) and the expected failures of
// creating it. The code is a short-lived credential: it is kept in a
// redacting wrapper and revealed only for its two uses (the loopback
// callback URL and the W6 display/copy).

const DESKTOP_SIGN_IN_CODE_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

/**
 * A validated one-time desktop sign-in code. Logs, JSON and string
 * conversion show a placeholder; `revealDesktopSignInCode()` returns the raw
 * value for the final hand-off only.
 */
export class DesktopSignInCode {
    readonly #value: string;

    private constructor(value: string) {
        this.#value = value;
    }

    /** Parses HCB's `code` (base64url); null for anything else. */
    static parseDesktopSignInCode(value: unknown): DesktopSignInCode | null {
        return typeof value === "string" &&
            DESKTOP_SIGN_IN_CODE_PATTERN.test(value)
            ? new DesktopSignInCode(value)
            : null;
    }

    /** The raw code, only for the loopback callback URL or the W6 display/copy. */
    revealDesktopSignInCode(): string {
        return this.#value;
    }

    /** Same code (for stale-copy checks) without revealing either. */
    isSameDesktopSignInCode(other: DesktopSignInCode): boolean {
        return this.#value === other.#value;
    }

    toString(): string {
        return "[desktop sign-in code]";
    }

    toJSON(): string {
        return "[desktop sign-in code]";
    }
}

/** A created code and its lifetime in seconds (60 for HCB S1). */
export interface IssuedDesktopSignInCode {
    readonly code: DesktopSignInCode;
    readonly expiresInSeconds: number;
}

/** `429 rate_limited`: wait (`retryAfterSeconds` when known), then Try again. */
export class DesktopSignInCodeRateLimitedError extends Error {
    readonly _tag = "DesktopSignInCodeRateLimitedError" as const;

    constructor(readonly retryAfterSeconds: number | null) {
        super("Desktop sign-in code creation rate limited");
        this.name = "DesktopSignInCodeRateLimitedError";
    }
}

/** `401`: the web session's access token was refused; refresh once and retry. */
export class DesktopSignInCodeUnauthorizedError extends Error {
    readonly _tag = "DesktopSignInCodeUnauthorizedError" as const;

    constructor() {
        super("Desktop sign-in code creation unauthorized");
        this.name = "DesktopSignInCodeUnauthorizedError";
    }
}

/** HCB refused the request (`400`, other `4xx`) with an error `code` when given. */
export class DesktopSignInCodeRejectedError extends Error {
    readonly _tag = "DesktopSignInCodeRejectedError" as const;

    constructor(
        readonly status: number,
        readonly code: string | null,
    ) {
        super(`Desktop sign-in code creation rejected with status ${status}`);
        this.name = "DesktopSignInCodeRejectedError";
    }
}

/** Network failure, `5xx` or an invalid success body; nothing was handed over. */
export class DesktopSignInCodeUnavailableError extends Error {
    readonly _tag = "DesktopSignInCodeUnavailableError" as const;

    constructor(
        readonly reason: "network" | "server" | "invalid_response",
        readonly status: number | null,
        readonly cause?: unknown,
    ) {
        super(`Desktop sign-in code creation unavailable: ${reason}`);
        this.name = "DesktopSignInCodeUnavailableError";
    }
}

/** Every expected failure of creating a desktop sign-in code. */
export type DesktopSignInCodeError =
    | DesktopSignInCodeRateLimitedError
    | DesktopSignInCodeUnauthorizedError
    | DesktopSignInCodeRejectedError
    | DesktopSignInCodeUnavailableError;
