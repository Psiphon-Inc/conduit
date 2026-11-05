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
import {
    type RyveModalLayout,
    type RyveModalState,
    ryveModalLayout,
} from "@/src/components/ryve/RyveHandoffModals";

const LINK = "network.ryve.app://(app)/conduits?claim=fixture";
const claim = (
    installed: boolean | null,
): Extract<RyveModalState, { kind: "claim" }> => ({
    kind: "claim",
    link: LINK,
    installed,
});
const GET = { kind: "get" } as const;

const layout = (
    title: RyveModalLayout["title"],
    body: RyveModalLayout["body"],
    open: RyveModalLayout["open"],
    store: RyveModalLayout["store"],
    storePrompt: boolean,
    qr: RyveModalLayout["qr"],
    qrAfterActions = false,
): RyveModalLayout => ({
    title,
    body,
    open,
    store,
    storePrompt,
    qr,
    qrAfterActions,
});

describe("ryveModalLayout", () => {
    test.each([
        [
            "Android, Ryve installed",
            claim(true),
            layout("explainer", "explainer", "claim", null, false, "hidden"),
        ],
        [
            "Android, Ryve absent",
            claim(false),
            layout("get", "get", null, "primary", false, "hidden"),
        ],
        [
            "iOS, a hosted claim",
            claim(null),
            layout(
                "explainer",
                "explainer",
                "claim",
                "secondary",
                false,
                "hidden",
            ),
        ],
        [
            "iOS, nothing to claim",
            GET,
            layout("get", "get", null, "primary", false, null),
        ],
    ] as const)("native is unchanged: %s", (_name, state, expected) => {
        expect(ryveModalLayout(state, null, true)).toEqual(expected);
        expect(ryveModalLayout(state, null, false)).toEqual(expected);
    });

    test.each([
        [
            "phone, a claim: Open in Ryve, then Don’t have Ryve? Get Ryve ↗, then the QR",
            claim(null),
            "mobile",
            true,
            layout(
                "explainer",
                "explainer",
                "claim",
                "secondary",
                true,
                "hidden",
                true,
            ),
        ],
        [
            "phone, nothing to claim: Open Ryve, then Don’t have Ryve? Get Ryve ↗",
            GET,
            "mobile",
            true,
            layout("explainer", "explainer", "app", "secondary", true, null),
        ],
        [
            "desktop, a claim: the QR shown from the start, then Don’t have Ryve? Get Ryve ↗",
            claim(null),
            "desktop",
            true,
            layout("explainer", "get", null, "secondary", true, "shown"),
        ],
        [
            "desktop, a claim without a legible QR: Open in Ryve as the message says",
            claim(null),
            "desktop",
            false,
            layout(
                "explainer",
                "explainer",
                "claim",
                "secondary",
                true,
                "hidden",
            ),
        ],
        [
            "desktop, nothing to claim: Get Ryve ↗",
            GET,
            "desktop",
            true,
            layout("explainer", "get", null, "primary", false, null),
        ],
    ] as const)("web %s", (_name, state, device, qrFits, expected) => {
        expect(ryveModalLayout(state, device, qrFits)).toEqual(expected);
    });

    test("web never shows the Get Ryve title (install is not detectable)", () => {
        for (const device of ["mobile", "desktop"] as const)
            for (const state of [claim(null), GET])
                for (const qrFits of [true, false])
                    expect(ryveModalLayout(state, device, qrFits).title).toBe(
                        "explainer",
                    );
    });
});
