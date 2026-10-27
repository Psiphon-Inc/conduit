import { type Href } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { useSharedValue } from "react-native-reanimated";

import { MBToBytes, bytesToMB } from "@/src/common/utils";
import { ReducedUsageWindow } from "@/src/components/ReducedUsageWindow";
import { useRestartConsentPrompt } from "@/src/components/home/HomeRestartConfirmation";
import { RuntimeSettingsNotice } from "@/src/components/settings/RuntimeSettingsNotice";
import {
    SettingsCaption,
    SettingsGroup,
} from "@/src/components/settings/SettingsRows";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import {
    DEFAULT_REDUCED_END_INDEX,
    DEFAULT_REDUCED_START_INDEX,
    convertLocalTimeToUtc,
    convertUtcTimeToLocal,
    formatTimeIndex,
    parseTimeIndex,
} from "@/src/inproxy/reducedUsageTime";
import type {
    RuntimeSettingsSnapshot,
    RuntimeSettingsValues,
} from "@/src/inproxy/runtimeSettings";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";

/** Where the page was opened from; decides the back row label and fallback. */
export type QuietHoursOrigin = "home" | "settings";

const HOME_HREF = "/(app)" as Href;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Local-time validation for the editor's handles (format, unequal times). */
export function resolveQuietHoursTimeError(
    startTime: string,
    endTime: string,
): null | "format" | "range" {
    const start = startTime.trim();
    const end = endTime.trim();
    if (start.length === 0 && end.length === 0) return null;
    if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(end)) return "format";
    const startIndex = parseTimeIndex(start);
    const endIndex = parseTimeIndex(end);
    if (startIndex === null || endIndex === null) return "format";
    return startIndex === endIndex ? "range" : null;
}

/** Quiet hours fields of the shared owner's values, cleared together. */
const QUIET_HOURS_OFF: Partial<RuntimeSettingsValues> = {
    reducedStartTime: undefined,
    reducedEndTime: undefined,
    reducedMaxClients: undefined,
    reducedLimitUpstreamBytesPerSecond: undefined,
    reducedLimitDownstreamBytesPerSecond: undefined,
};

/** Leaving the page discards a preview that was never applied (or is invalid). */
export function shouldDiscardOnLeave(state: RuntimeSettingsSnapshot): boolean {
    return state.phase === "editing" || state.error === "invalid";
}

/**
 * Interim Quiet hours page (`/(app)/quiet-hours`) until rebuilds it
 *: the existing `ReducedUsageWindow` editor under a sub-page
 * header titled “Quiet hours”. Every change applies through the shared  * owner as it is made — time handle release, slider release, Edit (turns a
 * default schedule on) and Clear (turns it off) — with no Save button. The
 * owner asks before a restart only when peers are connected; the consent
 * modal opens while this page is focused.
 */
