import { View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { type AppAppearancePreference } from "@/src/appearance/appearancePreference";

export interface AppearanceRadioRowProps {
    readonly id: AppAppearancePreference;
    readonly label: string;
    readonly checked: boolean;
    readonly divider: boolean;
    readonly onSelect: (id: AppAppearancePreference) => void;
}

/** Figma radio (`1406:21180`): 20px ring, 2px outline, filled when checked. */
export function AppearanceRadioMark({
    checked,
}: {
    readonly checked: boolean;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                borderWidth: 2,
                borderColor: skin.home.outlineBorder,
                backgroundColor: checked
                    ? skin.home.outlineBorder
                    : "transparent",
            }}
        />
    );
}
