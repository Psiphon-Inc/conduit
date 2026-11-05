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

// Records when the world map module (its shapes and lookup tables) is
// evaluated.
const mockMapModuleLoads: string[] = [];
jest.mock("@/src/components/dashboard/DashboardRegionalBreakdown", () => {
    mockMapModuleLoads.push("loaded");
    return { RegionalBreakdownPanel: () => null };
});
// Keep expo-notifications (imported by `@/src/hooks`) out of this unit test.
jest.mock("@/src/hooks", () => ({ useReducedMotionPreference: () => true }));

test("loading the Dashboard content does not load the world map module", () => {
    jest.isolateModules(() => {
        require("@/src/components/dashboard/DashboardContent");
    });
    expect(mockMapModuleLoads).toEqual([]);
});
