/** Controlled on/off switch; the label is localized by callers. */
export interface SwitchControlProps {
    readonly accessibilityLabel: string;
    readonly value: boolean;
    readonly onValueChange: (value: boolean) => void;
    /** Track colour while on (off keeps the platform default). */
    readonly activeTrackColor: string;
    readonly thumbColor: string;
    readonly disabled?: boolean;
    readonly testID?: string;
}

/** Pointer target around the web switch's 40×20 visual (F2). */
export const SWITCH_CONTROL_WEB_TARGET = { width: 48, height: 44 } as const;