export function QuietHoursEditor({
    from,
    focused,
    scrollRef,
}: {
    readonly from: QuietHoursOrigin;
    readonly focused: boolean;
    readonly scrollRef: React.RefObject<any>;
}) {
    const { t } = useTranslation();
    const { owner, state } = useInproxyRuntimeSettings();
    useRestartConsentPrompt(focused);
    const baseline = state.baseline;
    const desired = state.desired;
    const disabled =
        !state.ready ||
        state.phase === "applying" ||
        state.error === "load-failed";

    const initialStart = desired.reducedStartTime
        ? convertUtcTimeToLocal(desired.reducedStartTime)
        : "";
    const initialEnd = desired.reducedEndTime
        ? convertUtcTimeToLocal(desired.reducedEndTime)
        : "";
    const [expanded, setExpanded] = React.useState(
        initialStart.length > 0 && initialEnd.length > 0,
    );
    const [timeError, setTimeError] = React.useState<null | "format" | "range">(
        null,
    );
    const [showSelector, setShowSelector] = React.useState(false);
    const startIndex = useSharedValue(
        parseTimeIndex(initialStart) ?? DEFAULT_REDUCED_START_INDEX,
    );
    const endIndex = useSharedValue(
        parseTimeIndex(initialEnd) ?? DEFAULT_REDUCED_END_INDEX,
    );
    const enabled = useSharedValue(
        initialStart.length > 0 && initialEnd.length > 0,
    );
    const startTime = useSharedValue(initialStart);
    const endTime = useSharedValue(initialEnd);
    const reducedPeers = useSharedValue(
        desired.reducedMaxClients ?? desired.maxClients,
    );
    const reducedMBps = useSharedValue(
        bytesToMB(
            desired.reducedLimitUpstreamBytesPerSecond ??
                desired.limitUpstreamBytesPerSecond,
        ),
    );

    // Shared values only mirror the owner's preview (e.g. after Cancel).
    React.useEffect(() => {
        const start = desired.reducedStartTime
            ? convertUtcTimeToLocal(desired.reducedStartTime)
            : "";
        const end = desired.reducedEndTime
            ? convertUtcTimeToLocal(desired.reducedEndTime)
            : "";
        startTime.value = start;
        endTime.value = end;
        startIndex.value = parseTimeIndex(start) ?? DEFAULT_REDUCED_START_INDEX;
        endIndex.value = parseTimeIndex(end) ?? DEFAULT_REDUCED_END_INDEX;
        enabled.value = start.length > 0 && end.length > 0;
        reducedPeers.value = desired.reducedMaxClients ?? desired.maxClients;
        reducedMBps.value = bytesToMB(
            desired.reducedLimitUpstreamBytesPerSecond ??
                desired.limitUpstreamBytesPerSecond,
        );
        setTimeError(null);
        // Off (cleared, or a declined turn-on): show the collapsed summary.
        if (start.length === 0 || end.length === 0) setExpanded(false);
    }, [desired]);

    // The time selector measures its track after the page settles.
    React.useEffect(() => {
        const timer = setTimeout(() => setShowSelector(true), 300);
        return () => clearTimeout(timer);
    }, []);

    React.useEffect(
        () => () => {
            if (shouldDiscardOnLeave(owner.getSnapshot())) owner.cancel();
        },
        [owner],
    );

    function scheduleFromSharedValues(): Partial<RuntimeSettingsValues> {
        const current = owner.getSnapshot().desired;
        return {
            reducedStartTime: convertLocalTimeToUtc(startTime.value),
            reducedEndTime: convertLocalTimeToUtc(endTime.value),
            reducedMaxClients: reducedPeers.value,
            reducedLimitUpstreamBytesPerSecond: MBToBytes(reducedMBps.value),
            reducedLimitDownstreamBytesPerSecond:
                current.reducedLimitDownstreamBytesPerSecond ??
                MBToBytes(reducedMBps.value),
        };
    }

    function commitTimes() {
        const error = resolveQuietHoursTimeError(
            startTime.value,
            endTime.value,
        );
        setTimeError(error);
        if (error) return;
        owner.release(scheduleFromSharedValues());
    }

    function turnOnWithDefaults() {
        // Edit on an existing schedule only reveals the editor: never release
        // from here, even if stored data lacks a reduced field (e.g. legacy
        // `reducedMaxClients`), so opening the editor cannot change settings.
        const current = owner.getSnapshot().desired;
        if (current.reducedStartTime || current.reducedEndTime) return;
        let start = startTime.value.trim();
        let end = endTime.value.trim();
        if (start.length === 0) start = formatTimeIndex(startIndex.value);
        if (end.length === 0) end = formatTimeIndex(endIndex.value);
        startTime.value = start;
        endTime.value = end;
        startIndex.value = parseTimeIndex(start) ?? DEFAULT_REDUCED_START_INDEX;
        endIndex.value = parseTimeIndex(end) ?? DEFAULT_REDUCED_END_INDEX;
        enabled.value = true;
        // Edit on an Off schedule turns Quiet hours on (applies at once).
        owner.release(scheduleFromSharedValues());
    }

    function turnOff() {
        setExpanded(false);
        setTimeError(null);
        owner.release(QUIET_HOURS_OFF);
    }

    const fromHome = from === "home";
    return (
        <View testID="quiet-hours-page" style={{ gap: 12 }}>
            <ScreenHeader
                variant="subpage"
                title={t("HOME_QUIET_HOURS_I18N.string")}
                titleTestID="quiet-hours-title"
                back={{
                    label: t(
                        fromHome ? "HOME_I18N.string" : "SETTINGS_I18N.string",
                    ),
                    accessibilityLabel: t(
                        fromHome
                            ? "HOME_BACK_ACCESSIBILITY_I18N.string"
                            : "SETTINGS_BACK_ACCESSIBILITY_I18N.string",
                    ),
                    fallbackHref: fromHome ? HOME_HREF : SETTINGS_HREF,
                    testID: "quiet-hours-back",
                }}
            />
            <SettingsCaption
                text={t("HOME_QUIET_HOURS_DESCRIPTION_I18N.string")}
            />
            <RuntimeSettingsNotice
                error={state.error}
                onReload={() => owner.reload()}
            />
            <SettingsGroup testID="quiet-hours-editor">
                <ReducedUsageWindow
                    reducedExpanded={expanded}
                    setReducedExpanded={setExpanded}
                    reducedTimeError={timeError}
                    reducedStartIndex={startIndex}
                    reducedEndIndex={endIndex}
                    reducedEnabled={enabled}
                    modifiedReducedStartTime={startTime}
                    modifiedReducedEndTime={endTime}
                    inproxyParameters={baseline}
                    stagedParameters={desired}
                    onTimesChange={() =>
                        owner.stage({
                            reducedStartTime: convertLocalTimeToUtc(
                                startTime.value,
                            ),
                            reducedEndTime: convertLocalTimeToUtc(
                                endTime.value,
                            ),
                        })
                    }
                    onTimesCommit={commitTimes}
                    updateReducedMaxClients={async (value) => {
                        reducedPeers.value = value;
                        owner.stage({ reducedMaxClients: value });
                    }}
                    commitReducedMaxClients={(value) => {
                        reducedPeers.value = value;
                        owner.release({ reducedMaxClients: value });
                    }}
                    updateReducedLimitBytesPerSecond={async (value) => {
                        reducedMBps.value = value;
                        owner.stage({
                            reducedLimitUpstreamBytesPerSecond:
                                MBToBytes(value),
                            reducedLimitDownstreamBytesPerSecond:
                                MBToBytes(value),
                        });
                    }}
                    commitReducedLimitBytesPerSecond={(value) => {
                        reducedMBps.value = value;
                        owner.release({
                            reducedLimitUpstreamBytesPerSecond:
                                MBToBytes(value),
                            reducedLimitDownstreamBytesPerSecond:
                                MBToBytes(value),
                        });
                    }}
                    scrollRef={scrollRef}
                    ensureReducedWindowDefaults={turnOnWithDefaults}
                    disableReducedWindow={turnOff}
                    showSelector={showSelector}
                    disabled={disabled}
                    showLabel={false}
                    showDescription={false}
                />
            </SettingsGroup>
        </View>
    );
}
