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
// W3 desktop handoff on `/hosted-setup` and `/account` (conduit-go doc 13,
// D26). The account hint is a UX mismatch guard for the intended desktop
// handoff, not authentication: it never authorizes anything, and ordinary
// web visits without `from=desktop` ignore it.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { z } from "zod";

/** First 16 lowercase hex of SHA-256("conduit-desktop-account:" + account_id). */
const DesktopAccountHintSchema = z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .brand<"DesktopAccountHint">();
export type DesktopAccountHint = z.infer<typeof DesktopAccountHintSchema>;

/** Computes the desktop account hint for an HCB account ID (never put the ID itself in a URL). */
export function computeDesktopAccountHint(
    accountId: string,
): DesktopAccountHint {
    return DesktopAccountHintSchema.parse(
        bytesToHex(
            sha256(utf8ToBytes(`conduit-desktop-account:${accountId}`)),
        ).slice(0, 16),
    );
}

/**
 * A page's desktop handoff: `none` for ordinary web visits (no
 * `from=desktop`), `invalid` when the hint is missing, malformed or any
 * handoff parameter is repeated, else the desktop's account hint.
 */
export type DesktopAccountHandoff =
    | { readonly kind: "none" }
    | { readonly kind: "invalid" }
    | { readonly kind: "desktop"; readonly accountHint: DesktopAccountHint };

/** Route search params as expo-router reports them (repeats become arrays). */
export type DesktopHandoffSearchParams = Readonly<
    Record<string, string | string[] | undefined>
>;

/**
 * Reads `from=desktop&desktop_account=<hint>` from route params. Only
 * `from=desktop` starts a handoff; any other `from` is an ordinary visit.
 */
export function parseDesktopAccountHandoff(
    params: DesktopHandoffSearchParams,
): DesktopAccountHandoff {
    const from = params.from;
    if (from === undefined) return { kind: "none" };
    if (Array.isArray(from)) {
        return from.includes("desktop")
            ? { kind: "invalid" }
            : { kind: "none" };
    }
    if (from !== "desktop") return { kind: "none" };
    const hint = DesktopAccountHintSchema.safeParse(params.desktop_account);
    return hint.success
        ? { kind: "desktop", accountHint: hint.data }
        : { kind: "invalid" };
}

/** True when the browser's signed-in account is the one the desktop handed off. */
export function isDesktopAccountHintMatch(
    accountHint: DesktopAccountHint,
    accountId: string,
): boolean {
    return computeDesktopAccountHint(accountId) === accountHint;
}

/** The handoff route params to keep across sign-in and in-app links (never the account ID). */
export function desktopHandoffRouteParams(accountHint: DesktopAccountHint): {
    readonly from: "desktop";
    readonly desktop_account: DesktopAccountHint;
} {
    return { from: "desktop", desktop_account: accountHint };
}

/**
 * A consequential desktop handoff action (buy, manage, renew, restore,
 * delete) started for a browser account that doesn't match the desktop's
 * hint: the handoff pauses instead.
 */
export class DesktopAccountMismatchError extends Error {
    readonly _tag = "DesktopAccountMismatchError" as const;

    constructor() {
        super("Desktop account hint mismatch at action time");
        this.name = "DesktopAccountMismatchError";
    }
}
