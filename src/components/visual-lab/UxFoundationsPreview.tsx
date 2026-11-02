import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import {
    Pressable,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    View,
} from "react-native";

import {
    AppAppearanceProvider,
    useAppAppearance,
} from "@/src/appearance/AppAppearance";
import { SkinPicker } from "@/src/appearance/SkinPicker";
import { type AppSkinId } from "@/src/appearance/appSkins";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import { type NavigationTab } from "@/src/components/nav/navigationPolicy";
import { BlurGlassScope } from "@/src/components/ui/BlurGlass";
import { Button } from "@/src/components/ui/Button";
import { GlassSurface } from "@/src/components/ui/GlassSurface";
import { ListRow } from "@/src/components/ui/ListRow";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import { SegmentedControl } from "@/src/components/ui/SegmentedControl";
import { ToastProvider, useToast } from "@/src/components/ui/Toast";
import { useReducedMotionPreference } from "@/src/hooks";
import {
    NavigationClearanceProvider,
    useNavigationClearance,
    useNavigationScrollPadding,
    usePublishNavigationClearance,
} from "@/src/layout/NavigationClearance";
import { useLayoutMode } from "@/src/layout/appLayout";
import { sharedStyles } from "@/src/styles";

function PendingDialog() {
    const { skin } = useAppAppearance();
    const { closeModal, completeModal } = useModal();
    const { showToast } = useToast();
    return (
        <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
            <Pressable
                testID="pending-scrim"
                tabIndex={-1}
                aria-hidden
                accessible={false}
                focusable={false}
                style={[
                    StyleSheet.absoluteFill,
                    { backgroundColor: "rgba(0,0,0,0.5)" },
                ]}
                onPress={closeModal}
            />
            <GlassSurface
                style={{
                    gap: 12,
                    width: "100%",
                    maxWidth: 672,
                    alignSelf: "center",
                    backgroundColor: skin.sharedSurface,
                }}
            >
                <ScreenHeader title="Pending action" />
                <Button
                    label="Cancel"
                    testID="dialog-cancel"
                    variant="secondary"
                    onPress={closeModal}
                />
                <Button
                    label="Copy pairing link (preview)"
                    onPress={() =>
                        showToast("Pairing link copied", {
                            action: {
                                label: "Toast action",
                                onPress: () => showToast("Action completed"),
                            },
                        })
                    }
                />
                <Button label="Complete action" onPress={completeModal} />
            </GlassSurface>
        </View>
    );
}

