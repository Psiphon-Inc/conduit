/*
 * Copyright (c) 2024, Psiphon Inc.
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
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import * as Linking from "expo-linking";
import type { Href } from "expo-router";
import { useRouter } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, Switch, Text, View } from "react-native";
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import {
    SharedValue,
    useDerivedValue,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { SkinPicker } from "@/src/appearance/SkinPicker";
import { MBToBytes, bytesToMB } from "@/src/common/utils";
import { AnimatedText } from "@/src/components/AnimatedText";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { DropdownSection } from "@/src/components/DropdownSection";
import { EditableConduitAlias } from "@/src/components/EditableConduitAlias";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { GitHash } from "@/src/components/GitHash";
import { Icon } from "@/src/components/Icon";
import { ReducedUsageWindow } from "@/src/components/ReducedUsageWindow";
import { RestartConfirmation } from "@/src/components/RestartConfirmation";
import { RyveCallToAction } from "@/src/components/RyveCallToAction";
import {
    APPLE_STANDARD_EULA_URL,
    INPROXY_MAX_CLIENTS_MAX,
    INPROXY_MAX_CLIENTS_TOTAL_MAX,
    INPROXY_MAX_MBPS_PER_PEER_MAX,
    INPROXY_MIN_PERSONAL_CLIENTS,
    PRIVACY_POLICY_URL,
    TERMS_OF_USE_URL,
} from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import { useInproxyContext } from "@/src/inproxy/context";
import { useInproxyStatus } from "@/src/inproxy/hooks";
import {
    DEFAULT_REDUCED_END_INDEX,
    DEFAULT_REDUCED_START_INDEX,
    convertLocalTimeToUtc,
    convertUtcTimeToLocal,
    formatTimeIndex,
    parseTimeIndex,
} from "@/src/inproxy/reducedUsageTime";
import type { RuntimeSettingsValues } from "@/src/inproxy/runtimeSettings";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";
import { InproxyParameters } from "@/src/inproxy/types";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";
import { playSound, setSoundEnabled, useSoundEnabled } from "@/src/sound";
import { palette } from "@/src/styles";

// ---------------------------------------------------------------------------
// LocalConduitSettingsCard — expandable card for phone-hosted conduit (Android)
// ---------------------------------------------------------------------------

const SETTINGS_HORIZONTAL_PADDING = 16;

function LocalConduitSettingsCard({
    expanded,
    setExpanded,
    isRunning,
    inproxyParameters,
    stagedParameters,
    displayTotalMBps,
    reducedExpanded,
    setReducedExpanded,
    reducedTimeError,
    reducedStartIndex,
    reducedEndIndex,
    reducedEnabled,
    modifiedReducedStartTime,
    modifiedReducedEndTime,
    combinedPeersLimitExceeded,
    updateMaxClients,
    updateMaxPersonalClients,
    updateLimitBytesPerSecond,
    updateReducedMaxClients,
    updateReducedLimitBytesPerSecond,
    scrollRef,
    ensureReducedWindowDefaults,
    disableReducedWindow,
    showReducedSelector,
    onReducedTimesChange,
}: {
    expanded: boolean;
    setExpanded: React.Dispatch<React.SetStateAction<boolean>>;
    isRunning: boolean;
    inproxyParameters: InproxyParameters;
    stagedParameters: RuntimeSettingsValues;
    displayTotalMBps: SharedValue<string>;
    reducedExpanded: boolean;
    setReducedExpanded: React.Dispatch<React.SetStateAction<boolean>>;
    reducedTimeError: null | "format" | "range";
    reducedStartIndex: SharedValue<number>;
    reducedEndIndex: SharedValue<number>;
    reducedEnabled: SharedValue<boolean>;
    modifiedReducedStartTime: SharedValue<string>;
    modifiedReducedEndTime: SharedValue<string>;
    combinedPeersLimitExceeded: boolean;
    updateMaxClients: (v: number) => Promise<void>;
    updateMaxPersonalClients: (v: number) => Promise<void>;
    updateLimitBytesPerSecond: (v: number) => Promise<void>;
    updateReducedMaxClients: (v: number) => Promise<void>;
    updateReducedLimitBytesPerSecond: (v: number) => Promise<void>;
    scrollRef: React.RefObject<any>;
    ensureReducedWindowDefaults: () => void;
    disableReducedWindow: () => void;
    showReducedSelector: boolean;
    onReducedTimesChange: () => void;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();

    const statusLabel = isRunning ? "ON" : "OFF";
    const statusColor = isRunning ? palette.peach : skin.text;
    const expandedLineItemStyle = [
        ss.paddedHorizontal,
        ss.row,
        ss.height60,
        ss.greyBorderBottom,
    ];

    return (
        <View
            style={[
                ss.greyBorderBottom,
                ss.padded,
                {
                    minHeight: 60,
                    paddingHorizontal: SETTINGS_HORIZONTAL_PADDING,
                },
            ]}
        >
            <View style={[ss.column, { gap: 2 }]}>
                <Pressable
                    testID="settings-local-expand"
                    onPress={() => setExpanded((v) => !v)}
                    style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        minHeight: 40,
                    }}
                >
                    <Text style={[ss.bodyFont, ss.blackText]}>
                        Local Station
                    </Text>
                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                        }}
                    >
                        <Text
                            style={[
                                ss.bodyFont,
                                {
                                    color: statusColor,
                                    textShadowColor: isRunning
                                        ? palette.peach
                                        : "transparent",
                                    textShadowOffset: { width: 0, height: 0 },
                                    textShadowRadius: isRunning ? 8 : 0,
                                },
                            ]}
                        >
                            {statusLabel}
                        </Text>
                        <View
                            style={{
                                transform: [
                                    { rotate: expanded ? "180deg" : "0deg" },
                                ],
                            }}
                        >
                            <Icon
                                name="chevron-down"
                                color={skin.text}
                                size={16}
                            />
                        </View>
                    </View>
                </Pressable>

                {expanded ? (
                    <DropdownSection>
                        <EditableNumberSlider
                            label={t("MAX_PUBLIC_PEERS_I18N.string")}
                            originalValue={inproxyParameters.maxClients}
                            stagedValue={stagedParameters.maxClients}
                            min={1}
                            max={INPROXY_MAX_CLIENTS_MAX}
                            style={[...expandedLineItemStyle, ss.alignCenter]}
                            onChange={updateMaxClients}
                            scrollRef={scrollRef}
                        />
                        <EditableNumberSlider
                            label={t("MAX_PERSONAL_PEERS_I18N.string")}
                            originalValue={inproxyParameters.maxPersonalClients}
                            stagedValue={stagedParameters.maxPersonalClients}
                            min={
                                inproxyParameters.personalCompartmentId
                                    ? INPROXY_MIN_PERSONAL_CLIENTS
                                    : 0
                            }
                            max={INPROXY_MAX_CLIENTS_MAX}
                            style={[...expandedLineItemStyle, ss.alignCenter]}
                            onChange={updateMaxPersonalClients}
                            scrollRef={scrollRef}
                        />
                        <Text
                            style={[
                                ss.bodyFont,
                                ss.blackText,
                                {
                                    opacity: 0.7,
                                    marginTop: 4,
                                    marginBottom: 2,
                                    paddingHorizontal: 10,
                                    fontSize: 12,
                                },
                            ]}
                        >
                            {t("MAX_TOTAL_PEERS_NOTE_I18N.string", {
                                max: INPROXY_MAX_CLIENTS_TOTAL_MAX,
                            })}
                        </Text>
                        {combinedPeersLimitExceeded ? (
                            <Text
                                style={[
                                    ss.bodyFont,
                                    {
                                        color: palette.red,
                                        marginTop: 4,
                                        marginBottom: 6,
                                        paddingHorizontal: 10,
                                        fontSize: 12,
                                    },
                                ]}
                            >
                                {t("MAX_TOTAL_PEERS_ERROR_I18N.string", {
                                    max: INPROXY_MAX_CLIENTS_TOTAL_MAX,
                                })}
                            </Text>
                        ) : null}
                        <EditableNumberSlider
                            label={t("MAX_MBPS_PER_PEER_I18N.string")}
                            originalValue={bytesToMB(
                                inproxyParameters.limitUpstreamBytesPerSecond,
                            )}
                            stagedValue={bytesToMB(
                                stagedParameters.limitUpstreamBytesPerSecond,
                            )}
                            min={2}
                            max={INPROXY_MAX_MBPS_PER_PEER_MAX}
                            style={[...expandedLineItemStyle, ss.alignCenter]}
                            onChange={updateLimitBytesPerSecond}
                            scrollRef={scrollRef}
                        />
                        <View
                            style={[
                                ...expandedLineItemStyle,
                                ss.flex,
                                ss.alignCenter,
                                ss.justifySpaceBetween,
                            ]}
                        >
                            <Text style={[ss.bodyFont, ss.blackText]}>
                                {t("REQUIRED_BANDWIDTH_I18N.string")}
                            </Text>
                            <AnimatedText
                                text={displayTotalMBps}
                                color={skin.text}
                                fontFamily={ss.bodyFont.fontFamily}
                                fontSize={ss.bodyFont.fontSize}
                            />
                        </View>
                        <ReducedUsageWindow
                            reducedExpanded={reducedExpanded}
                            setReducedExpanded={setReducedExpanded}
                            reducedTimeError={reducedTimeError}
                            reducedStartIndex={reducedStartIndex}
                            reducedEndIndex={reducedEndIndex}
                            reducedEnabled={reducedEnabled}
                            modifiedReducedStartTime={modifiedReducedStartTime}
                            modifiedReducedEndTime={modifiedReducedEndTime}
                            inproxyParameters={inproxyParameters}
                            stagedParameters={stagedParameters}
                            onTimesChange={onReducedTimesChange}
                            updateReducedMaxClients={updateReducedMaxClients}
                            updateReducedLimitBytesPerSecond={
                                updateReducedLimitBytesPerSecond
                            }
                            scrollRef={scrollRef}
                            ensureReducedWindowDefaults={
                                ensureReducedWindowDefaults
                            }
                            disableReducedWindow={disableReducedWindow}
                            showSelector={showReducedSelector}
                        />
                    </DropdownSection>
                ) : null}
            </View>
        </View>
    );
}

// ---------------------------------------------------------------------------
// ConduitSettings — main settings screen
// ---------------------------------------------------------------------------

export function ConduitSettings({
    inline = false,
    initialSection = null,
}: {
    inline?: boolean;
    /** `quiet-hours` opens Local Station so its reduced-usage window is visible. */
    initialSection?: "quiet-hours" | null;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const router = useRouter();

    const {
        inproxyParameters,
        isPersonalPairingReady: isLocalPersonalPairingReady,
        sendFeedback,
    } = useInproxyContext();
    const { owner: runtimeSettings, state: runtimeState } =
        useInproxyRuntimeSettings();
    const { data: inproxyStatus } = useInproxyStatus();
    const { data: conduitName } = useConduitName();
    const soundEnabled = useSoundEnabled();
    const showLocalConduitSettings = Platform.OS !== "ios";
    const {
        openPersonalPairingModal,
        openRyveClaimModal,
        isPersonalPairingPreparing,
        isPersonalPairingShareReady,
        hostedRyveClaim,
    } = useConduitActions();
    const showPersonalPairingSettingsAction =
        Platform.OS !== "ios" || isPersonalPairingShareReady;
    const hostedRewardsLabel =
        Platform.OS === "android"
            ? t("HOSTED_REWARDS_I18N.string")
            : t("REWARDS_I18N.string");
    const localRewardsLabel = t("LOCAL_REWARDS_I18N.string");
    const termsOfUseUrl =
        Platform.OS === "ios" ? APPLE_STANDARD_EULA_URL : TERMS_OF_USE_URL;

    const hasStagedChanges = runtimeState.dirty || runtimeState.error !== null;
    const [localSettingsExpanded, setLocalSettingsExpanded] = React.useState(
        initialSection === "quiet-hours",
    );
    const [showReducedSelector, setShowReducedSelector] = React.useState(false);
    const [showDiagnosticThanks, setShowDiagnosticThanks] =
        React.useState(false);
    const localStationIsRunning = inproxyStatus === "RUNNING";
    const settingsPaddedStyle = [
        ss.padded,
        { paddingHorizontal: SETTINGS_HORIZONTAL_PADDING },
    ];
    const settingsLineItemStyle = [
        ss.padded,
        ss.row,
        ss.height60,
        { paddingHorizontal: SETTINGS_HORIZONTAL_PADDING },
    ];

    const storedReducedStart = inproxyParameters.reducedStartTime
        ? convertUtcTimeToLocal(inproxyParameters.reducedStartTime)
        : "";
    const storedReducedEnd = inproxyParameters.reducedEndTime
        ? convertUtcTimeToLocal(inproxyParameters.reducedEndTime)
        : "";
    const storedReducedEnabled =
        storedReducedStart.length > 0 && storedReducedEnd.length > 0;

    const [reducedExpanded, setReducedExpanded] = React.useState(false);
    // Reveal the existing reduced-usage controls without staging a schedule;
    // the user still chooses Edit there (replaces this interim path).
    React.useEffect(() => {
        if (initialSection === "quiet-hours") setLocalSettingsExpanded(true);
    }, [initialSection]);
    const combinedPeersLimitExceeded =
        runtimeState.desired.maxClients +
            runtimeState.desired.maxPersonalClients >
        INPROXY_MAX_CLIENTS_TOTAL_MAX;
    const reducedStartIndex = useSharedValue(
        parseTimeIndex(storedReducedStart) ?? DEFAULT_REDUCED_START_INDEX,
    );
    const reducedEndIndex = useSharedValue(
        parseTimeIndex(storedReducedEnd) ?? DEFAULT_REDUCED_END_INDEX,
    );
    const [reducedTimeError, setReducedTimeError] = React.useState<
        null | "format" | "range"
    >(null);

    React.useEffect(() => {
        if (!showDiagnosticThanks) {
            return;
        }

        const timeoutId = setTimeout(() => {
            setShowDiagnosticThanks(false);
        }, 5000);

        return () => {
            clearTimeout(timeoutId);
        };
    }, [showDiagnosticThanks]);

    const reducedTimePattern = React.useMemo(
        () => /^([01]\d|2[0-3]):([0-5]\d)$/,
        [],
    );

    function getReducedTimeErrorKey(startTime: string, endTime: string) {
        const startNormalized = startTime.trim();
        const endNormalized = endTime.trim();
        const reducedActive =
            startNormalized.length > 0 || endNormalized.length > 0;
        if (!reducedActive) {
            return null;
        }
        if (
            !reducedTimePattern.test(startNormalized) ||
            !reducedTimePattern.test(endNormalized)
        ) {
            return "format";
        }
        const startIndex = parseTimeIndex(startNormalized);
        const endIndex = parseTimeIndex(endNormalized);
        if (startIndex === null || endIndex === null) {
            return "format";
        }
        if (startIndex === endIndex) {
            return "range";
        }
        return null;
    }

    const modifiedMaxPeers = useSharedValue(inproxyParameters.maxClients);
    const modifiedMaxPersonalPeers = useSharedValue(
        inproxyParameters.maxPersonalClients,
    );
    const modifiedMaxMBps = useSharedValue(
        bytesToMB(inproxyParameters.limitUpstreamBytesPerSecond),
    );
    const modifiedReducedMaxPeers = useSharedValue(
        inproxyParameters.reducedMaxClients ?? inproxyParameters.maxClients,
    );
    const modifiedReducedMaxMBps = useSharedValue(
        bytesToMB(
            inproxyParameters.reducedLimitUpstreamBytesPerSecond ??
                inproxyParameters.limitUpstreamBytesPerSecond,
        ),
    );
    const modifiedReducedStartTime = useSharedValue(storedReducedStart);
    const modifiedReducedEndTime = useSharedValue(storedReducedEnd);
    const reducedEnabled = useSharedValue(storedReducedEnabled);
    const displayTotalMBps = useDerivedValue(() => {
        return `${(modifiedMaxPeers.value + modifiedMaxPersonalPeers.value) * modifiedMaxMBps.value} MB/s`;
    });
    const applyChangesNoteOpacity = useSharedValue(0);
    React.useEffect(() => {
        applyChangesNoteOpacity.value = hasStagedChanges
            ? withTiming(1, { duration: 500 })
            : 0;
    }, [hasStagedChanges, applyChangesNoteOpacity]);

    const applyChangesNoteStyle = useAnimatedStyle(() => {
        return {
            opacity: applyChangesNoteOpacity.value,
        };
    });

    function syncRuntimePreview() {
        // Shared values are rendering mirrors only; the provider-scoped owner owns the edit.
        const desired = runtimeSettings.getSnapshot().desired;
        modifiedMaxPeers.value = desired.maxClients;
        modifiedMaxPersonalPeers.value = desired.maxPersonalClients;
        modifiedMaxMBps.value = bytesToMB(desired.limitUpstreamBytesPerSecond);
        modifiedReducedMaxPeers.value =
            desired.reducedMaxClients ?? desired.maxClients;
        modifiedReducedMaxMBps.value = bytesToMB(
            desired.reducedLimitUpstreamBytesPerSecond ??
                desired.limitUpstreamBytesPerSecond,
        );
        const startTime = desired.reducedStartTime
            ? convertUtcTimeToLocal(desired.reducedStartTime)
            : "";
        const endTime = desired.reducedEndTime
            ? convertUtcTimeToLocal(desired.reducedEndTime)
            : "";
        const startIndex =
            parseTimeIndex(startTime) ?? DEFAULT_REDUCED_START_INDEX;
        const endIndex = parseTimeIndex(endTime) ?? DEFAULT_REDUCED_END_INDEX;
        modifiedReducedStartTime.value = startTime;
        modifiedReducedEndTime.value = endTime;
        reducedStartIndex.value = startIndex;
        reducedEndIndex.value = endIndex;
        reducedEnabled.value = startTime.length > 0 && endTime.length > 0;
    }
    React.useEffect(() => {
        syncRuntimePreview();
    }, [runtimeState.desired]);
    React.useEffect(() => {
        setReducedTimeError(null);
    }, [
        runtimeState.desired.reducedStartTime,
        runtimeState.desired.reducedEndTime,
    ]);

    const settingsVisible = inline;

    React.useEffect(() => {
        if (!settingsVisible) {
            setShowReducedSelector(false);
            return;
        }
        setShowReducedSelector(false);
        const timer = setTimeout(() => {
            setShowReducedSelector(true);
        }, 300);
        return () => clearTimeout(timer);
    }, [settingsVisible]);

    async function updateInproxyMaxClients(newValue: number) {
        modifiedMaxPeers.value = newValue;
        runtimeSettings.stage({ maxClients: newValue });
    }

    async function updateInproxyMaxPersonalClients(newValue: number) {
        modifiedMaxPersonalPeers.value = newValue;
        runtimeSettings.stage({ maxPersonalClients: newValue });
    }

    async function updateInproxyLimitBytesPerSecond(newValue: number) {
        modifiedMaxMBps.value = newValue;
        runtimeSettings.stage({
            limitUpstreamBytesPerSecond: MBToBytes(newValue),
            limitDownstreamBytesPerSecond: MBToBytes(newValue),
        });
    }

    async function updateReducedMaxClients(newValue: number) {
        modifiedReducedMaxPeers.value = newValue;
        runtimeSettings.stage({ reducedMaxClients: newValue });
    }

    async function updateReducedLimitBytesPerSecond(newValue: number) {
        modifiedReducedMaxMBps.value = newValue;
        runtimeSettings.stage({
            reducedLimitUpstreamBytesPerSecond: MBToBytes(newValue),
            reducedLimitDownstreamBytesPerSecond: MBToBytes(newValue),
        });
    }

    function ensureReducedWindowDefaults() {
        let startLabel = modifiedReducedStartTime.value.trim();
        let endLabel = modifiedReducedEndTime.value.trim();
        let startValue = reducedStartIndex.value;
        let endValue = reducedEndIndex.value;

        if (startLabel.length === 0) {
            startValue = DEFAULT_REDUCED_START_INDEX;
            startLabel = formatTimeIndex(startValue);
        } else {
            const parsedStart = parseTimeIndex(startLabel);
            if (parsedStart !== null) {
                startValue = parsedStart;
            }
        }

        if (endLabel.length === 0) {
            endValue = DEFAULT_REDUCED_END_INDEX;
            endLabel = formatTimeIndex(endValue);
        } else {
            const parsedEnd = parseTimeIndex(endLabel);
            if (parsedEnd !== null) {
                endValue = parsedEnd;
            }
        }

        reducedStartIndex.value = startValue;
        reducedEndIndex.value = endValue;
        modifiedReducedStartTime.value = startLabel;
        modifiedReducedEndTime.value = endLabel;
        reducedEnabled.value = startLabel.length > 0 && endLabel.length > 0;
        stageReducedTimes();
    }

    function stageReducedTimes() {
        runtimeSettings.stage({
            reducedStartTime: convertLocalTimeToUtc(
                modifiedReducedStartTime.value,
            ),
            reducedEndTime: convertLocalTimeToUtc(modifiedReducedEndTime.value),
            reducedMaxClients: modifiedReducedMaxPeers.value,
            reducedLimitUpstreamBytesPerSecond: MBToBytes(
                modifiedReducedMaxMBps.value,
            ),
            reducedLimitDownstreamBytesPerSecond:
                runtimeState.desired.reducedLimitDownstreamBytesPerSecond ??
                MBToBytes(modifiedReducedMaxMBps.value),
        });
    }

    function disableReducedWindow() {
        runtimeSettings.stage({
            reducedStartTime: undefined,
            reducedEndTime: undefined,
            reducedMaxClients: undefined,
            reducedLimitUpstreamBytesPerSecond: undefined,
            reducedLimitDownstreamBytesPerSecond: undefined,
        });
        setReducedExpanded(false);
        reducedStartIndex.value = DEFAULT_REDUCED_START_INDEX;
        reducedEndIndex.value = DEFAULT_REDUCED_END_INDEX;
        modifiedReducedStartTime.value = "";
        modifiedReducedEndTime.value = "";
        reducedEnabled.value = false;
        setReducedTimeError(null);
    }

    async function onSavePress() {
        if (!runtimeSettings.getSnapshot().dirty && runtimeState.error === null)
            return;
        const reducedStartNormalized = modifiedReducedStartTime.value.trim();
        const reducedEndNormalized = modifiedReducedEndTime.value.trim();
        const reducedTimeErrorKey = getReducedTimeErrorKey(
            reducedStartNormalized,
            reducedEndNormalized,
        );
        if (reducedTimeErrorKey) {
            setReducedTimeError(reducedTimeErrorKey);
            return;
        }
        if (reducedTimeError) {
            setReducedTimeError(null);
        }
        if (combinedPeersLimitExceeded) {
            return;
        }
        runtimeSettings.release();
    }

    function onSendDiagnosticPress() {
        void sendFeedback();
        setShowDiagnosticThanks(true);
    }

    function onSoundEnabledToggle(enabled: boolean) {
        void setSoundEnabled(enabled);
        if (enabled) {
            // Audible sample of the new setting.
            playSound("successConfirm");
        }
    }

    function renderSettingsAction({
        icon,
        label,
        subtitle,
        onPress,
        disabled = false,
        testID,
    }: {
        icon: React.ReactNode;
        label: string;
        subtitle?: string;
        onPress: () => void;
        disabled?: boolean;
        testID?: string;
    }) {
        return (
            <Pressable
                testID={testID}
                onPress={onPress}
                disabled={disabled}
                style={[
                    ...settingsLineItemStyle,
                    ss.justifySpaceBetween,
                    {
                        flexDirection: "row",
                        alignItems: "center",
                        opacity: disabled ? 0.65 : 1,
                    },
                ]}
            >
                <View style={[ss.row, ss.alignCenter, ss.flex, { gap: 10 }]}>
                    {icon}
                    <View style={[ss.column, ss.flex, { gap: 4 }]}>
                        <Text style={[ss.bodyFont, ss.blackText]}>{label}</Text>
                        {subtitle ? (
                            <Text
                                style={[
                                    ss.tinyFont,
                                    ss.blackText,
                                    { opacity: 0.7 },
                                ]}
                            >
                                {subtitle}
                            </Text>
                        ) : null}
                    </View>
                </View>
                <Icon
                    name="chevron-right"
                    color={disabled ? palette.lightGrey : skin.text}
                    size={16}
                />
            </Pressable>
        );
    }

    const scrollRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollRef, inline);
    const navigationPadding = useNavigationScrollPadding();
    const canSaveChanges =
        (hasStagedChanges || runtimeState.error !== null) &&
        !combinedPeersLimitExceeded &&
        runtimeState.ready &&
        runtimeState.phase !== "applying" &&
        isLocalPersonalPairingReady;

    if (
        runtimeState.phase === "confirming" ||
        (runtimeState.phase === "applying" && runtimeState.restartConfirmed)
    ) {
        return (
            <RestartConfirmation
                pending={runtimeState.phase === "applying"}
                onConfirm={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    runtimeSettings.confirm();
                }}
                onCancel={() => {
                    runtimeSettings.cancel();
                    syncRuntimePreview();
                }}
            />
        );
    }

    return (
        <View style={[ss.flex]}>
            {/* Header */}
            <View
                style={[
                    ...settingsPaddedStyle,
                    ss.greyBorderBottom,
                    ss.row,
                    ss.alignCenter,
                    ss.justifySpaceBetween,
                ]}
            >
                <Text
                    style={[
                        ss.blackText,
                        ss.extraLargeFont,
                        { fontFamily: "JuraBold" },
                    ]}
                >
                    {t("SETTINGS_I18N.string")}
                </Text>

                <View style={[ss.row, ss.alignCenter, { gap: 12 }]}>
                    {showLocalConduitSettings ? (
                        <Animated.View
                            style={[
                                ss.row,
                                ss.alignCenter,
                                applyChangesNoteStyle,
                            ]}
                        >
                            <Pressable
                                testID="settings-save"
                                onPress={() => void onSavePress()}
                                disabled={!canSaveChanges}
                                style={({ pressed }) => [
                                    ss.rounded10,
                                    {
                                        backgroundColor: hasStagedChanges
                                            ? skin.strongSurface
                                            : "transparent",
                                        opacity:
                                            canSaveChanges && pressed
                                                ? 0.85
                                                : hasStagedChanges &&
                                                    combinedPeersLimitExceeded
                                                  ? 0.4
                                                  : 1,
                                        paddingHorizontal: hasStagedChanges
                                            ? 12
                                            : 0,
                                        paddingVertical: hasStagedChanges
                                            ? 7
                                            : 0,
                                    },
                                ]}
                            >
                                {hasStagedChanges ? (
                                    <Text
                                        style={[
                                            ss.bodyFont,
                                            {
                                                color: palette.white,
                                            },
                                        ]}
                                    >
                                        {t("SAVE_I18N.string")}
                                    </Text>
                                ) : null}
                            </Pressable>
                        </Animated.View>
                    ) : null}

                    {/* Close button removed — use bottom navigation */}
                </View>
            </View>

            {/* Scrollable body */}
            {showLocalConduitSettings && runtimeState.error ? (
                <Text
                    accessibilityRole="alert"
                    style={[ss.bodyFont, { color: palette.red }]}
                >
                    {t(
                        runtimeState.error === "invalid"
                            ? "RUNTIME_SETTINGS_INVALID_I18N.string"
                            : runtimeState.error === "load-failed"
                              ? "RUNTIME_SETTINGS_LOAD_FAILED_I18N.string"
                              : "RUNTIME_SETTINGS_FAILED_I18N.string",
                    )}
                </Text>
            ) : null}
            {showLocalConduitSettings &&
            runtimeState.error === "load-failed" ? (
                <Pressable
                    testID="settings-runtime-reload"
                    accessibilityRole="button"
                    onPress={() => runtimeSettings.reload()}
                    style={[ss.padded]}
                >
                    <Text style={[ss.bodyFont, ss.blackText]}>
                        {t("TRY_AGAIN_I18N.string")}
                    </Text>
                </Pressable>
            ) : null}
            <GestureHandlerRootView>
                <ScrollView
                    {...navigationScroll}
                    contentContainerStyle={{
                        width: "100%",
                        flexGrow: 1,
                        ...(inline ? navigationPadding : {}),
                    }}
                    ref={scrollRef}
                >
                    {/* Editable name */}
                    <View
                        style={[
                            ...settingsPaddedStyle,
                            { minHeight: 60, justifyContent: "center" },
                        ]}
                    >
                        <EditableConduitAlias
                            fallbackName={t("CONDUIT_STATION_I18N.string")}
                            fontSize={18}
                            labelBackground={skin.surface}
                        />
                    </View>

                    {/* Local conduit settings (Android only) */}
                    {showLocalConduitSettings ? (
                        <LocalConduitSettingsCard
                            expanded={localSettingsExpanded}
                            setExpanded={setLocalSettingsExpanded}
                            isRunning={localStationIsRunning}
                            inproxyParameters={inproxyParameters}
                            stagedParameters={runtimeState.desired}
                            onReducedTimesChange={stageReducedTimes}
                            displayTotalMBps={displayTotalMBps}
                            reducedExpanded={reducedExpanded}
                            setReducedExpanded={setReducedExpanded}
                            reducedTimeError={reducedTimeError}
                            reducedStartIndex={reducedStartIndex}
                            reducedEndIndex={reducedEndIndex}
                            reducedEnabled={reducedEnabled}
                            modifiedReducedStartTime={modifiedReducedStartTime}
                            modifiedReducedEndTime={modifiedReducedEndTime}
                            combinedPeersLimitExceeded={
                                combinedPeersLimitExceeded
                            }
                            updateMaxClients={updateInproxyMaxClients}
                            updateMaxPersonalClients={
                                updateInproxyMaxPersonalClients
                            }
                            updateLimitBytesPerSecond={
                                updateInproxyLimitBytesPerSecond
                            }
                            updateReducedMaxClients={updateReducedMaxClients}
                            updateReducedLimitBytesPerSecond={
                                updateReducedLimitBytesPerSecond
                            }
                            scrollRef={scrollRef}
                            ensureReducedWindowDefaults={
                                ensureReducedWindowDefaults
                            }
                            disableReducedWindow={disableReducedWindow}
                            showReducedSelector={showReducedSelector}
                        />
                    ) : null}

                    {/* Personal Pairing */}
                    {showPersonalPairingSettingsAction
                        ? renderSettingsAction({
                              icon: (
                                  <ExpoImage
                                      source={require("@/assets/images/icons/p2p_24px.svg")}
                                      tintColor={skin.text}
                                      style={{ width: 20, height: 20 }}
                                      contentFit="contain"
                                  />
                              ),
                              label: t("SETTINGS_PERSONAL_PAIRING_I18N.string"),
                              subtitle: isPersonalPairingPreparing
                                  ? t("PREPARING_PERSONAL_PAIRING_I18N.string")
                                  : t(
                                        "SETTINGS_PERSONAL_PAIRING_DESCRIPTION_I18N.string",
                                    ),
                              onPress: () => openPersonalPairingModal(),
                          })
                        : null}

                    {/* Claim hosted rewards */}
                    {hostedRyveClaim
                        ? renderSettingsAction({
                              icon: (
                                  <ExpoImage
                                      source={require("@/assets/images/icons/ryve.svg")}
                                      tintColor={skin.text}
                                      style={{ width: 20, height: 20 }}
                                      contentFit="contain"
                                  />
                              ),
                              label: hostedRewardsLabel,
                              subtitle: t("CLAIM_REWARDS_IN_RYVE_I18N.string"),
                              onPress: () =>
                                  openRyveClaimModal(
                                      hostedRyveClaim,
                                      conduitName,
                                  ),
                          })
                        : null}

                    {/* Claim local rewards (Android only) */}
                    {Platform.OS === "android" ? (
                        <RyveCallToAction
                            triggerLabel={localRewardsLabel}
                            renderTrigger={(onPress) =>
                                renderSettingsAction({
                                    icon: (
                                        <ExpoImage
                                            source={require("@/assets/images/icons/ryve.svg")}
                                            tintColor={skin.text}
                                            style={{ width: 20, height: 20 }}
                                            contentFit="contain"
                                        />
                                    ),
                                    label: localRewardsLabel,
                                    subtitle: t(
                                        "CLAIM_REWARDS_IN_RYVE_I18N.string",
                                    ),
                                    onPress,
                                })
                            }
                        />
                    ) : null}

                    {renderSettingsAction({
                        icon: (
                            <ExpoImage
                                source={require("@/assets/images/icons/account.svg")}
                                tintColor={skin.text}
                                style={{ width: 20, height: 20 }}
                                contentFit="contain"
                            />
                        ),
                        label: t("ACCOUNT_I18N.string"),
                        subtitle: t("ACCOUNT_SETTINGS_DESCRIPTION_I18N.string"),
                        onPress: () => router.push("/(app)/account" as Href),
                        testID: "settings-account",
                    })}

                    <SkinPicker />
                    {/* Sound effects toggle */}
                    <View
                        style={[
                            ...settingsLineItemStyle,
                            ss.justifySpaceBetween,
                            {
                                flexDirection: "row",
                                alignItems: "center",
                            },
                        ]}
                    >
                        <View style={[ss.row, ss.alignCenter, { gap: 10 }]}>
                            <Icon name="speaker" color={skin.text} size={20} />
                            <Text style={[ss.bodyFont, ss.blackText]}>
                                {t("SETTINGS_SOUND_EFFECTS_I18N.string")}
                            </Text>
                        </View>
                        <Switch
                            testID="settings-sound-toggle"
                            value={soundEnabled}
                            onValueChange={onSoundEnabledToggle}
                            trackColor={{ true: skin.switchActiveTrack }}
                            thumbColor={palette.white}
                        />
                    </View>

                    {renderSettingsAction({
                        icon: (
                            <Icon name="question" color={skin.text} size={20} />
                        ),
                        label: t("MORE_INFO_I18N.string"),
                        onPress: () => router.push("/(app)/onboarding"),
                        testID: "settings-more-info",
                    })}

                    {Platform.OS !== "ios"
                        ? renderSettingsAction({
                              icon: (
                                  <Icon
                                      name="send"
                                      color={skin.text}
                                      size={20}
                                  />
                              ),
                              label: showDiagnosticThanks
                                  ? t("SENT_THANK_YOU_I18N.string")
                                  : t("SEND_DIAGNOSTIC_I18N.string"),
                              onPress: onSendDiagnosticPress,
                              disabled: showDiagnosticThanks,
                              testID: "settings-diagnostic",
                          })
                        : null}

                    {/* Legal */}
                    <View
                        style={[
                            ...settingsPaddedStyle,
                            ss.row,
                            ss.alignCenter,
                            {
                                gap: 6,
                                marginTop: 20,
                                paddingVertical: 0,
                            },
                        ]}
                    >
                        <View
                            style={{
                                width: 12,
                                height: 1,
                                backgroundColor: "rgba(0, 0, 0, 0.32)",
                            }}
                        />
                        <Text style={[ss.tinyFont, ss.lightGreyText]}>
                            {t("LEGAL_I18N.string")}
                        </Text>
                        <View
                            style={{
                                flex: 1,
                                height: 1,
                                backgroundColor: "rgba(0, 0, 0, 0.32)",
                            }}
                        />
                    </View>

                    {renderSettingsAction({
                        icon: (
                            <Icon name="shield" color={skin.text} size={20} />
                        ),
                        label: t("PRIVACY_POLICY_I18N.string"),
                        onPress: () => void Linking.openURL(PRIVACY_POLICY_URL),
                    })}

                    {renderSettingsAction({
                        icon: (
                            <Icon name="notepad" color={skin.text} size={20} />
                        ),
                        label: t("TERMS_OF_USE_I18N.string"),
                        onPress: () => void Linking.openURL(termsOfUseUrl),
                    })}

                    <View style={{ flexGrow: 1, minHeight: 30 }} />

                    {/* App version */}
                    <View
                        style={[
                            ...settingsPaddedStyle,
                            {
                                alignItems: "flex-end",
                                paddingTop: 20,
                                paddingBottom: 16,
                            },
                        ]}
                    >
                        <GitHash />
                    </View>
                </ScrollView>
            </GestureHandlerRootView>
        </View>
    );
}
