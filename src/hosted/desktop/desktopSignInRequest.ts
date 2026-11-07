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
// W1 `/desktop-sign-in` link parameters (conduit-go hosted-conduit doc 13).
// The desktop sends a PKCE challenge, a state and its loopback port; the web
// app never accepts a redirect URL. Values are validated before anything is
// shown and never logged.
import { z } from "zod";

import {
    type DesktopSignInCodeChallenge,
    DesktopSignInCodeChallengeSchema,
} from "@/src/hosted/contracts";
import type { DesktopSignInCode } from "@/src/hosted/desktop/desktopSignInCode";

/** Opaque desktop sign-in state: 22–128 base64url characters, echoed back to the loopback. */
const DesktopSignInStateSchema = z
    .string()
    .regex(/^[A-Za-z0-9_-]{22,128}$/)
    .brand<"DesktopSignInState">();
export type DesktopSignInState = z.infer<typeof DesktopSignInStateSchema>;

/** Desktop loopback listener port: a decimal integer 1024–65535 (IPv4 `127.0.0.1` only). */
const DesktopLoopbackPortSchema = z
    .string()
    .regex(/^[1-9][0-9]{3,4}$/)
    .transform(Number)
    .refine((port) => port >= 1024 && port <= 65535)
    .brand<"DesktopLoopbackPort">();
export type DesktopLoopbackPort = z.infer<typeof DesktopLoopbackPortSchema>;

/**
 * How the code reaches the desktop: `loopback` redirects to
 * `http://127.0.0.1:<port>/callback`; `code` (W6 manual fallback) shows it
 * for pasting into Conduit for desktop. Both require the port.
 */
export type DesktopSignInDelivery = "loopback" | "code";

/** Where the desktop goes after its exchange; validated, not used by the web page. */
export type DesktopSignInNext = "done" | "plans";

/** A validated W1 desktop sign-in link. `client_version` is validated and dropped. */
export interface DesktopSignInRequest {
    readonly codeChallenge: DesktopSignInCodeChallenge;
    readonly state: DesktopSignInState;
    readonly port: DesktopLoopbackPort;
    readonly next: DesktopSignInNext;
    readonly delivery: DesktopSignInDelivery;
}

/** Why a desktop sign-in link was rejected (tests only; the page shows one generic message). */
export type DesktopSignInLinkRejection =
    | "duplicate_parameter"
    | "invalid_code_challenge"
    | "invalid_code_challenge_method"
    | "invalid_state"
    | "invalid_port"
    | "invalid_next"
    | "invalid_mode"
    | "invalid_client_version";

export type DesktopSignInLinkParseResult =
    | { readonly kind: "valid"; readonly request: DesktopSignInRequest }
    | { readonly kind: "invalid"; readonly reason: DesktopSignInLinkRejection };

const DESKTOP_SIGN_IN_PARAMETER_NAMES = [
    "code_challenge",
    "code_challenge_method",
    "state",
    "port",
    "next",
    "client_version",
    "mode",
] as const;

const CLIENT_VERSION_MAX_LENGTH = 64;

/**
 * Parses and validates a desktop sign-in link query (W1). Every known
 * parameter may appear at most once; unknown parameters are ignored and never
 * forwarded. Runs before any sign-in so a bad link stops the page.
 */
export function parseDesktopSignInLink(
    search: string | URLSearchParams,
): DesktopSignInLinkParseResult {
    const params =
        typeof search === "string" ? new URLSearchParams(search) : search;
    for (const name of DESKTOP_SIGN_IN_PARAMETER_NAMES) {
        if (params.getAll(name).length > 1) {
            return { kind: "invalid", reason: "duplicate_parameter" };
        }
    }
    const codeChallenge = DesktopSignInCodeChallengeSchema.safeParse(
        params.get("code_challenge"),
    );
    if (!codeChallenge.success) {
        return { kind: "invalid", reason: "invalid_code_challenge" };
    }
    if (params.get("code_challenge_method") !== "S256") {
        return { kind: "invalid", reason: "invalid_code_challenge_method" };
    }
    const state = DesktopSignInStateSchema.safeParse(params.get("state"));
    if (!state.success) {
        return { kind: "invalid", reason: "invalid_state" };
    }
    const port = DesktopLoopbackPortSchema.safeParse(params.get("port"));
    if (!port.success) {
        return { kind: "invalid", reason: "invalid_port" };
    }
    const next = params.get("next") ?? "done";
    if (next !== "done" && next !== "plans") {
        return { kind: "invalid", reason: "invalid_next" };
    }
    const mode = params.get("mode");
    if (mode !== null && mode !== "code") {
        return { kind: "invalid", reason: "invalid_mode" };
    }
    const clientVersion = params.get("client_version");
    if (
        clientVersion !== null &&
        clientVersion.length > CLIENT_VERSION_MAX_LENGTH
    ) {
        return { kind: "invalid", reason: "invalid_client_version" };
    }
    return {
        kind: "valid",
        request: {
            codeChallenge: codeChallenge.data,
            state: state.data,
            port: port.data,
            next,
            delivery: mode === "code" ? "code" : "loopback",
        },
    };
}

/** What the desktop loopback callback receives: the one-time code, or the user's Cancel. */
export type DesktopLoopbackCallbackOutcome =
    | { readonly kind: "code"; readonly code: DesktopSignInCode }
    | { readonly kind: "access_denied" };

/**
 * Builds `http://127.0.0.1:<port>/callback?…` from the validated port only,
 * so the page can never redirect anywhere else. The URL carries a
 * credential: navigate to it, never log or store it.
 */
export function buildDesktopLoopbackCallbackUrl(
    request: Pick<DesktopSignInRequest, "port" | "state">,
    outcome: DesktopLoopbackCallbackOutcome,
): string {
    const query = new URLSearchParams();
    if (outcome.kind === "code")
        query.set("code", outcome.code.revealDesktopSignInCode());
    else query.set("error", "access_denied");
    query.set("state", request.state);
    return `http://127.0.0.1:${request.port}/callback?${query.toString()}`;
}
