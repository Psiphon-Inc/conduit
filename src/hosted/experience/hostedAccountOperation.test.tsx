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
// useHostedAccountOperations: an operation is current only while its
// screen is mounted, its scope (link/intent) is unchanged and its logical
// session (account and generation) is still the current one.
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    type HostedAccountOperations,
    useHostedAccountOperations,
} from "@/src/hosted/experience/hostedAccountOperation";
import type { HostedSessionOwner } from "@/src/hosted/sessionQueries";

let owner: HostedSessionOwner | null = null;
let operations: HostedAccountOperations | null = null;
let renderer: ReactTestRenderer | null = null;

function Screen({ scopeKey }: { readonly scopeKey: string }) {
    operations = useHostedAccountOperations({
        scopeKey,
        currentSessionOwner: () => owner,
    });
    return null;
}

function mount(scopeKey = "desktop:hint-a") {
    act(() => {
        renderer = create(<Screen scopeKey={scopeKey} />);
    });
}

function begin() {
    const result = operations!.begin("delete_account");
    if (result._tag === "err") throw result.error;
    return result.value;
}

beforeEach(() => {
    owner = { accountId: "acct_synthetic_a", generation: 1 };
});
afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
});

test("captures the account and logical session generation", () => {
    mount();
    expect(begin()).toMatchObject({
        name: "delete_account",
        accountId: "acct_synthetic_a",
        sessionGeneration: 1,
    });
    expect(begin().isCurrent()).toBe(true);
});

test("refuses to begin while signed out", () => {
    owner = null;
    mount();
    expect(operations!.begin("purchase")).toMatchObject({
        _tag: "err",
        error: { _tag: "HostedAccountChangedError" },
    });
});

test("ends on unmount", () => {
    mount();
    const operation = begin();
    act(() => renderer!.unmount());
    renderer = null;
    expect(operation.isCurrent()).toBe(false);
});

test("ends when the scope (link or intent) changes, even back again", () => {
    mount("desktop:hint-a|intent=");
    const operation = begin();
    act(() =>
        renderer!.update(<Screen scopeKey="desktop:hint-a|intent=renew" />),
    );
    expect(operation.isCurrent()).toBe(false);
    act(() => renderer!.update(<Screen scopeKey="desktop:hint-a|intent=" />));
    expect(operation.isCurrent()).toBe(false);
    expect(begin().isCurrent()).toBe(true);
});

test("ends on a new logical session of the same account (A→B→A), at once and after re-render", () => {
    mount();
    const operation = begin();
    owner = { accountId: "acct_synthetic_b", generation: 2 };
    owner = { accountId: "acct_synthetic_a", generation: 3 };
    // Live check, before any re-render.
    expect(operation.isCurrent()).toBe(false);
    act(() => renderer!.update(<Screen scopeKey="desktop:hint-a" />));
    expect(operation.isCurrent()).toBe(false);
    expect(begin()).toMatchObject({ sessionGeneration: 3 });
});

test("ends on sign-out", () => {
    mount();
    const operation = begin();
    owner = null;
    expect(operation.isCurrent()).toBe(false);
});

describe("its intent (page and scope) is independent of the session", () => {
    test("survives the operation's own sign-out and any later session", () => {
        mount();
        const operation = begin();
        owner = null;
        act(() => renderer!.update(<Screen scopeKey="desktop:hint-a" />));
        expect(operation.isCurrent()).toBe(false);
        expect(operation.intent.isLive()).toBe(true);
        owner = { accountId: "acct_synthetic_b", generation: 2 };
        act(() => renderer!.update(<Screen scopeKey="desktop:hint-a" />));
        expect(operation.intent.isLive()).toBe(true);
    });

    test("ends for good when the scope changes, even back to the same value", () => {
        mount("desktop:hint-a");
        const operation = begin();
        owner = null;
        act(() => renderer!.update(<Screen scopeKey="none" />));
        act(() => renderer!.update(<Screen scopeKey="desktop:hint-a" />));
        expect(operation.intent.isLive()).toBe(false);
    });

    test("ends on unmount", () => {
        mount();
        const operation = begin();
        act(() => renderer!.unmount());
        renderer = null;
        expect(operation.intent.isLive()).toBe(false);
    });
});
