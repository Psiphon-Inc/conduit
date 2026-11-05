import React from "react";
import {
    Animated,
    type LayoutChangeEvent,
    Platform,
    Pressable,
    Text,
    View,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Icon } from "@/src/components/Icon";
import {
    useHighlightTarget,
    useHighlightTargetActivation,
} from "@/src/components/guidedFlow";
import {
    type PeerPool,
    capacityFraction,
} from "@/src/components/home/homeStationModel";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import {
    glassCardMarker,
    glassCardTintMarker,
} from "@/src/components/ui/glassCard";
import { useReducedMotionPreference } from "@/src/hooks";

export const STATION_CARD_HEIGHT_MS = 250;
export const STATION_CARD_CHEVRON_MS = 200;

const TABULAR = { fontVariant: ["tabular-nums" as const] };

/** Height disclosure: 250ms, unmounting hidden content; Reduce Motion is instant. */
export function Disclosure({
    expanded,
    durationMs = STATION_CARD_HEIGHT_MS,
    children,
    testID,
}: {
    readonly expanded: boolean;
    readonly durationMs?: number;
    readonly children: React.ReactNode;
    readonly testID?: string;
}) {
    const reducedMotion = useReducedMotionPreference();
    const progress = React.useRef(new Animated.Value(expanded ? 1 : 0)).current;
    const [mounted, setMounted] = React.useState(expanded);
    const [contentHeight, setContentHeight] = React.useState(0);

    React.useEffect(() => {
        if (expanded) setMounted(true);
        if (reducedMotion) {
            progress.stopAnimation();
            progress.setValue(expanded ? 1 : 0);
            if (!expanded) setMounted(false);
            return;
        }
        const animation = Animated.timing(progress, {
            toValue: expanded ? 1 : 0,
            duration: durationMs,
            useNativeDriver: false,
        });
        animation.start(({ finished }) => {
            if (finished && !expanded) setMounted(false);
        });
        return () => animation.stop();
    }, [durationMs, expanded, progress, reducedMotion]);

    if (!mounted) return null;
    return (
        <Animated.View
            testID={testID}
            style={{
                overflow: "hidden",
                height: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, contentHeight],
                }),
            }}
        >
            <View
                style={{ position: "absolute", left: 0, right: 0, top: 0 }}
                onLayout={(event) =>
                    setContentHeight(event.nativeEvent.layout.height)
                }
            >
                {children}
            </View>
        </Animated.View>
    );
}

