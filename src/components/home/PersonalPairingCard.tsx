import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Icon } from "@/src/components/Icon";
import { CountValue } from "@/src/components/home/StationCard";
import { type PeerPool } from "@/src/components/home/homeStationModel";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";

/**
 * Global Personal Pairing card (Home feed, decision):
 * “Personal Pairing n / m” in the collapsed station-card look, second in the
 * feed. `pool` comes from `resolveGlobalPersonalPairing` (shown only when
 * n > 0). The whole card is one button that opens the Personal Pairing page.
 */
export function PersonalPairingCard({
    pool,
    onPress,
}: {
    readonly pool: PeerPool;
    readonly onPress: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const card = useGlassCardSurface(24);
    return (
        <View
            {...glassCardMarker(skin.id)}
            style={{
                ...card.surfaceStyle,
                borderColor: skin.home.cardBorder,
                borderWidth: 0.5,
                borderRadius: 24,
                paddingHorizontal: 17,
                paddingVertical: 6,
            }}
        >
            {card.backdrop}
            <Pressable
                {...interaction}
                testID="home-personal-pairing"
                accessibilityRole="button"
                accessibilityLabel={t(
                    "HOME_PERSONAL_PAIRING_CARD_ACCESSIBILITY_I18N.string",
                    { connected: pool.connected, cap: pool.cap },
                )}
                onPress={onPress}
                style={[
                    {
                        minHeight: 56,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        borderRadius: 16,
                        backgroundColor: hovered
                            ? skin.home.tileSurface
                            : "transparent",
                    },
                    focusStyle,
                ]}
            >
                <Text
                    style={{
                        fontFamily: "JuraBold",
                        fontSize: 12,
                        letterSpacing: 0.96,
                        color: skin.home.text,
                        flexShrink: 1,
                        textTransform: "uppercase",
                    }}
                >
                    {t("HOME_PERSONAL_PAIRING_CARD_TITLE_I18N.string")}
                </Text>
                <View style={{ flex: 1 }} />
                <CountValue
                    testID="home-personal-pairing-total"
                    count={String(pool.connected)}
                    suffix={`/ ${pool.cap}`}
                />
                <View style={{ marginLeft: 16 }}>
                    <Icon
                        name="chevron-right"
                        color={skin.home.text}
                        size={24}
                    />
                </View>
            </Pressable>
        </View>
    );
}
