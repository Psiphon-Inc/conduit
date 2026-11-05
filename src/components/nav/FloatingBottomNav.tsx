import { Image } from "expo-image";
import React from "react";
import { useTranslation } from "react-i18next";
import {
    Animated,
    type LayoutChangeEvent,
    type LayoutRectangle,
    Platform,
    Pressable,
    Text,
    View,
    useWindowDimensions,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Icon } from "@/src/components/Icon";
import {
    useGuidedFlowPresence,
    useHighlightTarget,
    useHighlightTargetActivation,
} from "@/src/components/guidedFlow";
import {
    NAV_LABEL_FONT_SIZE,
    NAV_LABEL_MIN_SCALE,
    fitNavLabels,
    navLabelBudget,
} from "@/src/components/nav/navLabelFit";
import { type NavigationTab } from "@/src/components/nav/navigationPolicy";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import { BlurGlass } from "@/src/components/ui/BlurGlass";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { navGlassMarker } from "@/src/components/ui/glassCard";
import { useReducedMotionPreference } from "@/src/hooks";
import { palette } from "@/src/styles";

function NavPressable({
    label,
    selected,
    testID,
    onPress,
    onLayout,
    children,
    oat = false,
    maxWidth,
}: {
    readonly label: string;
    readonly selected?: boolean;
    readonly testID: string;
    readonly onPress: () => void;
    readonly onLayout?: (event: LayoutChangeEvent) => void;
    readonly children: React.ReactNode;
    readonly oat?: boolean;
    readonly maxWidth?: number;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const reduced = useReducedMotionPreference();
    const scale = React.useRef(new Animated.Value(1)).current;
    React.useEffect(() => () => scale.stopAnimation(), [scale]);
    const [tooltip, setTooltip] = React.useState(false);
    const tooltipId = React.useId();
    React.useEffect(() => {
        if (!oat || !hovered) {
            setTooltip(false);
            return;
        }
        const timer = setTimeout(() => setTooltip(true), 500);
        return () => clearTimeout(timer);
    }, [oat, hovered]);
    const animatePress = (pressed: boolean) => {
        // Pointer/mouse presses on web never scale (keyboard retains the same target).
        if (Platform.OS === "web") return;
        Animated.timing(scale, {
            toValue: pressed ? (oat ? 0.94 : 0.98) : 1,
            duration: reduced ? 0 : 150,
            useNativeDriver: true,
        }).start();
    };
    return (
        <Animated.View style={{ transform: [{ scale }] }} onLayout={onLayout}>
            <Pressable
                {...interaction}
                testID={testID}
                accessibilityRole={oat ? "button" : "tab"}
                accessibilityLabel={label}
                aria-selected={selected}
                aria-describedby={
                    Platform.OS === "web" && tooltip ? tooltipId : undefined
                }
                accessibilityState={
                    selected === undefined ? undefined : { selected }
                }
                onPress={onPress}
                onPressIn={() => animatePress(true)}
                onPressOut={() => animatePress(false)}
                style={({ pressed }) => [
                    {
                        minWidth: oat ? 56 : 48,
                        minHeight: oat ? 56 : 48,
                        maxWidth,
                        borderRadius: 28,
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 4,
                        backgroundColor: pressed
                            ? skin.bottomNav.pressed
                            : hovered
                              ? skin.bottomNav.hover
                              : palette.transparent,
                    },
                    focusStyle,
                    Platform.OS === "web" && focusStyle.outlineWidth
                        ? { boxShadow: `0 0 0 2px ${skin.bottomNav.focusGap}` }
                        : {},
                ]}
            >
                {children}
            </Pressable>
            {tooltip && (
                <View
                    nativeID={tooltipId}
                    role="tooltip"
                    pointerEvents="none"
                    style={{
                        position: "absolute",
                        bottom: 64,
                        right: 0,
                        backgroundColor: skin.sharedSurface,
                        borderRadius: 8,
                        padding: 8,
                        minWidth: 94,
                    }}
                >
                    <Text
                        style={{
                            color: skin.text,
                            fontFamily: "JuraMedium",
                            fontSize: 12,
                        }}
                    >
                        {label}
                    </Text>
                </View>
            )}
        </Animated.View>
    );
}

/** Floating nav presentation; action props keep routing and the Ryve handoff outside the shell paint. */
export function FloatingBottomNav({
    activeTab,
    onSelectTab,
    onOpenRyve,
    onLayout,
}: {
    readonly activeTab: NavigationTab;
    readonly onSelectTab: (tab: NavigationTab) => void;
    /** Receives the OAT button so the Ryve modal can morph out of it. */
    readonly onOpenRyve: (sourceNode: View | null) => void;
    readonly onLayout?: (event: LayoutChangeEvent) => void;
}) {
    const { skin } = useAppAppearance();
    const oatRef = React.useRef<View>(null);
    const { t } = useTranslation();
    const { width: viewportWidth } = useWindowDimensions();
    // Home tour: step 4 spotlights the nav; while any tour step shows,
    // the nav is hidden from assistive technology and fades out unless
    // spotlit. It sits above Home's scrim, so it blocks its own input
    // unless it is the spotlit, usable target.
    const tourTarget = useHighlightTarget(HOME_TOUR_TARGET_IDS.nav);
    const tourActivated = useHighlightTargetActivation(
        HOME_TOUR_TARGET_IDS.nav,
    );
    const presence = useGuidedFlowPresence();
    const tourBlocks = presence.flowActive;
    const tourBlocksInput =
        presence.flowActive &&
        presence.interactiveTargetId !== HOME_TOUR_TARGET_IDS.nav;
    // Using the nav during its tour step: on the tour's last step the tour
    // finishes and the tab or Ryve opens; on an earlier step the tour only
    // moves on and the user stays on Home for the rest of it. While a tour
    // shows, nothing opens unless the tour finished (fail closed).
    const leavesTour = () => {
        const outcome = tourActivated();
        return presence.flowActive ? outcome === "finished" : true;
    };
    const tourHides =
        presence.flowActive &&
        presence.activeTargetId !== HOME_TOUR_TARGET_IDS.nav;
    const reducedMotion = useReducedMotionPreference();
    const tourOpacity = React.useRef(new Animated.Value(1)).current;
    React.useEffect(() => {
        const animation = Animated.timing(tourOpacity, {
            toValue: tourHides ? 0 : 1,
            duration: reducedMotion ? 150 : 200,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start();
        return () => animation.stop();
    }, [reducedMotion, tourHides, tourOpacity]);
    const [layouts, setLayouts] = React.useState<
        Partial<Record<NavigationTab, LayoutRectangle>>
    >({});
    // Shrink whitespace first, never targets. Labels stay on one line and
    // never break mid-word: when the three natural single-line widths don't
    // fit, they shrink together (≥ 75%), then ellipsize (navLabelFit.ts).
    const maxItemWidth = Math.max(48, navLabelBudget(viewportWidth) / 3);
    const [naturalWidths, setNaturalWidths] = React.useState<
        Partial<Record<NavigationTab, number>>
    >({});
    const itemsWidth = Object.values(layouts).reduce(
        (total, item) => total + item.width,
        0,
    );
    const gap = Math.max(
        4,
        Math.min(15, (viewportWidth - 16 - 64 - itemsWidth - 16) / 2),
    );
    const paddingHorizontal = Math.max(
        8,
        Math.min(17, (viewportWidth - 16 - 64 - itemsWidth - 2 * gap) / 2),
    );
    const items = [
        {
            tab: "home",
            icon: "home",
            label: t("HOME_I18N.string"),
            testID: "nav-home",
        },
        {
            tab: "dashboard",
            icon: "analytics",
            label: t("DASHBOARD_I18N.string"),
            testID: "nav-dashboard",
        },
        {
            tab: "settings",
            icon: "settings",
            label: t("SETTINGS_I18N.string"),
            testID: "nav-settings",
        },
    ] as const;
    const measured = items.every((item) => naturalWidths[item.tab] != null);
    const fit = measured
        ? fitNavLabels(
              items.map((item) => naturalWidths[item.tab] ?? 0),
              navLabelBudget(viewportWidth),
          )
        : null;
    const labelFontSize = NAV_LABEL_FONT_SIZE * (fit?.scale ?? 1);
    return (
        <Animated.View
            ref={tourTarget.ref}
            testID="floating-bottom-nav"
            onLayout={(event) => {
                tourTarget.onLayout(event);
                onLayout?.(event);
            }}
            pointerEvents={tourBlocksInput ? "none" : "auto"}
            accessibilityElementsHidden={tourBlocks}
            importantForAccessibility={
                tourBlocks ? "no-hide-descendants" : "auto"
            }
            aria-hidden={tourBlocks ? true : undefined}
            style={{
                flexDirection: "row",
                gap: 8,
                alignItems: "center",
                alignSelf: "center",
                opacity: tourOpacity,
            }}
        >
            {/* Natural single-line label widths at 12px (invisible). */}
            {items.map((item) => (
                <Text
                    key={`measure-${item.tab}`}
                    testID={`${item.testID}-label-measure`}
                    numberOfLines={1}
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                    aria-hidden={true}
                    pointerEvents="none"
                    onLayout={(event) => {
                        const width = event.nativeEvent.layout.width;
                        setNaturalWidths((previous) =>
                            previous[item.tab] === width
                                ? previous
                                : { ...previous, [item.tab]: width },
                        );
                    }}
                    style={{
                        position: "absolute",
                        left: 0,
                        top: 0,
                        opacity: 0,
                        fontFamily: "JuraBold",
                        fontSize: NAV_LABEL_FONT_SIZE,
                        lineHeight: 14,
                        // The visible labels' paint, so a contrast sampler
                        // that ever reads this copy sees the real colour.
                        color:
                            item.tab === activeTab
                                ? skin.bottomNav.active
                                : skin.bottomNav.idle,
                    }}
                >
                    {item.label}
                </Text>
            ))}
            <BlurGlass
                testID="nav-pill"
                markerProps={navGlassMarker(skin.id)}
                blurCssPx={skin.bottomNav.blurCssPx}
                fill={skin.bottomNav.surface}
                opaqueFill={skin.bottomNav.opaqueSurface}
                border={skin.bottomNav.border}
                style={{
                    minHeight: 56,
                    paddingVertical: 4,
                    paddingHorizontal,
                    justifyContent: "center",
                }}
            >
                <View
                    accessibilityRole="tablist"
                    style={{
                        flexDirection: "row",
                        gap,
                        alignItems: "center",
                    }}
                >
                    {items.map((item) => {
                        const active = item.tab === activeTab;
                        // No selection pill: the selected
                        // icon and label take the accent colour, the others
                        // the idle grey; both keep APCA Lc ≥ 75 on the glass.
                        const color = active
                            ? skin.bottomNav.active
                            : skin.bottomNav.idle;
                        return (
                            <NavPressable
                                key={item.tab}
                                testID={item.testID}
                                label={item.label}
                                selected={active}
                                maxWidth={
                                    fit?.caps[items.indexOf(item)] ??
                                    maxItemWidth
                                }
                                onPress={() => {
                                    if (leavesTour()) onSelectTab(item.tab);
                                }}
                                onLayout={(event) => {
                                    const layout = event.nativeEvent.layout;
                                    setLayouts((previous) =>
                                        previous[item.tab]?.width ===
                                            layout.width &&
                                        previous[item.tab]?.x === layout.x &&
                                        previous[item.tab]?.height ===
                                            layout.height &&
                                        previous[item.tab]?.y === layout.y
                                            ? previous
                                            : {
                                                  ...previous,
                                                  [item.tab]: layout,
                                              },
                                    );
                                }}
                            >
                                <Icon
                                    name={item.icon}
                                    size={24}
                                    color={color}
                                />
                                <Text
                                    testID={`${item.testID}-label`}
                                    numberOfLines={1}
                                    // Native backstop for the measured fit.
                                    adjustsFontSizeToFit={Platform.OS !== "web"}
                                    minimumFontScale={NAV_LABEL_MIN_SCALE}
                                    style={{
                                        fontFamily: "JuraBold",
                                        fontSize: labelFontSize,
                                        lineHeight: 14,
                                        color,
                                        maxWidth: "100%",
                                        textAlign: "center",
                                    }}
                                >
                                    {item.label}
                                </Text>
                            </NavPressable>
                        );
                    })}
                </View>
            </BlurGlass>
            <View ref={oatRef} collapsable={false}>
                <BlurGlass
                    markerProps={navGlassMarker(skin.id)}
                    blurCssPx={skin.bottomNav.oatBlurCssPx}
                    fill={skin.bottomNav.oatSurface}
                    opaqueFill={skin.bottomNav.opaqueSurface}
                    border={[
                        skin.bottomNav.border[0],
                        skin.bottomNav.border[2],
                    ]}
                    style={{ width: 56, height: 56 }}
                >
                    <NavPressable
                        oat
                        testID="nav-ryve"
                        label={t("OPEN_RYVE_I18N.string")}
                        onPress={() => {
                            if (leavesTour()) onOpenRyve(oatRef.current);
                        }}
                    >
                        <Image
                            source={require("@/assets/images/oat-seed.svg")}
                            tintColor={skin.bottomNav.seed}
                            contentFit="contain"
                            style={{ width: 15, height: 28 }}
                            accessible={false}
                        />
                    </NavPressable>
                </BlurGlass>
            </View>
        </Animated.View>
    );
}