/** Chevron rotating 180° over 200ms (instant with Reduce Motion). */
export function DisclosureChevron({
    expanded,
    color,
}: {
    readonly expanded: boolean;
    readonly color: string;
}) {
    const reducedMotion = useReducedMotionPreference();
    const rotation = React.useRef(new Animated.Value(expanded ? 1 : 0)).current;
    React.useEffect(() => {
        if (reducedMotion) {
            rotation.stopAnimation();
            rotation.setValue(expanded ? 1 : 0);
            return;
        }
        const animation = Animated.timing(rotation, {
            toValue: expanded ? 1 : 0,
            duration: STATION_CARD_CHEVRON_MS,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start();
        return () => animation.stop();
    }, [expanded, reducedMotion, rotation]);
    return (
        <Animated.View
            style={{
                transform: [
                    {
                        rotate: rotation.interpolate({
                            inputRange: [0, 1],
                            outputRange: ["0deg", "180deg"],
                        }),
                    },
                ],
            }}
        >
            <Icon name="chevron-down" color={color} size={24} />
        </Animated.View>
    );
}

/** Live count with its configured limit, e.g. “22 / 30” or “22 connected”. */
export function CountValue({
    count,
    suffix,
    testID,
}: {
    readonly count: string;
    readonly suffix: string;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID={testID}
            style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}
        >
            <Text
                style={[
                    {
                        fontFamily: "JuraBold",
                        fontSize: 26,
                        color: skin.home.text,
                    },
                    TABULAR,
                ]}
            >
                {count}
            </Text>
            <Text
                style={[
                    {
                        fontFamily: "JuraMedium",
                        fontSize: 13,
                        letterSpacing: 0.65,
                        color: skin.home.secondaryText,
                    },
                    TABULAR,
                ]}
            >
                {suffix}
            </Text>
        </View>
    );
}

/**
 * Glass station card with a disclosure header; content is caller-owned.
 * `action` (e.g. This Device's “Tap to turn on”) replaces `value` with its
 * own button: the disclosure toggle then fills the header row behind it, so
 * the two buttons are siblings (never nested) and the row looks the same.
 */
export function StationCard({
    id,
    title,
    value,
    action,
    expanded,
    onToggle,
    accessibilityLabel,
    highlightTargetId,
    status,
    children,
}: {
    readonly id: string;
    readonly title: string;
    readonly value: React.ReactNode;
    readonly action?: React.ReactNode;
    /** A short line under the header row, shown collapsed and expanded. */
    readonly status?: React.ReactNode;
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly accessibilityLabel: string;
    /**
     * Registers the card's header (from the card's top edge to the bottom
     * of its header row) as a guided-flow spotlight target; the disclosure
     * toggle reports each use to the flow (`useHighlightTargetActivation`).
     * Callers report their `action`'s use themselves.
     */
    readonly highlightTargetId?: string;
    readonly children?: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const target = useHighlightTarget(highlightTargetId);
    const targetActivated = useHighlightTargetActivation(highlightTargetId);
    const toggle = () => {
        onToggle();
        targetActivated();
    };
    // Bottom of the header row within the card (its top padding included).
    const [headerBottom, setHeaderBottom] = React.useState(0);
    const onHeaderLayout = highlightTargetId
        ? (event: LayoutChangeEvent) => {
              const { y, height } = event.nativeEvent.layout;
              setHeaderBottom(y + height);
          }
        : undefined;
    const card = useGlassCardSurface(24);
    return (
        <View
            testID={`home-card-${id}`}
            {...glassCardMarker(skin.id)}
            style={{
                ...card.surfaceStyle,
                borderColor: skin.home.cardBorder,
                borderWidth: 0.5,
                borderRadius: 24,
                paddingHorizontal: 17,
                paddingTop: 6,
                paddingBottom: expanded ? 20 : 6,
                overflow: "hidden",
            }}
        >
            {card.backdrop}
            {highlightTargetId ? (
                // Measurement anchor for the header spotlight; never a
                // touch target.
                <View
                    ref={target.ref}
                    onLayout={target.onLayout}
                    collapsable={false}
                    testID={`home-card-${id}-header-target`}
                    pointerEvents="none"
                    style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: 0,
                        height: headerBottom,
                    }}
                />
            ) : null}
            {action ? (
                <View
                    onLayout={onHeaderLayout}
                    style={{ minHeight: 56, justifyContent: "center" }}
                >
                    <Pressable
                        {...interaction}
                        testID={`home-card-${id}-toggle`}
                        accessibilityRole="button"
                        accessibilityLabel={accessibilityLabel}
                        accessibilityState={{ expanded }}
                        aria-expanded={expanded}
                        onPress={toggle}
                        style={[
                            {
                                position: "absolute",
                                left: 0,
                                right: 0,
                                top: 0,
                                bottom: 0,
                                borderRadius: 16,
                                backgroundColor: hovered
                                    ? skin.home.tileSurface
                                    : "transparent",
                            },
                            focusStyle,
                        ]}
                    />
                    <View
                        pointerEvents="box-none"
                        style={{
                            minHeight: 56,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 8,
                        }}
                    >
                        <View pointerEvents="none" style={{ flexShrink: 1 }}>
                            <StationCardTitle title={title} />
                        </View>
                        <View pointerEvents="none" style={{ flex: 1 }} />
                        {action}
                        <View pointerEvents="none" style={{ marginLeft: 16 }}>
                            <DisclosureChevron
                                expanded={expanded}
                                color={skin.home.text}
                            />
                        </View>
                    </View>
                </View>
            ) : (
                <Pressable
                    {...interaction}
                    testID={`home-card-${id}-toggle`}
                    accessibilityRole="button"
                    accessibilityLabel={accessibilityLabel}
                    accessibilityState={{ expanded }}
                    aria-expanded={expanded}
                    onLayout={onHeaderLayout}
                    onPress={toggle}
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
                    <StationCardTitle title={title} />
                    <View style={{ flex: 1 }} />
                    {value}
                    <View style={{ marginLeft: 16 }}>
                        <DisclosureChevron
                            expanded={expanded}
                            color={skin.home.text}
                        />
                    </View>
                </Pressable>
            )}
            {status}
            <Disclosure expanded={expanded} testID={`home-card-${id}-body`}>
                {children}
            </Disclosure>
        </View>
    );
}

function StationCardTitle({ title }: { readonly title: string }) {
    const { skin } = useAppAppearance();
    return (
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
            {title}
        </Text>
    );
}

/**
 * Inline header action in place of a card's count (This Device “Tap to turn
 * on”): a ≥ 44px button whose accessible name is its visible text.
 */
