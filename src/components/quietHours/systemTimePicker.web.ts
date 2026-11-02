/** Web has no local station or system time picker (see `systemTimePicker.ts`). */
export interface TimeOfDayPick {
    readonly hours: number;
    readonly minutes: number;
}

export interface TimePickerRequest {
    readonly initial: TimeOfDayPick;
    readonly is24Hour: boolean;
}

export type QuietHoursTimePicker = (
    request: TimePickerRequest,
) => Promise<TimeOfDayPick | null>;

/** Never fakes a schedule picker on web; the visual lab injects its own. */
export const openSystemTimePicker: QuietHoursTimePicker = async () => null;
