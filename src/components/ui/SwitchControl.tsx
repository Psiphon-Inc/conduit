import { Switch } from "react-native";

import { type SwitchControlProps } from "@/src/components/ui/switchControlProps";

/** Native platform switch; the web file keeps the look in a 44px target. */
export function SwitchControl({
    accessibilityLabel,
    value,
    onValueChange,
    activeTrackColor,
    thumbColor,
    testID,
}: SwitchControlProps) {
    return (
        <Switch
            testID={testID}
            accessibilityLabel={accessibilityLabel}
            value={value}
            onValueChange={onValueChange}
            trackColor={{ true: activeTrackColor }}
            thumbColor={thumbColor}
        />
    );
}
