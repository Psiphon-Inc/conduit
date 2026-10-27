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
import { useRouter } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, Text, View } from "react-native";
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";
import {
    SharedValue,
    useDerivedValue,
    useSharedValue,
} from "react-native-reanimated";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { MBToBytes, bytesToMB } from "@/src/common/utils";
import { AnimatedText } from "@/src/components/AnimatedText";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { DropdownSection } from "@/src/components/DropdownSection";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { Icon } from "@/src/components/Icon";
import { ReducedUsageWindow } from "@/src/components/ReducedUsageWindow";
import { RestartConfirmation } from "@/src/components/RestartConfirmation";
import { resolveThisDeviceNotice } from "@/src/components/home/ThisDeviceSection";
import { useDiagnosticsAction } from "@/src/components/settings/DiagnosticsConfirmModal";
import { RuntimeSettingsNotice } from "@/src/components/settings/RuntimeSettingsNotice";
import {
    SettingsCaption,
    SettingsGroup,
    SettingsRow,
    SettingsTitle,
} from "@/src/components/settings/SettingsRows";
import {
    AccountRow,
    AppearanceRow,
    LegalRows,
    PersonalPairingRow,
    RewardsRow,
    SettingsVersion,
    SoundEffectsRow,
    StationNameRow,
} from "@/src/components/settings/SettingsSections";
import { MORE_INFO_HREF } from "@/src/components/settings/settingsRoutes";
import { Button } from "@/src/components/ui/Button";
import {
    APPLE_STANDARD_EULA_URL,
    INPROXY_MAX_CLIENTS_MAX,
    INPROXY_MAX_CLIENTS_TOTAL_MAX,
    INPROXY_MAX_MBPS_PER_PEER_MAX,
    INPROXY_MIN_PERSONAL_CLIENTS,
    TERMS_OF_USE_URL,
} from "@/src/constants";
import { useInproxyContext } from "@/src/inproxy/context";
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

// ---------------------------------------------------------------------------
// LocalStationSection — This Device › Station settings (Android). Home's This
// Device card owns the everyday limits; this keeps the working Quiet hours
// path (Home's Quiet hours row opens `?section=quiet-hours`) until .
// ---------------------------------------------------------------------------

