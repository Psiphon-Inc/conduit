#!/usr/bin/env node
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
/**
 * Mint and clean up disposable dev Clerk users and single-use sign-in tokens
 * (tickets) for Maestro Cloud E2E runs against staff-restricted dev HCB.
 *
 * Usage:
 *   node scripts/e2e-clerk-tickets.mjs mint \
 *     --slots current_account,classic_dark_account,purchase \
 *     --prefix conduite2e \
 *     --expires-in 10800 \
 *     --state-file /path/to/state.json \
 *     --out-file /path/to/tickets.json
 *
 *   node scripts/e2e-clerk-tickets.mjs cleanup \
 *     --state-file /path/to/state.json
 *
 * Environment:
 *   CONDUIT_E2E_CLERK_SECRET_KEY (or E2E_CLERK_SECRET_KEY):
 *     Dev Clerk backend secret key. Must start with `sk_test_`.
 *   CONDUIT_E2E_CLERK_EMAIL_DOMAIN (or E2E_CLERK_EMAIL_DOMAIN):
 *     Canonical lowercase email domain for disposable users (required for mint).
 *   CONDUIT_E2E_CLERK_API_BASE_URL (optional):
 *     Defaults to https://api.clerk.com. Plain http is allowed only for loopback
 *     hosts in automated tests.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_API_BASE_URL = "https://api.clerk.com";
const DEFAULT_EXPIRES_IN_SECONDS = 10_800;
const MAX_EXPIRES_IN_SECONDS = 86_400;
const REQUEST_TIMEOUT_MS = 20_000;
const DOMAIN_PATTERN =
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SLOT_PATTERN = /^[a-z0-9_]+$/i;

function fail(message) {
    process.stderr.write(`e2e-clerk-tickets: ${message}\n`);
    process.exit(1);
}

function parseArgs(argv) {
    const command = argv[0];
    if (command !== "mint" && command !== "cleanup") {
        fail("expected subcommand 'mint' or 'cleanup'");
    }
    const opts = { command };
    for (let i = 1; i < argv.length; i += 1) {
        const arg = argv[i];
        const next = () => {
            if (i + 1 >= argv.length) {
                fail(`missing value for ${arg}`);
            }
            i += 1;
            return argv[i];
        };
        if (arg === "--slots") {
            opts.slots = next()
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
        } else if (arg === "--prefix") {
            opts.prefix = next();
        } else if (arg === "--expires-in") {
            opts.expiresIn = next();
        } else if (arg === "--state-file") {
            opts.stateFile = next();
        } else if (arg === "--out-file") {
            opts.outFile = next();
        } else {
            fail(`unknown argument: ${arg}`);
        }
    }
    return opts;
}

function readSecretKey() {
    const key = (
        process.env.CONDUIT_E2E_CLERK_SECRET_KEY ||
        process.env.E2E_CLERK_SECRET_KEY ||
        ""
    ).trim();
    if (!key) {
        fail(
            "missing CONDUIT_E2E_CLERK_SECRET_KEY (or E2E_CLERK_SECRET_KEY)",
        );
    }
    // Fail closed so E2E tooling can never target a live Clerk instance.
    if (!key.startsWith("sk_test_")) {
        fail("Clerk secret key must be a development key (sk_test_...)");
    }
    return key;
}

function readEmailDomain() {
    const domain = (
        process.env.CONDUIT_E2E_CLERK_EMAIL_DOMAIN ||
        process.env.E2E_CLERK_EMAIL_DOMAIN ||
        ""
    )
        .trim()
        .toLowerCase();
    if (!DOMAIN_PATTERN.test(domain)) {
        fail(
            "CONDUIT_E2E_CLERK_EMAIL_DOMAIN must be a canonical lowercase email domain",
        );
    }
    return domain;
}

function readApiBaseUrl() {
    const raw = (
        process.env.CONDUIT_E2E_CLERK_API_BASE_URL || DEFAULT_API_BASE_URL
    ).trim();
    let parsed;
    try {
        parsed = new URL(raw);
    } catch {
        fail("CONDUIT_E2E_CLERK_API_BASE_URL is not a valid URL");
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
        fail(
            "CONDUIT_E2E_CLERK_API_BASE_URL must not contain credentials, query, or fragment",
        );
    }
    if (parsed.protocol === "https:") {
        return raw.replace(/\/+$/, "");
    }
    const host = parsed.hostname.toLowerCase();
    const isLoopback =
        host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    if (parsed.protocol === "http:" && isLoopback) {
        return raw.replace(/\/+$/, "");
    }
    fail(
        "CONDUIT_E2E_CLERK_API_BASE_URL must use https (http is allowed only for loopback)",
    );
}

function sanitizePrefix(raw) {
    const cleaned = (raw || "conduite2e")
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 24);
    const base = cleaned || "conduite2e";
    if (base.includes("clerk_test") || base.includes("clerk-test")) {
        return "conduite2e";
    }
    return base;
}

function writePrivateJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(data)}\n`, { mode: 0o600 });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, filePath);
}

async function clerkRequest(apiBaseUrl, secretKey, method, apiPath, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const init = {
            method,
            headers: {
                Authorization: `Bearer ${secretKey}`,
                Accept: "application/json",
                ...(body !== undefined
                    ? { "Content-Type": "application/json" }
                    : {}),
            },
            signal: controller.signal,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        };
        const response = await fetch(`${apiBaseUrl}${apiPath}`, init);
        const text = await response.text();
        let json = null;
        if (text) {
            try {
                json = JSON.parse(text);
            } catch {
                json = null;
            }
        }
        return { status: response.status, ok: response.ok, json };
    } finally {
        clearTimeout(timer);
    }
}

async function runMint(opts) {
    const secretKey = readSecretKey();
    const emailDomain = readEmailDomain();
    const apiBaseUrl = readApiBaseUrl();

    if (!opts.stateFile) fail("mint requires --state-file");
    if (!opts.outFile) fail("mint requires --out-file");
    if (!opts.slots || opts.slots.length === 0) {
        fail("mint requires at least one slot via --slots");
    }
    const seenSlots = new Set();
    for (const slot of opts.slots) {
        if (!SLOT_PATTERN.test(slot)) {
            fail(`invalid slot name: ${slot}`);
        }
        if (seenSlots.has(slot)) {
            fail(`duplicate slot name: ${slot}`);
        }
        seenSlots.add(slot);
    }

    let expiresIn = DEFAULT_EXPIRES_IN_SECONDS;
    if (opts.expiresIn !== undefined) {
        if (!/^[1-9]\d*$/.test(opts.expiresIn)) {
            fail(`--expires-in must be a positive integer, got: ${opts.expiresIn}`);
        }
        expiresIn = Number(opts.expiresIn);
        if (expiresIn > MAX_EXPIRES_IN_SECONDS) {
            fail(`--expires-in must be at most ${MAX_EXPIRES_IN_SECONDS}`);
        }
    }

    const prefix = sanitizePrefix(opts.prefix);
    const state = { users: [] };
    const tickets = { slots: {} };

    // Persist state immediately after every user creation so a partial failure
    // still leaves enough information for cleanup to revoke and delete every
    // user already created.
    writePrivateJson(opts.stateFile, state);

    for (const slot of opts.slots) {
        const slotSlug = slot
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "")
            .slice(0, 16);
        const suffix = crypto.randomBytes(6).toString("hex");
        const email = `${prefix}-${slotSlug}-${suffix}@${emailDomain}`;

        const userResp = await clerkRequest(
            apiBaseUrl,
            secretKey,
            "POST",
            "/v1/users",
            {
                email_address: [email],
                skip_password_requirement: true,
            },
        );
        const userId =
            userResp.ok && typeof userResp.json?.id === "string"
                ? userResp.json.id
                : null;
        if (!userId) {
            fail(
                `failed to create Clerk user for slot '${slot}' (status ${userResp.status})`,
            );
        }

        const record = { slot, userId, tokenId: null };
        state.users.push(record);
        writePrivateJson(opts.stateFile, state);

        const tokenResp = await clerkRequest(
            apiBaseUrl,
            secretKey,
            "POST",
            "/v1/sign_in_tokens",
            {
                user_id: userId,
                expires_in_seconds: expiresIn,
            },
        );
        const token =
            tokenResp.ok && typeof tokenResp.json?.token === "string"
                ? tokenResp.json.token
                : null;
        if (!token) {
            fail(
                `failed to mint sign-in token for slot '${slot}' (status ${tokenResp.status})`,
            );
        }
        record.tokenId =
            typeof tokenResp.json?.id === "string" ? tokenResp.json.id : null;
        writePrivateJson(opts.stateFile, state);
        tickets.slots[slot] = token;
    }

    writePrivateJson(opts.outFile, tickets);
}

async function runCleanup(opts) {
    if (!opts.stateFile) fail("cleanup requires --state-file");
    if (!fs.existsSync(opts.stateFile)) {
        return;
    }

    const secretKey = readSecretKey();
    const apiBaseUrl = readApiBaseUrl();

    let state;
    try {
        state = JSON.parse(fs.readFileSync(opts.stateFile, "utf8"));
    } catch {
        fail("unable to parse state file for cleanup");
    }

    const users = Array.isArray(state?.users) ? state.users : [];
    let failures = 0;

    for (const entry of users) {
        const tokenId =
            typeof entry?.tokenId === "string" ? entry.tokenId : null;
        const userId = typeof entry?.userId === "string" ? entry.userId : null;

        if (tokenId) {
            try {
                const revokeResp = await clerkRequest(
                    apiBaseUrl,
                    secretKey,
                    "POST",
                    `/v1/sign_in_tokens/${encodeURIComponent(tokenId)}/revoke`,
                );
                // 400/404 are expected when the single-use ticket was already
                // consumed, revoked, or expired.
                if (
                    !revokeResp.ok &&
                    revokeResp.status !== 400 &&
                    revokeResp.status !== 404
                ) {
                    failures += 1;
                    process.stderr.write(
                        `e2e-clerk-tickets: revoke token failed for slot '${entry?.slot ?? "unknown"}' (status ${revokeResp.status})\n`,
                    );
                }
            } catch {
                failures += 1;
                process.stderr.write(
                    `e2e-clerk-tickets: revoke token request errored for slot '${entry?.slot ?? "unknown"}'\n`,
                );
            }
        }

        if (userId) {
            try {
                const deleteResp = await clerkRequest(
                    apiBaseUrl,
                    secretKey,
                    "DELETE",
                    `/v1/users/${encodeURIComponent(userId)}`,
                );
                // 404 is expected when the Maestro flow already deleted the
                // account via HCB.
                if (!deleteResp.ok && deleteResp.status !== 404) {
                    failures += 1;
                    process.stderr.write(
                        `e2e-clerk-tickets: delete user failed for slot '${entry?.slot ?? "unknown"}' (status ${deleteResp.status})\n`,
                    );
                }
            } catch {
                failures += 1;
                process.stderr.write(
                    `e2e-clerk-tickets: delete user request errored for slot '${entry?.slot ?? "unknown"}'\n`,
                );
            }
        }
    }

    try {
        fs.unlinkSync(opts.stateFile);
    } catch {}

    if (failures > 0) {
        fail(`cleanup completed with ${failures} error(s)`);
    }
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.command === "mint") {
        await runMint(opts);
    } else {
        await runCleanup(opts);
    }
}

main().catch((error) => {
    const message =
        error instanceof Error ? error.message : "unexpected failure";
    fail(message);
});
