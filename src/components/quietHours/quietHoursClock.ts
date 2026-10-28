import { useCalendars, useLocales } from "expo-localization";
import React from "react";

import { parseTimeOfDay } from "@/src/inproxy/reducedUsageTime";

/** How the device writes a time of day: its locale and 12/24-hour setting. */
export interface QuietHoursClock {
    readonly locale: string;
    /** `true` for a 12-hour clock (“10:00 PM”), `false` for 24-hour (“22:00”). */
    readonly hour12: boolean;
}

/**
 * The device clock format, re-read when the system locale/calendar settings
 * change (`expo-localization` hooks). A missing 24-hour preference follows
 * the locale's own default.
 */
export function useQuietHoursClock(): QuietHoursClock {
    const [locale] = useLocales();
    const [calendar] = useCalendars();
    const languageTag = locale?.languageTag ?? "en-US";
    const uses24hourClock = calendar?.uses24hourClock ?? null;
    return React.useMemo(
        () => ({
            locale: languageTag,
            hour12:
                uses24hourClock === null
                    ? localeUsesHour12(languageTag)
                    : !uses24hourClock,
        }),
        [languageTag, uses24hourClock],
    );
}

function localeUsesHour12(locale: string): boolean {
    try {
        return (
            new Intl.DateTimeFormat(locale, {
                hour: "numeric",
            }).resolvedOptions().hour12 ?? false
        );
    } catch {
        return false;
    }
}

/** Plain-digit format when `Intl` rejects the locale (exported for tests). */
export function fallbackFormat(minutes: number, hour12: boolean): string {
    const hours = Math.floor(minutes / 60);
    const rest = `${minutes % 60}`.padStart(2, "0");
    if (!hour12) return `${`${hours}`.padStart(2, "0")}:${rest}`;
    const display = hours % 12 === 0 ? 12 : hours % 12;
    return `${display}:${rest} ${hours < 12 ? "AM" : "PM"}`;
}

/**
 * A local wall-clock `HH:MM` in the device's locale and 12/24-hour format
 * (“22:00”, “10:00 PM”, “२२:००”). The value is formatted as a fixed time of
 * day (UTC zone over a fixed date), so no daylight-saving arithmetic leaks
 * into display. Falls back to plain digits if `Intl` rejects the locale.
 */
export function formatQuietHoursTime(
    localTime: string,
    clock: QuietHoursClock,
): string {
    const minutes = parseTimeOfDay(localTime);
    if (minutes === null) return localTime;
    try {
        // `hourCycle`, not `hour12`: `hour12: false` lets some engines pick
        // `h24` (“24:00”) and `hour12: true` may pick `h11` (“0:05 AM”).
        return new Intl.DateTimeFormat(clock.locale, {
            hour: "numeric",
            minute: "2-digit",
            hourCycle: clock.hour12 ? "h12" : "h23",
            timeZone: "UTC",
        }).format(
            new Date(
                Date.UTC(2000, 0, 1, Math.floor(minutes / 60), minutes % 60),
            ),
        );
    } catch {
        return fallbackFormat(minutes, clock.hour12);
    }
}
