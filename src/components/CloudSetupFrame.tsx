/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    CloudSetupArt,
    type CloudSetupArtSlot,
} from "@/src/components/CloudSetupArt";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { CloseGlyph } from "@/src/components/ui/CloseGlyph";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";

/** The two steps of Figma S3 `1469:6634`: sign in, choose a plan. */
export const CLOUD_SETUP_STEP_COUNT = 2;

/**
 * Cloud setup screen frame (Figma S3 `1469:6634`: sign in `1453:6029`,
 * choose a plan `1453:6048`, setting up `1507:8957`). A full-screen task
 * (no nav) over the route's `ScreenGradient`: safe area + 8, a 44px close
 * row (glass “Step n of 2” pill left, close × right), a 44px title row
 * (Jura Regular 28/36, header role), the content (gap 8), a flexible
 * spacer and the footer (actions, small print) above the bottom inset + 16.
 * Content scrolls when it doesn't fit (small phones, large text). The
 * content column is clamped to the app's 600px width with 16px margins.
 */
export function CloudSetupFrame({
    step = null,
    onClose,
    title,
    titleTestID,
    titleRowTestID,
    children,
    footer,
    testID,
    art = false,
}: {
    /** 1-based step for the pill; `null` hides it (screens outside the two steps). */
    readonly step?: number | null;
    /** Close × (Figma: returns to Home). Omitted on Setting up, whose row is empty. */
    readonly onClose?: () => void;
    readonly title?: string;
    readonly titleTestID?: string;
    readonly titleRowTestID?: string;
    readonly children?: React.ReactNode;
    readonly footer?: React.ReactNode;
    readonly testID?: string;
    /**
     * Sign in's illustration (`CloudSetupArt`) behind the content, in the
     * room the flexible spacer leaves between the content and the footer.
     */
    readonly art?: boolean;
}) {
    const { skin } = useAppAppearance();
    const rootRef = React.useRef<View>(null);
    const spacerRef = React.useRef<View>(null);
    const [slot, setSlot] = React.useState<CloudSetupArtSlot | null>(null);
    const measureSlot = React.useCallback(() => {
        const root = rootRef.current;
        const spacer = spacerRef.current;
        if (!root || !spacer) return;
        spacer.measureLayout(root, (_x, y, _width, height) =>
            setSlot((previous) =>
                previous?.top === y && previous.height === height
                    ? previous
                    : { top: y, height },
            ),
        );
    }, []);
    const frame = (
        <SafeAreaView>
            <ScrollView
                testID={testID}
                keyboardShouldPersistTaps="handled"
                style={{ flex: 1 }}
                contentContainerStyle={{
                    flexGrow: 1,
                    width: "100%",
                    maxWidth: APP_MAX_CONTENT_WIDTH,
                    alignSelf: "center",
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 16,
                    gap: 8,
                }}
            >
                <View
                    testID="cloud-setup-close-row"
                    style={{
                        height: 44,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                    }}
                >
                    {step != null ? (
                        <CloudSetupStepPill step={step} />
                    ) : (
                        <View />
                    )}
                    {onClose ? (
                        <CloudSetupCloseButton onPress={onClose} />
                    ) : null}
                </View>
                {title ? (
                    <View
                        testID={titleRowTestID}
                        style={{ minHeight: 44, justifyContent: "center" }}
                    >
                        <Text
                            testID={titleTestID}
                            accessibilityRole="header"
                            style={{
                                fontFamily: "JuraRegular",
                                fontSize: 28,
                                lineHeight: 36,
                                textAlign: "left",
                                color: skin.home.text,
                            }}
                        >
                            {title}
                        </Text>
                    </View>
                ) : null}
                {children}
                <View
                    ref={spacerRef}
                    collapsable={false}
                    onLayout={art ? measureSlot : undefined}
                    style={{ flexGrow: 1, minHeight: 16 }}
                />
                {footer ? (
                    <View
                        onLayout={art ? measureSlot : undefined}
                        style={{ gap: 8 }}
                    >
                        {footer}
                    </View>
                ) : null}
            </ScrollView>
        </SafeAreaView>
    );
    if (!art) return frame;
    return (
        <View ref={rootRef} collapsable={false} style={{ flex: 1 }}>
            <CloudSetupArt slot={slot} />
            {frame}
        </View>
    );
}