export function StationCardAction({
    label,
    hint,
    onPress,
    testID,
}: {
    readonly label: string;
    readonly hint: string;
    readonly onPress: () => void;
    readonly testID: string;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={hint}
            onPress={onPress}
            hitSlop={{ top: 6, bottom: 6 }}
            style={[
                {
                    minHeight: 44,
                    justifyContent: "center",
                    paddingHorizontal: 10,
                    marginRight: -10,
                    borderRadius: 12,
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
                    fontSize: 14,
                    lineHeight: 18,
                    letterSpacing: 0.28,
                    color: skin.home.text,
                    textDecorationLine: "underline",
                }}
            >
                {label}
            </Text>
        </Pressable>
    );
}

/**
 * A station's status line under its card header (e.g. “Waiting for people
 * to connect…”), with a small dot in the capacity colour.
 */
export function StationCardStatus({
    children,
    testID,
}: {
    readonly children: string;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID={testID}
            style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingBottom: 8,
                marginTop: -4,
            }}
        >
            <View
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: skin.home.capacityFill,
                }}
            />
            <Text
                style={{
                    flexShrink: 1,
                    fontFamily: "JuraMedium",
                    fontSize: 13,
                    lineHeight: 18,
                    letterSpacing: 0.26,
                    color: skin.home.secondaryText,
                }}
            >
                {children}
            </Text>
        </View>
    );
}

/** Thin token divider. */
export function CardDivider() {
    const { skin } = useAppAppearance();
    return (
        <View
            style={{
                height: 1,
                backgroundColor: skin.home.divider,
                marginVertical: 10,
            }}
        />
    );
}

/** Small caps section label (12 Medium, opaque token colour). */
export function SectionLabel({ children }: { readonly children: string }) {
    const { skin } = useAppAppearance();
    return (
        <Text
            style={{
                fontFamily: "JuraMedium",
                fontSize: 12,
                letterSpacing: 0.96,
                color: skin.home.secondaryText,
                textTransform: "uppercase",
            }}
        >
            {children}
        </Text>
    );
}

/** One pool tile: label, tabular “n / cap” and a capacity bar (Figma `1158:13`). */
export function ConnectionStat({
    label,
    pool,
    pending = false,
    emphasized = false,
    testID,
}: {
    readonly label: string;
    readonly pool: PeerPool;
    readonly pending?: boolean;
    /** Outlined while an orb tap points at this pool (personal pool orb). */
    readonly emphasized?: boolean;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const fraction = pending ? 0 : capacityFraction(pool);
    return (
        <View
            testID={testID}
            {...glassCardTintMarker(skin.id)}
            accessible
            accessibilityLabel={`${label} ${pending ? "…" : pool.connected} / ${pool.cap}`}
            style={{
                flex: 1,
                minWidth: 0,
                backgroundColor: skin.home.tileSurface,
                borderRadius: 8,
                paddingHorizontal: 12,
                paddingVertical: 10,
                gap: 2,
            }}
        >
            {emphasized ? (
                <View
                    testID={testID ? `${testID}-emphasis` : undefined}
                    pointerEvents="none"
                    style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: 0,
                        bottom: 0,
                        borderRadius: 8,
                        borderWidth: 2,
                        borderColor: skin.home.capacityFill,
                    }}
                />
            ) : null}
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 12,
                    letterSpacing: 0.96,
                    color: skin.home.secondaryText,
                    textTransform: "uppercase",
                }}
            >
                {label}
            </Text>
            <CountValue
                count={pending ? "–" : String(pool.connected)}
                suffix={`/ ${pool.cap}`}
            />
            <View
                testID={testID ? `${testID}-bar` : undefined}
                style={{
                    height: 5,
                    borderRadius: 3,
                    backgroundColor: skin.home.capacityTrack,
                    overflow: "hidden",
                    marginTop: 4,
                }}
            >
                <View
                    style={{
                        width: `${fraction * 100}%`,
                        height: "100%",
                        backgroundColor: skin.home.capacityFill,
                    }}
                />
            </View>
        </View>
    );
}

/**
 * One station card open at a time; the first card starts expanded. A card that
 * disappears (e.g. Cloud access lost) simply closes.
 */
export function useSingleOpenStationCard(ids: readonly string[]): {
    readonly openId: string | null;
    readonly toggle: (id: string) => void;
    /** Opens `id` and closes the others (orb focus); no-op if already open. */
    readonly open: (id: string) => void;
    /** Back to the first-launch default: the first card open, others closed. */
    readonly reset: () => void;
} {
    const [chosen, setChosen] = React.useState<string | null | undefined>(
        undefined,
    );
    const openId =
        chosen === undefined
            ? (ids[0] ?? null)
            : chosen !== null && ids.includes(chosen)
              ? chosen
              : null;
    const toggle = React.useCallback(
        (id: string) => setChosen(openId === id ? null : id),
        [openId],
    );
    const open = React.useCallback((id: string) => setChosen(id), []);
    const reset = React.useCallback(() => setChosen(undefined), []);
    return { openId, toggle, open, reset };
}
