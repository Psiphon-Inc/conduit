import { type Href, router } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { AccountIcon } from "@/src/components/account/accountIcons";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

const SETTINGS_HREF: Href = "/(app)/settings";

/**
 * Sub-page header (Figma `1427:9534`): a 44px back row “‹ Settings” above
 * the 44px title row, back icon `1181:53`. Back uses router history and falls
 * back to Settings on direct entry, like ScreenHeader's back action.
 */
export function AccountHeader({ title }: { readonly title: string }) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <View>
            <Pressable
                {...interaction}
                testID="account-back"
                accessibilityRole="button"
                accessibilityLabel={t("ACCOUNT_BACK_ACCESSIBILITY_I18N.string")}
                onPress={() => {
                    if (router.canGoBack()) router.back();
                    else router.replace(SETTINGS_HREF);
                }}
                style={({ pressed }) => [
                    {
                        alignSelf: "flex-start",
                        minHeight: 44,
                        minWidth: 44,
                        marginLeft: -8,
                        paddingRight: 8,
                        borderRadius: 12,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 2,
                        backgroundColor: pressed
                            ? skin.bottomNav.pressed
                            : hovered
                              ? skin.bottomNav.hover
                              : "transparent",
                    },
                    focusStyle,
                ]}
            >
                <AccountIcon name="back" size={29} color={skin.home.text} />
                <Text
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 17,
                        lineHeight: 22,
                        color: skin.home.text,
                    }}
                >
                    {t("SETTINGS_I18N.string")}
                </Text>
            </Pressable>
            <View style={{ minHeight: 44, justifyContent: "center" }}>
                <Text
                    accessibilityRole="header"
                    style={{
                        fontFamily: "JuraRegular",
                        fontSize: 28,
                        lineHeight: 36,
                        color: skin.home.text,
                    }}
                >
                    {title}
                </Text>
            </View>
        </View>
    );
}
