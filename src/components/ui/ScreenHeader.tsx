import { type Href, router } from "expo-router";
import { type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Button } from "@/src/components/ui/Button";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

interface ScreenHeaderBack {
    /** Visible label; for `subpage` the parent page name (“Settings”). */
    readonly label: string;
    readonly fallbackHref: Href;
    /** Defaults to `label`; sub-pages say where Back goes (“Back to Settings”). */
    readonly accessibilityLabel?: string;
    readonly testID?: string;
}

function goBack(fallbackHref: Href) {
    if (router.canGoBack()) router.back();
    else router.replace(fallbackHref);
}

/**
 * Back uses router history, falling back to the caller's route for direct
 * entry. `variant="subpage"` is the 2.6 sub-page header (Figma `1406:21180`,
 * `1427:9534`): a 44px back row “‹ Settings” above the 44px title row, back
 * icon `1181:53`, opaque Home text tokens. The default variant keeps the  * ghost-button back action.
 */
export function ScreenHeader({
    title,
    back,
    trailing,
    variant = "default",
    titleTestID,
}: {
    readonly title: string;
    readonly back?: ScreenHeaderBack;
    readonly trailing?: ReactNode;
    readonly variant?: "default" | "subpage";
    readonly titleTestID?: string;
}) {
    const { skin } = useAppAppearance();
    const subpage = variant === "subpage";
    return (
        <View style={{ gap: subpage ? 0 : 8 }}>
            {back && subpage ? (
                <SubpageBackRow back={back} />
            ) : back ? (
                <View style={{ alignItems: "flex-start" }}>
                    <Button
                        variant="ghost"
                        label={back.label}
                        testID={back.testID}
                        onPress={() => goBack(back.fallbackHref)}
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
                    testID={titleTestID}
                    accessibilityRole="header"
                    style={{
                        flex: 1,
                        color: subpage ? skin.home.text : skin.text,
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

function SubpageBackRow({ back }: { readonly back: ScreenHeaderBack }) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID={back.testID}
            accessibilityRole="button"
            accessibilityLabel={back.accessibilityLabel ?? back.label}
            onPress={() => goBack(back.fallbackHref)}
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
            <Svg
                width={29}
                height={29}
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden
            >
                <Path
                    d="M15 5L8 12L15 19"
                    stroke={skin.home.text}
                    strokeWidth={1.75}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </Svg>
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 17,
                    lineHeight: 22,
                    color: skin.home.text,
                }}
            >
                {back.label}
            </Text>
        </Pressable>
    );
}
