import { type Href } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { AppState, Platform, Switch, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { bytesToMB } from "@/src/common/utils";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { useRestartConsentPrompt } from "@/src/components/home/HomeRestartConfirmation";
import {
    type QuietHoursClock,
    formatQuietHoursTime,
    useQuietHoursClock,
} from "@/src/components/quietHours/quietHoursClock";
import {
    QUIET_HOURS_DEFAULT_LOCAL,
    QUIET_HOURS_OFF,
    type QuietHoursOrigin,
    type QuietHoursTimeField,
    isQuietHoursOn,
    quietHoursOnPatch,
    quietHoursPeersPatch,
    quietHoursPeersRange,
    quietHoursSpeedAdjustable,
    quietHoursSpeedPatch,
    quietHoursSpeedRange,
    quietHoursTimePatch,
    shouldDiscardOnLeave,
} from "@/src/components/quietHours/quietHoursModel";
import {
    type QuietHoursTimePicker,
    openSystemTimePicker,
} from "@/src/components/quietHours/systemTimePicker";
import { RuntimeSettingsNotice } from "@/src/components/settings/RuntimeSettingsNotice";
import {
    SettingsCaption,
    SettingsGroup,
    SettingsRow,
} from "@/src/components/settings/SettingsRows";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import {
    formatTimeOfDay,
    parseTimeOfDay,
    timeZoneObservesDaylightSaving,
    utcTimeToLocal,
} from "@/src/inproxy/reducedUsageTime";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";

const HOME_HREF = "/(app)" as Href;

/**
 * Quiet hours page (`/(app)/quiet-hours`, Figma `1463:6853`, , ):
 * “‹ Home” / “‹ Settings” back row, title, and a Quiet hours switch. Off: the
 * helper paragraph. On: SCHEDULE From/To rows opening the system time picker
 * (local time, minute precision, stored as fixed UTC), and DURING QUIET HOURS
 * Public peers / Speed per peer sliders (“Personal peers keep their normal
 * number. The lower speed applies to all peers.”: tunnel-core reduces the
 * Public peer count only, but the reduced speed applies to Personal peers
 * too). Daily only: no Days row. No Save: every restarting edit (switch,
 * picked time, slider release) goes through the shared owner, which asks
 * before a restart only when peers are connected; Cancel reverts.
 */
export function QuietHoursPage({
    from,
    focused,
    scrollRef,
    pickTime = openSystemTimePicker,
    clock: clockOverride,
}: {
    readonly from: QuietHoursOrigin;
    readonly focused: boolean;
    readonly scrollRef: React.RefObject<any>;
    /** System time picker; the visual lab injects a stand-in. */
    readonly pickTime?: QuietHoursTimePicker;
    /** Locale/12-24h override for deterministic lab captures. */
    readonly clock?: QuietHoursClock;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const deviceClock = useQuietHoursClock();
    const clock = clockOverride ?? deviceClock;
    const { owner, state } = useInproxyRuntimeSettings();
    useRestartConsentPrompt(focused);
    const [timeError, setTimeError] = React.useState<"equal" | null>(null);
    const pickerOpen = React.useRef(false);
    /** Latest picker request; an older (lost) dialog's late answer is ignored. */
    const pickerRequest = React.useRef(0);
    const mounted = React.useRef(true);

    // If Android loses the system dialog (page left, app backgrounded and the
    // activity recreated) its promise may never settle; never leave From/To
    // blocked behind it. A dialog that does survive still answers, unless a
    // newer request has been opened since.
    React.useEffect(() => {
        if (!focused) pickerOpen.current = false;
    }, [focused]);
    React.useEffect(() => {
        const subscription = AppState.addEventListener("change", (status) => {
            if (status === "background") pickerOpen.current = false;
        });
        return () => subscription.remove();
    }, []);

    React.useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            if (shouldDiscardOnLeave(owner.getSnapshot())) owner.cancel();
        };
    }, [owner]);

    const desired = state.desired;
    const baseline = state.baseline;
    const on = isQuietHoursOn(desired);
    const disabled =
        !state.ready ||
        state.phase === "applying" ||
        state.error === "load-failed";

    // Cancelled/turned-off schedules drop a stale equal-times message.
    React.useEffect(() => {
        if (!on) setTimeError(null);
    }, [on]);

    const startLocal = desired.reducedStartTime
        ? utcTimeToLocal(desired.reducedStartTime)
        : null;
    const endLocal = desired.reducedEndTime
        ? utcTimeToLocal(desired.reducedEndTime)
        : null;

    function setOn(next: boolean) {
        setTimeError(null);
        owner.release(
            next
                ? quietHoursOnPatch(owner.getSnapshot().desired)
                : QUIET_HOURS_OFF,
        );
    }

    async function chooseTime(field: QuietHoursTimeField) {
        if (pickerOpen.current || disabled) return;
        const current = field === "start" ? startLocal : endLocal;
        const minutes =
            parseTimeOfDay(current ?? "") ??
            parseTimeOfDay(QUIET_HOURS_DEFAULT_LOCAL[field]) ??
            0;
        pickerOpen.current = true;
        const request = ++pickerRequest.current;
        let picked;
        try {
            picked = await pickTime({
                initial: {
                    hours: Math.floor(minutes / 60),
                    minutes: minutes % 60,
                },
                is24Hour: !clock.hour12,
            });
        } finally {
            if (request === pickerRequest.current) pickerOpen.current = false;
        }
        if (!picked || !mounted.current || request !== pickerRequest.current)
            return;
        const values = owner.getSnapshot().desired;
        if (!isQuietHoursOn(values)) return;
        const patch = quietHoursTimePatch(
            values,
            field,
            formatTimeOfDay(picked.hours * 60 + picked.minutes),
        );
        if (patch === null) return;
        if (patch === "equal") {
            setTimeError("equal");
            return;
        }
        setTimeError(null);
        owner.release(patch);
    }

    const fromHome = from === "home";
    const peersRange = quietHoursPeersRange(desired);
    const speedRange = quietHoursSpeedRange(desired);
    const reducedPeers = desired.reducedMaxClients ?? peersRange.max;
    const reducedSpeed = bytesToMB(
        desired.reducedLimitUpstreamBytesPerSecond ?? 0,
    );
    const helperStyle = {
        fontFamily: "JuraMedium",
        fontSize: 12,
        lineHeight: 16,
        color: skin.home.text,
    } as const;

    return (
        <View testID="quiet-hours-page" style={{ gap: 20 }}>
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
            <RuntimeSettingsNotice
                error={state.error}
                onReload={() => owner.reload()}
                onRetry={() => {
                    owner.release();
                }}
            />
            <SettingsGroup testID="quiet-hours-main">
                <SettingsRow
                    label={t("HOME_QUIET_HOURS_I18N.string")}
                    trailing={
                        <Switch
                            testID="quiet-hours-switch"
                            accessibilityLabel={t(
                                "HOME_QUIET_HOURS_I18N.string",
                            )}
                            value={on}
                            disabled={disabled}
                            onValueChange={setOn}
                            trackColor={{ true: skin.switchActiveTrack }}
                            thumbColor={skin.home.switchThumb}
                            // RN Web paints the on-thumb from its own prop.
                            {...(Platform.OS === "web"
                                ? { activeThumbColor: skin.home.switchThumb }
                                : null)}
                        />
                    }
                />
            </SettingsGroup>
            {!on ? (
                <SettingsCaption
                    testID="quiet-hours-off-helper"
                    text={t("QUIET_HOURS_OFF_HELPER_I18N.string")}
                />
            ) : (
                <>
                    <View style={{ gap: 8 }}>
                        <SettingsGroup
                            testID="quiet-hours-schedule"
                            heading={t("QUIET_HOURS_SCHEDULE_I18N.string")}
                        >
                            <TimeRow
                                field="start"
                                label={t("QUIET_HOURS_FROM_I18N.string")}
                                local={startLocal}
                                clock={clock}
                                disabled={disabled}
                                onPress={() => void chooseTime("start")}
                            />
                            <TimeRow
                                field="end"
                                label={t("QUIET_HOURS_TO_I18N.string")}
                                local={endLocal}
                                clock={clock}
                                disabled={disabled}
                                divider
                                onPress={() => void chooseTime("end")}
                            />
                        </SettingsGroup>
                        {timeError ? (
                            <SettingsCaption
                                testID="quiet-hours-time-error"
                                error
                                text={t("QUIET_HOURS_EQUAL_TIMES_I18N.string")}
                            />
                        ) : null}
                        {timeZoneObservesDaylightSaving() ? (
                            <SettingsCaption
                                testID="quiet-hours-dst-note"
                                text={t("QUIET_HOURS_DST_NOTE_I18N.string")}
                            />
                        ) : null}
                    </View>
                    <SettingsGroup
                        testID="quiet-hours-limits"
                        heading={t("QUIET_HOURS_DURING_I18N.string")}
                    >
                        <View style={{ paddingVertical: 10, gap: 14 }}>
                            <EditableNumberSlider
                                testID="quiet-hours-peers"
                                layout="stacked"
                                label={t("HOME_PUBLIC_PEERS_I18N.string")}
                                valueLabel={t("HOME_UP_TO_I18N.string", {
                                    value: reducedPeers,
                                })}
                                originalValue={
                                    baseline.reducedMaxClients ?? reducedPeers
                                }
                                stagedValue={reducedPeers}
                                min={peersRange.min}
                                max={peersRange.max}
                                disabled={disabled || peersRange.max <= 1}
                                scrollRef={scrollRef}
                                onChange={async (value) => {
                                    owner.stage(
                                        quietHoursPeersPatch(desired, value),
                                    );
                                }}
                                onCommit={(value) => {
                                    owner.release(
                                        quietHoursPeersPatch(
                                            owner.getSnapshot().desired,
                                            value,
                                        ),
                                    );
                                }}
                            />
                            <EditableNumberSlider
                                testID="quiet-hours-speed"
                                layout="stacked"
                                label={t("HOME_SPEED_PER_PEER_I18N.string")}
                                valueLabel={t("HOME_UP_TO_MBPS_I18N.string", {
                                    value: reducedSpeed,
                                })}
                                originalValue={bytesToMB(
                                    baseline.reducedLimitUpstreamBytesPerSecond ??
                                        0,
                                )}
                                stagedValue={reducedSpeed}
                                min={speedRange.min}
                                max={speedRange.max}
                                disabled={
                                    disabled ||
                                    !quietHoursSpeedAdjustable(desired)
                                }
                                scrollRef={scrollRef}
                                onChange={async (value) => {
                                    owner.stage(
                                        quietHoursSpeedPatch(desired, value),
                                    );
                                }}
                                onCommit={(value) => {
                                    owner.release(
                                        quietHoursSpeedPatch(
                                            owner.getSnapshot().desired,
                                            value,
                                        ),
                                    );
                                }}
                            />
                            <Text
                                testID="quiet-hours-personal-note"
                                style={helperStyle}
                            >
                                {t("QUIET_HOURS_PERSONAL_NOTE_I18N.string")}
                            </Text>
                        </View>
                    </SettingsGroup>
                </>
            )}
        </View>
    );
}

/** From/To row: a button announcing its label and value; opens the picker. */
function TimeRow({
    field,
    label,
    local,
    clock,
    disabled,
    divider = false,
    onPress,
}: {
    readonly field: QuietHoursTimeField;
    readonly label: string;
    readonly local: string | null;
    readonly clock: QuietHoursClock;
    readonly disabled: boolean;
    readonly divider?: boolean;
    readonly onPress: () => void;
}) {
    const { t } = useTranslation();
    const testID = `quiet-hours-${field === "start" ? "from" : "to"}`;
    return (
        <SettingsRow
            testID={testID}
            valueTestID={`${testID}-value`}
            label={label}
            value={local ? formatQuietHoursTime(local, clock) : null}
            chevron
            divider={divider}
            disabled={disabled}
            accessibilityHint={t("QUIET_HOURS_TIME_HINT_I18N.string")}
            onPress={onPress}
        />
    );
}