function LocalStationSection({
    expanded,
    setExpanded,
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
    notice,
    footer,
}: {
    expanded: boolean;
    setExpanded: React.Dispatch<React.SetStateAction<boolean>>;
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
    /** Runtime-settings failure, visible even while collapsed. */
    notice: React.ReactNode;
    /** The next-start hint and the Save action for staged changes. */
    footer: React.ReactNode;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();

    const expandedLineItemStyle = [
        ss.paddedHorizontal,
        ss.row,
        ss.height60,
        ss.greyBorderBottom,
    ];

    return (
        <SettingsGroup
            heading={t("HOME_THIS_DEVICE_I18N.string")}
            testID="settings-local-station"
        >
            <View>
                <Pressable
                    testID="settings-local-expand"
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    aria-expanded={expanded}
                    accessibilityLabel={`${t("HOME_STATION_SETTINGS_I18N.string")}, ${t("SETTINGS_LOCAL_STATION_DESCRIPTION_I18N.string")}`}
                    onPress={() => setExpanded((v) => !v)}
                    style={{
                        minHeight: 72,
                        paddingVertical: 8,
                        paddingLeft: 4,
                        paddingRight: 8,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 11,
                    }}
                >
                    <View style={{ flex: 1, gap: 1 }}>
                        <Text
                            style={{
                                fontFamily: "JuraMedium",
                                fontSize: 16,
                                lineHeight: 24,
                                color: skin.home.text,
                            }}
                        >
                            {t("HOME_STATION_SETTINGS_I18N.string")}
                        </Text>
                        <Text
                            style={{
                                fontFamily: "JuraMedium",
                                fontSize: 14,
                                lineHeight: 20,
                                color: skin.home.secondaryText,
                            }}
                        >
                            {t(
                                "SETTINGS_LOCAL_STATION_DESCRIPTION_I18N.string",
                            )}
                        </Text>
                    </View>
                    <View
                        style={{
                            transform: [
                                { rotate: expanded ? "180deg" : "0deg" },
                            ],
                        }}
                    >
                        <Icon
                            name="chevron-down"
                            color={skin.home.secondaryText}
                            size={16}
                        />
                    </View>
                </Pressable>
                {notice}

                {expanded ? (
                    <DropdownSection>
                        <EditableNumberSlider
                            testID="settings-public-peers"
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
                            testID="settings-personal-peers"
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
                                {
                                    color: skin.home.secondaryText,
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
                                        color: skin.home.errorText,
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
                            testID="settings-speed-per-peer"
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
                        {footer}
                    </DropdownSection>
                ) : null}
            </View>
        </SettingsGroup>
    );
}

// ---------------------------------------------------------------------------
// ConduitSettings — Settings tab (, S12; Figma `1406:20860`)
// ---------------------------------------------------------------------------

/**
 * Settings tab root (native): General (Station name, Account, Appearance,
 * Sound effects), Network (Personal Pairing → page, Rewards → shared
 * Ryve action), This Device › Station settings (Android; Quiet hours until
 * ), Support (More Info, Send Diagnostic action), Legal, version. Rows are
 * 56/72 glass-card rows in opaque Home tokens. See `.opencode/api/settings.md`.
 */
export function ConduitSettings({
    inline = false,
    initialSection = null,
}: {
    inline?: boolean;
    /** `quiet-hours` opens and scrolls to This Device › Station settings. */
    initialSection?: "quiet-hours" | null;
}) {
    const ss = useAppearanceStyles();
    const { t } = useTranslation();
    const router = useRouter();

    const {
        inproxyParameters,
        isPersonalPairingReady: isLocalPersonalPairingReady,
        sendFeedback,
    } = useInproxyContext();
    const { owner: runtimeSettings, state: runtimeState } =
        useInproxyRuntimeSettings();
    const showLocalConduitSettings = Platform.OS !== "ios";
    const showDiagnostics = Platform.OS !== "ios";
    const { isPersonalPairingPreparing, isPersonalPairingShareReady } =
        useConduitActions();
    const showPersonalPairingSettingsAction =
        Platform.OS !== "ios" || isPersonalPairingShareReady;
    const termsOfUseUrl =
        Platform.OS === "ios" ? APPLE_STANDARD_EULA_URL : TERMS_OF_USE_URL;
    const openDiagnostics = useDiagnosticsAction(sendFeedback);
    const diagnosticsRow = React.useRef<View>(null);

    const hasStagedChanges = runtimeState.dirty || runtimeState.error !== null;
    const [localSettingsExpanded, setLocalSettingsExpanded] = React.useState(
        initialSection === "quiet-hours",
    );
    const [showReducedSelector, setShowReducedSelector] = React.useState(false);
    const localSectionY = React.useRef<number | null>(null);
    const pendingSectionScroll = React.useRef(initialSection === "quiet-hours");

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

    const scrollRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollRef, inline);
    const navigationPadding = useNavigationScrollPadding();
    const canSaveChanges =
        (hasStagedChanges || runtimeState.error !== null) &&
        !combinedPeersLimitExceeded &&
        runtimeState.ready &&
        runtimeState.phase !== "applying" &&
        isLocalPersonalPairingReady;

    React.useEffect(() => {
        if (initialSection !== "quiet-hours") return;
        pendingSectionScroll.current = true;
        if (localSectionY.current !== null) scrollToLocalSection();
    }, [initialSection]);

    function scrollToLocalSection() {
        if (!pendingSectionScroll.current || localSectionY.current === null)
            return;
        pendingSectionScroll.current = false;
        scrollRef.current?.scrollTo({
            y: Math.max(0, localSectionY.current - 8),
            animated: false,
        });
    }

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

    const nextStartPending =
        resolveThisDeviceNotice(runtimeState) === "next-start";
    const localFooter =
        nextStartPending || hasStagedChanges ? (
            <View style={{ gap: 8, padding: 12 }}>
                {nextStartPending ? (
                    <SettingsCaption
                        testID="settings-next-start"
                        text={t("HOME_NEXT_START_SETTINGS_I18N.string")}
                    />
                ) : null}
                {hasStagedChanges ? (
                    <Button
                        testID="settings-save"
                        label={t("SAVE_I18N.string")}
                        disabled={!canSaveChanges}
                        onPress={() => void onSavePress()}
                    />
                ) : null}
            </View>
        ) : null;

    return (
        <View style={[ss.flex]}>
            <GestureHandlerRootView>
                <ScrollView
                    {...navigationScroll}
                    contentContainerStyle={{
                        width: "100%",
                        flexGrow: 1,
                        paddingHorizontal: 16,
                        paddingTop: 8,
                        gap: 20,
                        ...(inline ? navigationPadding : {}),
                    }}
                    ref={scrollRef}
                >
                    <SettingsTitle title={t("SETTINGS_I18N.string")} />

                    <SettingsGroup
                        heading={t("SETTINGS_GENERAL_I18N.string")}
                        testID="settings-general"
                    >
                        <StationNameRow />
                        <AccountRow />
                        <AppearanceRow />
                        <SoundEffectsRow />
                    </SettingsGroup>

                    <SettingsGroup
                        heading={t("SETTINGS_NETWORK_I18N.string")}
                        testID="settings-network"
                    >
                        {showPersonalPairingSettingsAction ? (
                            <PersonalPairingRow
                                preparing={isPersonalPairingPreparing}
                            />
                        ) : null}
                        <RewardsRow
                            divider={showPersonalPairingSettingsAction}
                        />
                    </SettingsGroup>

                    {showLocalConduitSettings ? (
                        <View
                            onLayout={(event) => {
                                localSectionY.current =
                                    event.nativeEvent.layout.y;
                                scrollToLocalSection();
                            }}
                        >
                            <LocalStationSection
                                expanded={localSettingsExpanded}
                                setExpanded={setLocalSettingsExpanded}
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
                                modifiedReducedStartTime={
                                    modifiedReducedStartTime
                                }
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
                                updateReducedMaxClients={
                                    updateReducedMaxClients
                                }
                                updateReducedLimitBytesPerSecond={
                                    updateReducedLimitBytesPerSecond
                                }
                                scrollRef={scrollRef}
                                ensureReducedWindowDefaults={
                                    ensureReducedWindowDefaults
                                }
                                disableReducedWindow={disableReducedWindow}
                                showReducedSelector={showReducedSelector}
                                notice={
                                    <RuntimeSettingsNotice
                                        error={runtimeState.error}
                                        onReload={() =>
                                            runtimeSettings.reload()
                                        }
                                    />
                                }
                                footer={localFooter}
                            />
                        </View>
                    ) : null}

                    <SettingsGroup
                        heading={t("SETTINGS_SUPPORT_I18N.string")}
                        testID="settings-support"
                    >
                        <SettingsRow
                            testID="settings-more-info"
                            icon="more-info"
                            label={t("MORE_INFO_I18N.string")}
                            chevron
                            onPress={() => router.push(MORE_INFO_HREF)}
                        />
                        {showDiagnostics ? (
                            <SettingsRow
                                ref={diagnosticsRow}
                                testID="settings-diagnostic"
                                icon="send"
                                label={t("SEND_DIAGNOSTIC_I18N.string")}
                                divider
                                onPress={() =>
                                    openDiagnostics(diagnosticsRow.current)
                                }
                            />
                        ) : null}
                    </SettingsGroup>

                    <SettingsGroup
                        heading={t("SETTINGS_LEGAL_I18N.string")}
                        testID="settings-legal"
                    >
                        <LegalRows termsOfUseUrl={termsOfUseUrl} />
                    </SettingsGroup>

                    <SettingsVersion />
                </ScrollView>
            </GestureHandlerRootView>
        </View>
    );
}
