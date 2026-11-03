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
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { z } from "zod";

import {
    ASYNCSTORAGE_HAS_ONBOARDED_KEY,
    ASYNCSTORAGE_STORAGE_VERSION_KEY,
} from "@/src/constants";

/**
 * First-launch state.
 *
 * - `ONBOARDING_STATE_KEY` is the record the Home tour counts its automatic
 *   starts in. Two kinds of install have one:
 *   - installs that went through the first-launch pages (privacy accepted in
 *     this version or later): `privacyAcceptedAt`;
 *   - installs onboarded by an earlier version, which the storage migration
 *     to version 4 finds with `hasOnboarded` but no record
 *     (`recordEarlierInstallOnboarding`): `earlierInstallMigratedAt`. They get
 *     the tour once (same start and resume rules) but not the first-launch
 *     pages or the first-on toast.
 *   Without a record there is no automatic tour and no toast.
 * - `HOME_TOUR_COMPLETION_KEY` is written when the tour ends by Done or
 *   Skip (Back/Escape skip), never by a watchdog stand-down.
 * - `FIRST_STATION_ON_TOAST_KEY` is written when the one-time “Your station
 *   is on” toast shows. Separate from tour completion.
 */
export const ONBOARDING_STATE_KEY = "conduit/onboarding:v1";
export const HOME_TOUR_COMPLETION_KEY = "conduit/home-tour:v1";
export const FIRST_STATION_ON_TOAST_KEY = "conduit/first-station-on-toast:v1";

const HOME_TOUR_COMPLETE = "complete";
const FIRST_STATION_ON_TOAST_SHOWN = "shown";

/**
 * Automatic tour presentations per install: the first one after Stay up to
 * date (for an earlier install, on its first launch of this version), plus
 * one resume on a later launch if the app was closed before the tour ended
 * (Done/Skip). After that it only runs at the end of a More Info replay of
 * the first-launch pages (`homeTourReplay.ts`).
 */
export const HOME_TOUR_MAX_AUTO_STARTS = 2;

const OnboardingStateSchema = z
    .object({
        /** Accept and continue on Your privacy (first launch). */
        privacyAcceptedAt: z.string().optional(),
        /**
         * Set instead of `privacyAcceptedAt` by the storage migration for an
         * install that an earlier version had already onboarded.
         */
        earlierInstallMigratedAt: z.string().optional(),
        tourAutoStarts: z.number().int().min(0),
    })
    .refine(
        (state) =>
            state.privacyAcceptedAt !== undefined ||
            state.earlierInstallMigratedAt !== undefined,
    );

export type OnboardingState = z.infer<typeof OnboardingStateSchema>;

/**
 * The onboarding record, or null (never onboarded, or onboarded by an earlier
 * version and not migrated).
 */
