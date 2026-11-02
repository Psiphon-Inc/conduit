import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Platform } from "react-native";

/** A local wall-clock time of day. */
export interface TimeOfDayPick {
    readonly hours: number;
    readonly minutes: number;
}

export interface TimePickerRequest {
    readonly initial: TimeOfDayPick;
    readonly is24Hour: boolean;
}

/**
 * Opens a time picker and resolves the chosen local time, or `null` when the
 * user dismisses it. The page receives this as a prop so the visual lab can
 * stand in for the system dialog; the app always uses the system picker.
 */
export type QuietHoursTimePicker = (
    request: TimePickerRequest,
) => Promise<TimeOfDayPick | null>;

/**
 * Android's system time picker dialog (`android.app.TimePickerDialog` via
 * `@react-native-community/datetimepicker`, default design, minute
 * precision, device 12/24-hour format). Not a JS imitation of a system sheet.
 * Other native platforms have no local station, so they resolve `null`.
 */
export const openSystemTimePicker: QuietHoursTimePicker = (request) =>
    new Promise((resolve) => {
        if (Platform.OS !== "android") {
            resolve(null);
            return;
        }
        const value = new Date();
        value.setHours(request.initial.hours, request.initial.minutes, 0, 0);
        DateTimePickerAndroid.open({
            value,
            mode: "time",
            is24Hour: request.is24Hour,
            onValueChange: (_event, date) =>
                resolve({ hours: date.getHours(), minutes: date.getMinutes() }),
            onDismiss: () => resolve(null),
            onError: () => resolve(null),
        });
    });