/**
 * Figma step pill (`1515:27`): 14px Medium text, 12/6 padding. Figma's 14px
 * background blur has no fill, so over the smooth backdrop it paints
 * nothing; it is left out (the text then reads as backdrop text for the
 * APCA floor, as drawn).
 */
export function CloudSetupStepPill({ step }: { readonly step: number }) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    return (
        <View
            testID="cloud-setup-step"
            style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
            }}
        >
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 17,
                    color: skin.home.text,
                }}
            >
                {t("CLOUD_SETUP_STEP_I18N.string", {
                    step,
                    total: CLOUD_SETUP_STEP_COUNT,
                })}
            </Text>
        </View>
    );
}

/**
 * Close × (Figma `1181:55` in a 44px hit area): 24px glyph in the text
 * colour, flush with the right margin; hover 8% / press 12% paint and the
 * shared 2px accent focus ring. Accessible name “Close”.
 */
export function CloudSetupCloseButton({
    onPress,
}: {
    readonly onPress: () => void;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID="hosted-setup-close"
            accessibilityRole="button"
            accessibilityLabel={t("CLOSE_I18N.string")}
            onPress={onPress}
            style={({ pressed }) => [
                {
                    width: 44,
                    height: 44,
                    marginRight: -10,
                    borderRadius: 22,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : "transparent",
                },
                focusStyle,
            ]}
        >
            <CloseGlyph size={24} strokeWidth={1.75} />
        </Pressable>
    );
}

/**
 * Setup glass card (Figma `1515:26` “Glass card · why sign in”): the
 * card glass through `useGlassCardSurface(24)` (white 40% light, real
 * backdrop blur where the screen has a `CardBlurScope` — the setup route
 * does — governed by `CARD_BACKDROP_BLUR_ENABLED`), 0.5px `cardBorder`,
 * radius 24, padding 16, with the APCA `glassCardMarker`. Text inside is
 * Jura Medium 16/24 (`CloudSetupCardText`).
 */
export function CloudSetupCard({
    children,
    testID,
}: {
    readonly children: React.ReactNode;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const card = useGlassCardSurface(24);
    return (
        <View
            {...glassCardMarker(skin.id)}
            testID={testID}
            style={{
                ...card.surfaceStyle,
                borderColor: skin.home.cardBorder,
                borderWidth: 0.5,
                borderRadius: 24,
                padding: 16,
                gap: 8,
            }}
        >
            {card.backdrop}
            {children}
        </View>
    );
}

export function CloudSetupCardText({
    children,
    testID,
}: {
    readonly children: React.ReactNode;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <Text
            testID={testID}
            style={{
                fontFamily: "JuraMedium",
                fontSize: 16,
                lineHeight: 24,
                color: skin.home.text,
            }}
        >
            {children}
        </Text>
    );
}

/**
 * Inline notice (Figma `1453:6076`, Choose a plan “Purchase cancelled…”):
 * not a toast, because the person still has a decision to make. Light is
 * white 70% with a 1px purple 40% border; dark the opaque panel with the
 * subtle border. Radius 14, padding 14/12, Jura Medium 14/20. Also carries
 * setup errors and notices.
 */
export function CloudSetupNotice({
    children,
    testID,
}: {
    readonly children: React.ReactNode;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const light = skin.statusBar === "dark";
    return (
        <View
            testID={testID}
            accessibilityLiveRegion="polite"
            style={{
                backgroundColor: light
                    ? "rgba(255,255,255,0.7)"
                    : skin.statusSurface,
                borderColor: light ? "rgba(78,54,119,0.4)" : skin.subtleBorder,
                borderWidth: 1,
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 12,
            }}
        >
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    color: skin.home.text,
                }}
            >
                {children}
            </Text>
        </View>
    );
}

/** Figma small print (`1453:6047`): Jura Medium 12/16 in the text colour. */
export function CloudSetupSmallPrint({
    children,
    testID,
}: {
    readonly children: React.ReactNode;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <Text
            testID={testID}
            style={{
                fontFamily: "JuraMedium",
                fontSize: 12,
                lineHeight: 16,
                color: skin.home.text,
            }}
        >
            {children}
        </Text>
    );
}
