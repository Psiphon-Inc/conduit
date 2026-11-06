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
/**
 * Highlight target ids of the Home tour. The views register
 * themselves with `useHighlightTarget` (no wrappers): the main orb in
 * `HomeOrbs`, the LIVE/OFF pill in `StationSwitch`, the This Device card in
 * `StationCard` (for `ThisDeviceCard`) and the floating nav in
 * `FloatingBottomNav`. Each reports its use with
 * `useHighlightTargetActivation`, which moves the tour on.
 */
export const HOME_TOUR_TARGET_IDS = {
    orb: "home.orb",
    stationSwitch: "home.station-switch",
    thisDevice: "home.this-device",
    nav: "app.bottom-nav",
} as const;
