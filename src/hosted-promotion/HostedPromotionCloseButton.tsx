import { useTranslation } from "react-i18next";
import { Pressable } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { CloseGlyph } from "@/src/components/ui/CloseGlyph";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useHostedPromotion } from "@/src/hosted-promotion/HostedPromotion";

/**
 * Accessible 44px close target on Home's native Cloud cards (Set up Cloud,
 * Restore and Sign in; web has none), which share one 60-day dismissal;
 * rendered as a sibling of their navigation controls. Hover 8% / press 12%
 * and the shared 2px accent focus ring, like every other 2.6 control. The ×
 * glyph uses the primary text token, as in the setup design (Figma
 * `1453:6029`).
 */
export function HostedPromotionCloseButton() {
    const { dismiss } = useHostedPromotion();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID="dismiss-hosted-promotion"
            accessibilityRole="button"
            accessibilityLabel={t("DISMISS_HOSTED_PROMOTION_I18N.string")}
            onPress={dismiss}
            style={({ pressed }) => [
                {
                    // Figma `1453:6014`: a 24px × flush with the card's 16px
                    // padding, level with the title row; 44px target.
                    position: "absolute",
                    top: 6,
                    right: 6,
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: "center",
                    justifyContent: "center",
                    zIndex: 1,
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : "transparent",
                },
                focusStyle,
            ]}
        >
            <CloseGlyph
                testID="dismiss-hosted-promotion-glyph"
                size={24}
                strokeWidth={1.75}
            />
        </Pressable>
    );
}
