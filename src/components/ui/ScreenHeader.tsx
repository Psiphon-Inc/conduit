import { type Href } from "expo-router";
// Use the imperative entrypoint, not the barrel that also loads standard-navigation.
import { router } from "expo-router/build/imperative-api";
import { type ReactNode } from "react";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Button } from "@/src/components/ui/Button";

/** Back uses router history, falling back to the caller's route for direct entry. */
export function ScreenHeader({
    title,
    back,
    trailing,
}: {
    readonly title: string;
    readonly back?: { readonly label: string; readonly fallbackHref: Href };
    readonly trailing?: ReactNode;
}) {
    const { skin } = useAppAppearance();
    return (
        <View style={{ gap: 8 }}>
            {back ? (
                <View style={{ alignItems: "flex-start" }}>
                    <Button
                        variant="ghost"
                        label={back.label}
                        onPress={() => {
                            if (router.canGoBack()) router.back();
                            else router.replace(back.fallbackHref);
                        }}
                    />
                </View>
            ) : null}
            <View
                style={{
                    minHeight: 44,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                }}
            >
                <Text
                    accessibilityRole="header"
                    style={{
                        flex: 1,
                        color: skin.text,
                        fontFamily: "JuraRegular",
                        fontSize: 28,
                        lineHeight: 36,
                    }}
                >
                    {title}
                </Text>
                {trailing}
            </View>
        </View>
    );
}
