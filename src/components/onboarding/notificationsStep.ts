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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
/** `useNotificationsPermissions` states (src/hooks.tsx). */
export type NotificationPermissionStatus =
    | "GRANTED"
    | "NOT_GRANTED_CAN_ASK"
    | "NOT_GRANTED_CANT_ASK";

/**
 * What Stay up to date does for the current permission: `skip` the page when
 * notifications are already allowed (Android 12 and older never need a
 * runtime prompt and report granted), `ask` the system from the button, or
 * open the app's `settings` when the system can't ask again. An unknown
 * status (the check failed) shows the page and asks.
 */
export function resolveNotificationsStep(
    status: NotificationPermissionStatus | undefined,
): "skip" | "ask" | "settings" {
    if (status === "GRANTED") return "skip";
    if (status === "NOT_GRANTED_CANT_ASK") return "settings";
    return "ask";
}