function FoundationsContent() {
    const { skin, preference } = useAppAppearance();
    const layout = useLayoutMode();
    const clearance = useNavigationClearance();
    const scrollPadding = useNavigationScrollPadding();
    const reducedMotion = useReducedMotionPreference();
    const { showToast } = useToast();
    const { openModal, isOpen } = useModal();
    const [activeTab, setActiveTab] = React.useState<NavigationTab>("home");
    const scrollRef = React.useRef<ScrollView>(null);
    const [segment, setSegment] = React.useState("first");
    const [enabled, setEnabled] = React.useState(true);
    const [presses, setPresses] = React.useState(0);
    const publish = usePublishNavigationClearance();
    const [navHeight, setNavHeight] = React.useState(56);
    React.useEffect(() => {
        publish(navHeight + 24);
    }, [navHeight, publish]);
    const navigation = (
        <View
            pointerEvents={isOpen ? "none" : "box-none"}
            // As AppBottomNav: inert beneath the modal scrim, not hidden.
            aria-hidden={isOpen ? true : undefined}
            accessibilityElementsHidden={isOpen}
            importantForAccessibility={isOpen ? "no-hide-descendants" : "auto"}
            style={{
                position: "absolute",
                bottom: 8,
                left: 0,
                right: 0,
            }}
        >
            <FloatingBottomNav
                activeTab={activeTab}
                onLayout={(event) =>
                    setNavHeight(event.nativeEvent.layout.height)
                }
                onSelectTab={(tab) => {
                    if (tab === activeTab)
                        scrollRef.current?.scrollTo({
                            y: 0,
                            animated: !reducedMotion,
                        });
                    setActiveTab(tab);
                }}
                onOpenRyve={() => showToast("Open Ryve action invoked")}
            />
        </View>
    );
    return (
        <View style={{ flex: 1 }} testID="ux-foundations">
            <BlurGlassScope overlay={navigation}>
                <ScreenGradient />
                <ScrollView
                    ref={scrollRef}
                    contentContainerStyle={[
                        {
                            padding: 16,
                            gap: 16,
                            width: "100%",
                            maxWidth: layout.contentMaxWidth,
                            alignSelf: "center",
                        },
                        scrollPadding,
                    ]}
                >
                    <ScreenHeader
                        title="UX foundations"
                        back={{
                            label: "Back to Settings",
                            fallbackHref: "/settings",
                        }}
                        trailing={<Text style={{ color: skin.text }}>Lab</Text>}
                    />
                    <Text
                        testID="layout-readout"
                        style={[
                            sharedStyles.mediumBodyFont,
                            { color: skin.text },
                        ]}
                    >{`${layout.mode} / ${layout.navigationPlacement} / ${layout.contentMaxWidth} / clearance ${clearance}`}</Text>
                    <Text
                        testID="appearance-readout"
                        style={{ color: skin.text }}
                    >{`${preference} / ${skin.id}`}</Text>
                    <Text testID="motion-readout" style={{ color: skin.text }}>
                        {reducedMotion ? "Reduced motion" : "Full motion"}
                    </Text>
                    <SkinPicker />
                    <GlassSurface>
                        <Text
                            style={[
                                sharedStyles.largeFont,
                                { color: skin.text },
                            ]}
                        >
                            Jura Regular — Aa 0123456789
                        </Text>
                        <Text
                            testID="jura-medium-sample"
                            style={[
                                sharedStyles.mediumBodyFont,
                                { color: skin.text },
                            ]}
                        >
                            Jura Medium — Aa 0123456789
                        </Text>
                        <Text
                            style={[
                                sharedStyles.boldFont,
                                { color: skin.text },
                            ]}
                        >
                            Jura Bold — Aa 0123456789
                        </Text>
                        <ListRow
                            label="Static row"
                            secondary="Secondary text"
                            value="Value"
                        />
                        <ListRow
                            label="Pressable row"
                            secondary="Hover and focus"
                            value="Open"
                            onPress={() => setPresses((n) => n + 1)}
                        />
                        <ListRow
                            label="Disabled row"
                            disabled
                            onPress={() => setPresses((n) => n + 1)}
                        />
                        <ListRow
                            label="Switch row"
                            trailing={
                                <View
                                    style={{
                                        minHeight: 44,
                                        minWidth: 44,
                                        justifyContent: "center",
                                    }}
                                >
                                    <Switch
                                        accessibilityLabel="Example switch"
                                        value={enabled}
                                        onValueChange={setEnabled}
                                        trackColor={{
                                            true: skin.switchActiveTrack,
                                        }}
                                    />
                                </View>
                            }
                        />
                        <ListRow
                            label="From"
                            value="10:00 pm"
                            onPress={() => showToast("Time row pressed")}
                        />
                    </GlassSurface>
                    <GlassSurface style={{ gap: 12 }}>
                        {(
                            [
                                "primary",
                                "secondary",
                                "destructive",
                                "ghost",
                            ] as const
                        ).map((variant) => (
                            <View key={variant} style={{ gap: 8 }}>
                                <Button
                                    variant={variant}
                                    label={`${variant} action`}
                                    onPress={() => setPresses((n) => n + 1)}
                                />
                                <Button
                                    variant={variant}
                                    label={`${variant} disabled`}
                                    disabled
                                    onPress={() => setPresses((n) => n + 1)}
                                />
                                <Button
                                    variant={variant}
                                    label={`${variant} loading`}
                                    loading
                                    onPress={() => setPresses((n) => n + 1)}
                                />
                            </View>
                        ))}
                        <Text testID="press-count" style={{ color: skin.text }}>
                            {presses}
                        </Text>
                    </GlassSurface>
                    <SegmentedControl
                        label="Example segments"
                        options={[
                            { value: "first", label: "First" },
                            {
                                value: "unavailable",
                                label: "Unavailable",
                                disabled: true,
                            },
                            { value: "second", label: "Second" },
                        ]}
                        value={segment}
                        onChange={setSegment}
                    />
                    <SegmentedControl
                        label="Disabled segments"
                        options={[
                            { value: "first", label: "Disabled selected" },
                            { value: "second", label: "Disabled idle" },
                        ]}
                        value="first"
                        disabled
                        onChange={setSegment}
                    />
                    <Text testID="segment-readout" style={{ color: skin.text }}>
                        {segment}
                    </Text>
                    <Button
                        label="Show toast"
                        onPress={() =>
                            showToast("Changes saved", { durationMs: 3000 })
                        }
                    />
                    <Button
                        label="Open pending modal"
                        testID="open-pending-modal"
                        onPress={() =>
                            openModal(<PendingDialog />, {
                                dismissible: false,
                                initialFocusTestID: "dialog-cancel",
                            })
                        }
                    />
                </ScrollView>
            </BlurGlassScope>
        </View>
    );
}

/** Interactive lab owns isolated memory storage; it never overwrites the user's preference. */
export function UxFoundationsPreview({
    initialSkin,
}: {
    readonly initialSkin: AppSkinId;
}) {
    const [client] = React.useState(
        () =>
            new QueryClient({
                defaultOptions: { queries: { retry: false, gcTime: Infinity } },
            }),
    );
    const [storage] = React.useState(() => {
        let value: string = initialSkin;
        return {
            getItem: async () => value,
            setItem: async (_key: string, next: string) => {
                value = next;
            },
        };
    });
    React.useEffect(() => () => client.clear(), [client]);
    return (
        <QueryClientProvider client={client}>
            <AppAppearanceProvider storage={storage}>
                <NavigationClearanceProvider>
                    <ModalProvider>
                        <ToastProvider>
                            <FoundationsContent />
                            <ModalHost />
                        </ToastProvider>
                    </ModalProvider>
                </NavigationClearanceProvider>
            </AppAppearanceProvider>
        </QueryClientProvider>
    );
}
