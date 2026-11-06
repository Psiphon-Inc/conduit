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
import React from "react";
import { Platform } from "react-native";

const DESKTOP_PAGE_META = [
    { name: "robots", content: "noindex, nofollow" },
    { name: "referrer", content: "no-referrer" },
] as const;

/**
 * Marks a desktop sign-in page `noindex` and `no-referrer` while it is
 * mounted (web only): its URL carries a PKCE challenge and state, and the
 * page must never be indexed or leak its URL as a referrer. Adds no script.
 */
export function useDesktopPagePrivacyMeta(): void {
    React.useEffect(() => {
        if (Platform.OS !== "web" || typeof document === "undefined") return;
        const added = DESKTOP_PAGE_META.map(({ name, content }) => {
            const meta = document.createElement("meta");
            meta.setAttribute("name", name);
            meta.setAttribute("content", content);
            meta.setAttribute("data-desktop-page-privacy", "true");
            document.head.appendChild(meta);
            return meta;
        });
        return () => {
            for (const meta of added) meta.remove();
        };
    }, []);
}
