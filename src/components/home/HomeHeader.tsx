import { Image } from "expo-image";
import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

/** Header geometry from Figma `1406:20527`: 56 tall, 16 side margins, inset + 8. */
export const HOME_HEADER_HEIGHT = 56;
export const HOME_HEADER_TOP_GAP = 8;

/** Home-only header: vector logo (106×24, skin-tinted), station switch and PP slots. */
export function HomeHeader({
    stationSwitch,
    pairingButton,
}: {
    readonly stationSwitch?: React.ReactNode;
    readonly pairingButton?: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    return (
        <View
            testID="home-header"
            style={{
                height: HOME_HEADER_HEIGHT,
                marginTop: HOME_HEADER_TOP_GAP,
                paddingHorizontal: 16,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
            }}
        >
            <View
                accessible
                accessibilityRole="header"
                accessibilityLabel={t("HOME_LOGO_ACCESSIBILITY_I18N.string")}
                testID="home-logo"
                style={{ width: 106, height: 24, flexShrink: 0 }}
            >
                <Image
                    source={require("@/assets/images/conduit-home-logo.svg")}
                    tintColor={skin.home.logo}
                    style={{ width: 106, height: 24 }}
                    contentFit="contain"
                    accessible={false}
                />
            </View>
            <View style={{ flex: 1 }} />
            {stationSwitch}
            {pairingButton}
        </View>
    );
}

/** 36px glass PP button (Figma `1121:1562`); the 44px target keeps the visual size. */
export const PairingButton = React.forwardRef<
    View,
    {
        readonly onPress: () => void;
        readonly disabled?: boolean;
    }
>(function PairingButton({ onPress, disabled = false }, ref) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            ref={ref}
            testID="home-pairing-button"
            accessibilityRole="button"
            accessibilityLabel={t(
                "HOME_PAIRING_BUTTON_ACCESSIBILITY_I18N.string",
            )}
            accessibilityState={{ disabled }}
            disabled={disabled}
            hitSlop={4}
            onPress={onPress}
            style={[
                {
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    borderWidth: 0.5,
                    borderColor: skin.home.switchBorder,
                    backgroundColor: hovered
                        ? skin.home.cardSurface
                        : skin.home.switchSurface,
                    alignItems: "center",
                    justifyContent: "center",
                },
                focusStyle,
            ]}
        >
            <Image
                source={require("@/assets/images/icons/p2p_24px.svg")}
                tintColor={skin.home.text}
                style={{ width: 20, height: 20 }}
                contentFit="contain"
                accessible={false}
            />
        </Pressable>
    );
});