export async function readOnboardingState(): Promise<OnboardingState | null> {
    const raw = await AsyncStorage.getItem(ONBOARDING_STATE_KEY);
    if (raw === null) return null;
    try {
        const parsed = OnboardingStateSchema.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

/**
 * Accept and continue on Your privacy. Writes the onboarding record first
 * and `hasOnboarded` last: killed in between, the next launch routes to Your
 * privacy again (`src/app/index.tsx` reads only `hasOnboarded`); once both
 * exist, later launches go to Home, where the tour resumes. An existing
 * record (accepted before, killed before `hasOnboarded`) is kept as is.
 *
 * `hasOnboarded` keeps its meaning for `personalCompartmentId.ts` (evidence
 * of an earlier run): the onboarding screen settles the first start's local
 * pairing ID before calling this, so a fresh install's ID is never counted
 * as used.
 */
export async function acceptPrivacy(now: Date = new Date()): Promise<void> {
    const existing = await readOnboardingState().catch(() => null);
    if (!existing) {
        await AsyncStorage.setItem(
            ONBOARDING_STATE_KEY,
            JSON.stringify({
                privacyAcceptedAt: now.toISOString(),
                tourAutoStarts: 0,
            } satisfies OnboardingState),
        );
    }
    await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
}

/**
 * Storage migration 3 → 4: an install that an earlier version onboarded
 * (`hasOnboarded` set, no record) gets a record without `privacyAcceptedAt`,
 * so Home offers it the tour once and nothing else from the first launch.
 *
 * Runs once, when the storage version crosses 4, so the decision rests on
 * the state the earlier version left behind and is never revisited: a fresh
 * install runs it before `hasOnboarded` exists, an install onboarded by this
 * version already has its record, and a record that is later lost or
 * unreadable is not mistaken for an earlier install. An existing record,
 * even an unreadable one, is never overwritten. Returns whether it wrote.
 */
export async function recordEarlierInstallOnboarding(
    now: Date = new Date(),
): Promise<boolean> {
    const [hasOnboarded, raw] = await Promise.all([
        AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY),
        AsyncStorage.getItem(ONBOARDING_STATE_KEY),
    ]);
    if (hasOnboarded === null || raw !== null) return false;
    await AsyncStorage.setItem(
        ONBOARDING_STATE_KEY,
        JSON.stringify({
            earlierInstallMigratedAt: now.toISOString(),
            tourAutoStarts: 0,
        } satisfies OnboardingState),
    );
    return true;
}

/**
 * Whether Home should start the tour on its own now, counting the start.
 * Native only (web never had onboarding). False without a record, after
 * Done/Skip, and once the automatic starts are used up. The start is counted
 * before the tour shows, so a count that can't be written means no tour
 * (never a tour on every launch). Throws on storage failure; callers treat
 * that as “don't start”.
 */
export async function claimHomeTourAutoStart(): Promise<boolean> {
    if (Platform.OS === "web") return false;
    const [state, completion] = await Promise.all([
        readOnboardingState(),
        AsyncStorage.getItem(HOME_TOUR_COMPLETION_KEY),
    ]);
    if (
        state === null ||
        completion === HOME_TOUR_COMPLETE ||
        state.tourAutoStarts >= HOME_TOUR_MAX_AUTO_STARTS
    )
        return false;
    await AsyncStorage.setItem(
        ONBOARDING_STATE_KEY,
        JSON.stringify({
            ...state,
            tourAutoStarts: state.tourAutoStarts + 1,
        } satisfies OnboardingState),
    );
    return true;
}

export async function markHomeTourComplete(): Promise<void> {
    await AsyncStorage.setItem(HOME_TOUR_COMPLETION_KEY, HOME_TOUR_COMPLETE);
}

// One automatic decision per app session: Home may re-enable the tour (it
// loses and regains focus), but the stored start count is claimed once, and
// once a session's tour has ended it does not start again by itself.
let sessionAutoStart: Promise<boolean> | null = null;
let sessionAutoStartConsumed = false;

/** Memoized `claimHomeTourAutoStart` for this app session. */
export function homeTourAutoStartForSession(): Promise<boolean> {
    if (sessionAutoStartConsumed) return Promise.resolve(false);
    sessionAutoStart ??= claimHomeTourAutoStart();
    return sessionAutoStart;
}

/** The session's automatic tour ran (or stood down): don't offer it again. */
export function consumeHomeTourAutoStart(): void {
    sessionAutoStartConsumed = true;
}

/**
 * Whether to show the one-time first-on toast now, recording it. Only for
 * installs that went through the first-launch pages (not for earlier
 * installs, which already know the switch); false once shown. A failed write
 * still shows it (once per session, by the caller), so a broken storage
 * never hides the confirmation — it may then show again on a later launch.
 */
export async function claimFirstStationOnToast(): Promise<boolean> {
    const [state, shown] = await Promise.all([
        readOnboardingState(),
        AsyncStorage.getItem(FIRST_STATION_ON_TOAST_KEY),
    ]);
    if (
        state?.privacyAcceptedAt === undefined ||
        shown === FIRST_STATION_ON_TOAST_SHOWN
    )
        return false;
    await AsyncStorage.setItem(
        FIRST_STATION_ON_TOAST_KEY,
        FIRST_STATION_ON_TOAST_SHOWN,
    ).catch(() => undefined);
    return true;
}

/**
 * E2E builds only (`E2EEarlierInstallSeed`): put back what an earlier
 * version leaves in storage — storage version 3, `hasOnboarded`, none of
 * this version's first-launch keys — so the next launch takes the upgrade
 * path (`recordEarlierInstallOnboarding`) without installing that version.
 */
export async function seedEarlierInstallForE2E(): Promise<void> {
    await AsyncStorage.multiRemove([
        ONBOARDING_STATE_KEY,
        HOME_TOUR_COMPLETION_KEY,
        FIRST_STATION_ON_TOAST_KEY,
    ]);
    await AsyncStorage.setItem(ASYNCSTORAGE_STORAGE_VERSION_KEY, "3");
    await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
}

/** Test-only: forget this session's automatic decision. */
export function resetOnboardingSessionForTests(): void {
    sessionAutoStart = null;
    sessionAutoStartConsumed = false;
}
