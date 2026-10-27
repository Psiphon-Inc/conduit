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
import type { QueryClient } from "@tanstack/react-query";

import {
    MAX_NICKNAME_LENGTH,
    countRunes,
    isValidNickname,
    migrateLegacyNickname,
    normalizeNickname,
} from "@/src/common/precis";
import * as secureStorage from "@/src/common/secureStorage";
import {
    QUERYKEY_CONDUIT_NAME,
    SECURESTORE_CONDUIT_NAME_KEY,
} from "@/src/constants";

// NOTE: This module and src/hosted/aliasCache.ts intentionally share the
// SECURESTORE_CONDUIT_NAME_KEY storage key so that aliases persisted by
// either the local or the hosted flow remain readable by both.
export async function loadCachedAlias(): Promise<string> {
    const alias =
        (await secureStorage.getItemAsync(SECURESTORE_CONDUIT_NAME_KEY)) ?? "";
    const migratedAlias = migrateLegacyNickname(alias);

    if (migratedAlias === alias) {
        return migratedAlias;
    }

    if (migratedAlias === "") {
        await secureStorage.deleteItemAsync(SECURESTORE_CONDUIT_NAME_KEY);
        return "";
    }

    await secureStorage.setItemAsync(
        SECURESTORE_CONDUIT_NAME_KEY,
        migratedAlias,
    );
    return migratedAlias;
}

/**
 * Live Station name field value: in-progress PRECIS normalization (interior
 * whitespace collapsed, ends kept while typing) and at most 32 runes, so the
 * field can never hold a longer name. Final trimming happens on leave.
 */
export function limitStationNameDraft(text: string): string {
    const normalized = normalizeNickname(text, true);
    return countRunes(normalized) <= MAX_NICKNAME_LENGTH
        ? normalized
        : Array.from(normalized).slice(0, MAX_NICKNAME_LENGTH).join("");
}

/**
 * What leaving the Station name page does with the draft. Empty clears the
 * local alias so the “Conduit Station” fallback shows; a signed-in hosted
 * alias cannot be cleared, so empty keeps it. Names PRECIS rejects (too short,
 * protected, disallowed characters) are not written; the page shows why
 * while editing.
 */
export type StationNameEdit =
    | { readonly kind: "unchanged" }
    | { readonly kind: "save"; readonly name: string }
    | { readonly kind: "rejected"; readonly reason: "required" | "invalid" };

export function resolveStationNameEdit({
    draft,
    stored,
    authenticated,
}: {
    readonly draft: string;
    readonly stored: string;
    readonly authenticated: boolean;
}): StationNameEdit {
    const name = normalizeNickname(draft);
    if (name === normalizeNickname(stored)) return { kind: "unchanged" };
    if (name.length === 0)
        return authenticated
            ? { kind: "rejected", reason: "required" }
            : { kind: "save", name: "" };
    if (!isValidNickname(name)) return { kind: "rejected", reason: "invalid" };
    return { kind: "save", name };
}

export interface ConduitAliasPersistence {
    readonly queryClient: QueryClient;
    /** Signed-in hosted owner (also refreshes the hosted alias cache). */
    readonly updateAccountAlias:
        | ((alias: string) => Promise<{ alias: string }>)
        | null;
}

let aliasWrites: Promise<unknown> = Promise.resolve();

/**
 * The single alias writer for the Station name page and the inline editor.
 * Writes are serialized so an earlier save never lands after a later one.
 * The name query updates immediately (rows show the new name on return) and
 * rolls back on failure unless a newer value replaced it. Signed in, the
 * hosted account owns the alias; otherwise SecureStore under the shared key
 * that `src/hosted/aliasCache.ts` also reads. Resolves the persisted alias.
 */
export function persistConduitAlias(
    name: string,
    { queryClient, updateAccountAlias }: ConduitAliasPersistence,
): Promise<string> {
    const previous = queryClient.getQueryData<string>([QUERYKEY_CONDUIT_NAME]);
    queryClient.setQueryData([QUERYKEY_CONDUIT_NAME], name);
    const write = aliasWrites.then(async () => {
        try {
            let alias = name;
            if (updateAccountAlias) {
                alias = (await updateAccountAlias(name)).alias;
            } else {
                await secureStorage.setItemAsync(
                    SECURESTORE_CONDUIT_NAME_KEY,
                    name,
                );
            }
            if (queryClient.getQueryData([QUERYKEY_CONDUIT_NAME]) === name)
                queryClient.setQueryData([QUERYKEY_CONDUIT_NAME], alias);
            return alias;
        } catch (error) {
            if (queryClient.getQueryData([QUERYKEY_CONDUIT_NAME]) === name) {
                if (previous === undefined)
                    void queryClient.invalidateQueries({
                        queryKey: [QUERYKEY_CONDUIT_NAME],
                    });
                else
                    queryClient.setQueryData([QUERYKEY_CONDUIT_NAME], previous);
            }
            throw error;
        }
    });
    aliasWrites = write.catch(() => {});
    return write;
}
