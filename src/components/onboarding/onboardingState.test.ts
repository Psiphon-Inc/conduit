import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import { resolveNotificationsStep } from "@/src/components/onboarding/notificationsStep";
import {
    FIRST_STATION_ON_TOAST_KEY,
    HOME_TOUR_COMPLETION_KEY,
    HOME_TOUR_MAX_AUTO_STARTS,
    ONBOARDING_STATE_KEY,
    acceptPrivacy,
    claimFirstStationOnToast,
    claimHomeTourAutoStart,
    consumeHomeTourAutoStart,
    homeTourAutoStartForSession,
    markHomeTourComplete,
    readOnboardingState,
    resetOnboardingSessionForTests,
} from "@/src/components/onboarding/onboardingState";
import { ASYNCSTORAGE_HAS_ONBOARDED_KEY } from "@/src/constants";

const platform = Platform.OS;
function setPlatform(os: typeof Platform.OS): void {
    Object.defineProperty(Platform, "OS", { configurable: true, value: os });
}

beforeEach(async () => {
    await AsyncStorage.clear();
    resetOnboardingSessionForTests();
    setPlatform("android");
});
afterEach(() => {
    setPlatform(platform);
});

describe("first-launch state", () => {
    it("fresh install: accepting privacy writes the record before hasOnboarded", async () => {
        const setItem = jest.mocked(AsyncStorage.setItem);
        setItem.mockClear();

        await acceptPrivacy(new Date("2026-10-28T10:00:00Z"));

        expect(setItem.mock.calls.map(([key]) => key)).toEqual([
            ONBOARDING_STATE_KEY,
            ASYNCSTORAGE_HAS_ONBOARDED_KEY,
        ]);
        expect(await readOnboardingState()).toEqual({
            privacyAcceptedAt: "2026-10-28T10:00:00.000Z",
            tourAutoStarts: 0,
        });
        expect(await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)).toBe(
            "true",
        );
    });

    it("killed after the record but before hasOnboarded: Accept again keeps the record", async () => {
        await AsyncStorage.setItem(
            ONBOARDING_STATE_KEY,
            JSON.stringify({
                privacyAcceptedAt: "2026-10-27T10:00:00.000Z",
                tourAutoStarts: 1,
            }),
        );
        await acceptPrivacy(new Date("2026-10-28T10:00:00Z"));
        expect(await readOnboardingState()).toEqual({
            privacyAcceptedAt: "2026-10-27T10:00:00.000Z",
            tourAutoStarts: 1,
        });
    });

    it("upgraded user (hasOnboarded from an older version) never gets the tour or the toast", async () => {
        await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
        expect(await claimHomeTourAutoStart()).toBe(false);
        expect(await claimFirstStationOnToast()).toBe(false);
        expect(await AsyncStorage.getItem(FIRST_STATION_ON_TOAST_KEY)).toBe(
            null,
        );
    });

    it("starts the tour after onboarding, resumes it once after an interruption, then stops", async () => {
        await acceptPrivacy();
        expect(await claimHomeTourAutoStart()).toBe(true);
        // Killed during the tour: one resume on the next launch, at step 1.
        expect(await claimHomeTourAutoStart()).toBe(true);
        expect((await readOnboardingState())?.tourAutoStarts).toBe(
            HOME_TOUR_MAX_AUTO_STARTS,
        );
        expect(await claimHomeTourAutoStart()).toBe(false);
    });

    it("Done or Skip ends automatic starts for good", async () => {
        await acceptPrivacy();
        await markHomeTourComplete();
        expect(await AsyncStorage.getItem(HOME_TOUR_COMPLETION_KEY)).toBe(
            "complete",
        );
        expect(await claimHomeTourAutoStart()).toBe(false);
    });

    it("never starts by itself on web", async () => {
        setPlatform("web");
        await acceptPrivacy();
        expect(await claimHomeTourAutoStart()).toBe(false);
    });

    it("storage failure surfaces as an error (callers then don't start)", async () => {
        jest.mocked(AsyncStorage.getItem)
            .mockRejectedValueOnce(new Error("unavailable"))
            .mockRejectedValueOnce(new Error("unavailable"));
        await expect(claimHomeTourAutoStart()).rejects.toThrow("unavailable");
    });

    it("an unreadable record counts as absent", async () => {
        await AsyncStorage.setItem(ONBOARDING_STATE_KEY, "{not json");
        expect(await readOnboardingState()).toBe(null);
    });

    it("claims the automatic start once per session and not again after it ran", async () => {
        await acceptPrivacy();
        const first = homeTourAutoStartForSession();
        expect(homeTourAutoStartForSession()).toBe(first);
        expect(await first).toBe(true);
        expect((await readOnboardingState())?.tourAutoStarts).toBe(1);
        consumeHomeTourAutoStart();
        expect(await homeTourAutoStartForSession()).toBe(false);
    });

    it("shows the first-on toast once, only after the new onboarding", async () => {
        await acceptPrivacy();
        expect(await claimFirstStationOnToast()).toBe(true);
        expect(await claimFirstStationOnToast()).toBe(false);
    });

    it("still confirms the first start when the toast flag can't be written", async () => {
        await acceptPrivacy();
        jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(
            new Error("disk full"),
        );
        expect(await claimFirstStationOnToast()).toBe(true);
    });
});

describe("Stay up to date", () => {
    it("is skipped when notifications are already allowed (or need no prompt)", () => {
        expect(resolveNotificationsStep("GRANTED")).toBe("skip");
    });
    it("asks from the button when the system can ask, or when unknown", () => {
        expect(resolveNotificationsStep("NOT_GRANTED_CAN_ASK")).toBe("ask");
        expect(resolveNotificationsStep(undefined)).toBe("ask");
    });
    it("opens the app's settings when the system can't ask again", () => {
        expect(resolveNotificationsStep("NOT_GRANTED_CANT_ASK")).toBe(
            "settings",
        );
    });
});
