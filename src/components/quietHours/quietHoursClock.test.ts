import {
    fallbackFormat,
    formatQuietHoursTime,
} from "@/src/components/quietHours/quietHoursClock";

// Intl separates the time and the day period with U+202F on newer ICU.
const plain = (value: string) => value.replace(/[\u202f\u00a0]/g, " ");

describe("formatQuietHoursTime", () => {
    const h23 = { locale: "en-US", hour12: false };
    const h12 = { locale: "en-US", hour12: true };

    test("24-hour clock: midnight is 00:00 (never 24:00), noon is 12:xx", () => {
        expect(formatQuietHoursTime("00:00", h23)).toBe("00:00");
        expect(formatQuietHoursTime("00:30", h23)).toBe("00:30");
        expect(formatQuietHoursTime("12:05", h23)).toBe("12:05");
        expect(formatQuietHoursTime("22:00", h23)).toBe("22:00");
    });

    test("12-hour clock: midnight is 12:00 AM (never 0:00), noon is 12:xx PM", () => {
        expect(plain(formatQuietHoursTime("00:00", h12))).toBe("12:00 AM");
        expect(plain(formatQuietHoursTime("12:00", h12))).toBe("12:00 PM");
        expect(plain(formatQuietHoursTime("12:59", h12))).toBe("12:59 PM");
        expect(plain(formatQuietHoursTime("22:00", h12))).toBe("10:00 PM");
    });

    test("non-Latin digits follow the locale", () => {
        expect(
            formatQuietHoursTime("22:05", { locale: "mr", hour12: false }),
        ).toBe("२२:०५");
        expect(
            formatQuietHoursTime("00:00", { locale: "mr", hour12: false }),
        ).toBe("०:००");
        expect(
            plain(
                formatQuietHoursTime("12:05", {
                    locale: "ar-u-nu-arab",
                    hour12: true,
                }),
            ),
        ).toBe("١٢:٠٥ م");
    });

    test("malformed input is returned unchanged", () => {
        expect(
            formatQuietHoursTime("7:00", { locale: "en-US", hour12: false }),
        ).toBe("7:00");
    });

    test("an invalid locale falls back to plain digits in either clock", () => {
        expect(
            formatQuietHoursTime("00:05", {
                locale: "not a locale!",
                hour12: false,
            }),
        ).toBe("00:05");
        expect(
            formatQuietHoursTime("12:05", {
                locale: "not a locale!",
                hour12: true,
            }),
        ).toBe("12:05 PM");
    });
});

test("fallbackFormat covers midnight and noon in both clocks", () => {
    expect(fallbackFormat(0, false)).toBe("00:00");
    expect(fallbackFormat(0, true)).toBe("12:00 AM");
    expect(fallbackFormat(12 * 60, true)).toBe("12:00 PM");
    expect(fallbackFormat(12 * 60 + 7, false)).toBe("12:07");
    expect(fallbackFormat(23 * 60 + 59, true)).toBe("11:59 PM");
});
