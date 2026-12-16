import { Image } from "expo-image";
import React from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, View, type ViewStyle } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

/** Header geometry from Figma `1406:20527`: 56 tall, 16 side margins, inset + 8. */
export const HOME_HEADER_HEIGHT = 56;
export const HOME_HEADER_TOP_GAP = 8;

/**
 * 36px header controls reach 44px on web, where react-native-web ignores
 * `hitSlop`: transparent padding around the visual, cancelled by an
 * equal negative margin so neither the paint nor the layout moves. Native
 * keeps `hitSlop` (inset 0).
 */
export function homeHeaderHitInset(os: typeof Platform.OS): number {
    return os === "web" ? 4 : 0;
}
export const HOME_HEADER_WEB_HIT_INSET = homeHeaderHitInset(Platform.OS);

/** Focus ring 2px outside the visual, not the transparent hit padding. */
export function homeHeaderFocusRing(focusStyle: ViewStyle): ViewStyle {
    return focusStyle.outlineWidth
        ? {
              ...focusStyle,
              outlineOffset: 2 - HOME_HEADER_WEB_HIT_INSET,
          }
        : focusStyle;
}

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
        readonly hasNotice?: boolean;
    }
>(function PairingButton(
    { onPress, disabled = false, hasNotice = false },
    ref,
) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const inset = HOME_HEADER_WEB_HIT_INSET;
    const baseLabel = t("HOME_PAIRING_BUTTON_ACCESSIBILITY_I18N.string");
    const accessibilityLabel = hasNotice
        ? `${baseLabel}. ${t("PAIRING_PAGE_RESET_NOTICE_I18N.string")}`
        : baseLabel;
    return (
        <Pressable
            {...interaction}
            testID="home-pairing-button"
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ disabled }}
            disabled={disabled}
            hitSlop={4}
            onPress={onPress}
            style={[
                {
                    padding: inset,
                    margin: -inset,
                    borderRadius: 18 + inset,
                },
                homeHeaderFocusRing(focusStyle),
            ]}
        >
            {/* The morph source is the 36px visual, not the hit padding. */}
            <View
                ref={ref}
                collapsable={false}
                style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    borderWidth: 0.5,
                    borderColor: skin.home.switchBorder,
                    backgroundColor: hovered
                        ? skin.home.raisedSurface
                        : skin.home.switchSurface,
                    alignItems: "center",
                    justifyContent: "center",
                }}
            >
                <Image
                    source={require("@/assets/images/icons/p2p_24px.svg")}
                    tintColor={skin.home.text}
                    style={{ width: 20, height: 20 }}
                    contentFit="contain"
                    accessible={false}
                />
                {hasNotice ? (
                    <View
                        testID="home-pairing-button-notice"
                        accessible={false}
                        style={{
                            position: "absolute",
                            top: -2,
                            right: -2,
                            width: 12,
                            height: 12,
                            borderRadius: 6,
                            backgroundColor: skin.home.noticeBadge,
                            borderWidth: 2,
                            borderColor: skin.home.noticeBadgeBorder,
                        }}
                    />
                ) : null}
            </View>
        </Pressable>
    );
});
