import { type Href } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { AppState, Platform, Switch, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { bytesToMB } from "@/src/common/utils";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { useRestartConsentPrompt } from "@/src/components/home/HomeRestartConfirmation";
import { formatMegabytesPerSecond } from "@/src/components/home/homeStationModel";
import {
    type QuietHoursClock,
    formatQuietHoursTime,
    useQuietHoursClock,
} from "@/src/components/quietHours/quietHoursClock";
import {
    QUIET_HOURS_DEFAULT_LOCAL,
    QUIET_HOURS_OFF,
    QUIET_HOURS_PEERS_TRACK,
    QUIET_HOURS_SPEED_TRACK,
    type QuietHoursDraft,
    type QuietHoursOrigin,
    type QuietHoursTimeField,
    clampQuietHoursDraft,
    isQuietHoursDraftValid,
    isQuietHoursOn,
    quietHoursDraftOf,
    quietHoursNormalSpeedMbps,
    quietHoursPeersPatch,
    quietHoursPeersRange,
    quietHoursSpeedAdjustable,
    quietHoursSpeedPatch,
    quietHoursSpeedRange,
    quietHoursSpeedSteps,
    quietHoursSwitchOnDraft,
    quietHoursTimePatch,
    quietHoursTimesEqual,
    sameQuietHoursDraft,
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
import { Button } from "@/src/components/ui/Button";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import {
    formatTimeOfDay,
    parseTimeOfDay,
    utcTimeToLocal,
} from "@/src/inproxy/reducedUsageTime";
import type { RuntimeSettingsValues } from "@/src/inproxy/runtimeSettings";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";

const HOME_HREF = "/(app)" as Href;

/**
 * Quiet hours page (`/(app)/quiet-hours`, Figma `1463:6853`):
 * “‹ Home” / “‹ Settings” back row, title, a one-line description of what
 * Quiet hours does, and a Quiet hours switch. Off: the helper paragraph. On:
 * SCHEDULE From/To rows opening the system time picker (local time, minute
 * precision, stored as fixed UTC), and DURING QUIET HOURS Public peers /
 * Speed per peer sliders (“Personal peers keep their normal number. The
 * lower speed applies to all peers.”: tunnel-core reduces the Public peer
 * count only, but the reduced speed applies to Personal peers too). Daily
 * only: no Days row.
 *
 * The sliders always span the full normal ranges (Public peers 1–25, speed
 * 1–40 MB/s, half steps below 5 MB/s) with a “Normal: N” marker at the
 * normal limit. Quiet hours limits can't exceed the normal ones (tunnel-core
 * rejects reduced Public peers above normal; the schema forbids reduced rates
 * above normal), so the thumb stops at the marker and says why.
 *
 * Stage, then Done: the switch, pickers and
 * sliders only change a page-local draft of the five reduced fields, shown
 * at once; nothing reaches the shared runtime owner and no restart prompt appears
 * while editing. Done (shown while the draft differs from the applied
 * baseline; enabled while it is valid) releases the whole draft as one owner
 * patch: the owner asks before a restart only when peers are connected;
 * Cancel there keeps the draft staged, Confirm applies. Once the baseline
 * matches the draft, Done hides. Leaving with a staged draft asks “Discard
 * changes?” (`useQuietHoursLeaveGuard`, wired by the route screen via
 * `onStagedChange`).
 */
export function QuietHoursPage({
    from,
    focused,
    scrollRef,
    pickTime = openSystemTimePicker,
    clock: clockOverride,
    onStagedChange,
}: {
    readonly from: QuietHoursOrigin;
    readonly focused: boolean;
    readonly scrollRef: React.RefObject<any>;
    /** System time picker; the visual lab injects a stand-in. */
    readonly pickTime?: QuietHoursTimePicker;
    /** Locale/12-24h override for deterministic lab captures. */
    readonly clock?: QuietHoursClock;
    /**
     * Whether leaving would lose staged changes (draft ≠ applied baseline and
     * no apply in flight); the route screen guards navigation with it.
     */
    readonly onStagedChange?: (staged: boolean) => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const deviceClock = useQuietHoursClock();
    const clock = clockOverride ?? deviceClock;
    const { owner, state } = useInproxyRuntimeSettings();
    useRestartConsentPrompt(focused);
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

    const baseline = state.baseline;
    const applied = quietHoursDraftOf(baseline);
    // `null`: nothing staged, the page shows the applied baseline.
    const [stagedDraft, setDraft] = React.useState<QuietHoursDraft | null>(
        null,
    );
    // A baseline change (normal limits lowered elsewhere) can leave a staged
    // reduced value above its new normal limit: show, compare and apply the
    // draft clamped to the current limits, so Done never sits disabled
    // without a reason.
    const draft =
        stagedDraft === null
            ? null
            : clampQuietHoursDraft(stagedDraft, baseline);
    const shown = draft ?? applied;
    /** Applied normal limits with the staged Quiet hours on top. */
    const values: RuntimeSettingsValues = { ...baseline, ...shown };
    const latest = React.useRef({ baseline, values });
    latest.current = { baseline, values };
    const changed = draft !== null && !sameQuietHoursDraft(draft, applied);
    const on = isQuietHoursOn(values);
    const disabled =
        !state.ready ||
        state.phase === "applying" ||
        state.error === "load-failed";
    const valid = isQuietHoursDraftValid(shown, baseline);
    // Inline, as soon as an equal pick is staged (also keeps Done unavailable).
    const timesEqual = quietHoursTimesEqual(values);
    const applying = state.phase === "applying";

    // Applied (or staged back to the baseline): drop the draft, so later
    // baseline changes show through and Done hides.
    React.useEffect(() => {
        if (draft !== null && sameQuietHoursDraft(draft, applied))
            setDraft(null);
    });

    const staged = changed && !applying;
    React.useEffect(() => {
        onStagedChange?.(staged);
    }, [onStagedChange, staged]);

    /** Stage on top of the current draft (or the applied baseline). */
    function stage(patch: QuietHoursDraft) {
        setDraft((current) =>
            clampQuietHoursDraft(
                {
                    ...(current ?? quietHoursDraftOf(latest.current.baseline)),
                    ...patch,
                },
                latest.current.baseline,
            ),
        );
    }

    const startLocal = values.reducedStartTime
        ? utcTimeToLocal(values.reducedStartTime)
        : null;
    const endLocal = values.reducedEndTime
        ? utcTimeToLocal(values.reducedEndTime)
        : null;

    function setOn(next: boolean) {
        stage(
            next
                ? quietHoursSwitchOnDraft(latest.current.baseline)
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
        if (!isQuietHoursOn(latest.current.values)) return;
        const patch = quietHoursTimePatch(
            field,
            formatTimeOfDay(picked.hours * 60 + picked.minutes),
        );
        if (patch !== null) stage(patch);
    }

    /** One owner patch for the whole draft; the owner decides on consent. */
    function done() {
        if (!changed || !valid || disabled) return;
        owner.release(shown);
    }

    const fromHome = from === "home";
    const peersRange = quietHoursPeersRange(values);
    const speedRange = quietHoursSpeedRange(values);
    const reducedPeers = values.reducedMaxClients ?? peersRange.max;
    const reducedSpeed = bytesToMB(
        values.reducedLimitUpstreamBytesPerSecond ?? 0,
    );
    const normalPeers = values.maxClients;
    const normalSpeedMbps = quietHoursNormalSpeedMbps(values);
    // The offered steps include the exact normal speed (e.g. a stored
    // 2.3 MB/s), so the marker, ceiling and saved value agree.
    const speedSteps = quietHoursSpeedSteps(values);
    const normalSpeed = formatMegabytesPerSecond(
        Math.min(
            values.limitUpstreamBytesPerSecond,
            values.limitDownstreamBytesPerSecond,
        ),
    );
    const helperStyle = {
        fontFamily: "JuraMedium",
        fontSize: 12,
        lineHeight: 16,
        color: skin.home.text,
    } as const;
    const subtitleStyle = {
        fontFamily: "JuraMedium",
        fontSize: 14,
        lineHeight: 20,
        color: skin.home.text,
    } as const;

    return (
        <View testID="quiet-hours-page" style={{ gap: 20 }}>
            <View style={{ gap: 4 }}>
                <ScreenHeader
                    variant="subpage"
                    title={t("HOME_QUIET_HOURS_I18N.string")}
                    titleTestID="quiet-hours-title"
                    back={{
                        label: t(
                            fromHome
                                ? "HOME_I18N.string"
                                : "SETTINGS_I18N.string",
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
                <Text testID="quiet-hours-subtitle" style={subtitleStyle}>
                    {t("QUIET_HOURS_SUBTITLE_I18N.string")}
                </Text>
            </View>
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
                        {timesEqual ? (
                            <SettingsCaption
                                testID="quiet-hours-time-error"
                                error
                                text={t("QUIET_HOURS_EQUAL_TIMES_I18N.string")}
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
                                min={QUIET_HOURS_PEERS_TRACK.min}
                                max={QUIET_HOURS_PEERS_TRACK.max}
                                ceiling={peersRange.max}
                                marker={{
                                    value: normalPeers,
                                    label: t(
                                        "QUIET_HOURS_NORMAL_PEERS_I18N.string",
                                        { value: normalPeers },
                                    ),
                                }}
                                ceilingHint={t(
                                    "QUIET_HOURS_PEERS_ABOVE_NORMAL_I18N.string",
                                    { value: normalPeers },
                                )}
                                disabled={
                                    disabled || peersRange.max <= peersRange.min
                                }
                                scrollRef={scrollRef}
                                onChange={async (value) => {
                                    stage(
                                        quietHoursPeersPatch(
                                            latest.current.values,
                                            value,
                                        ),
                                    );
                                }}
                                onCommit={(value) => {
                                    stage(
                                        quietHoursPeersPatch(
                                            latest.current.values,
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
                                    value: formatMegabytesPerSecond(
                                        values.reducedLimitUpstreamBytesPerSecond ??
                                            0,
                                    ),
                                })}
                                originalValue={bytesToMB(
                                    baseline.reducedLimitUpstreamBytesPerSecond ??
                                        0,
                                )}
                                stagedValue={reducedSpeed}
                                min={speedSteps[0]}
                                max={QUIET_HOURS_SPEED_TRACK.max}
                                steps={speedSteps}
                                ceiling={speedRange.max}
                                marker={{
                                    value: normalSpeedMbps,
                                    label: t(
                                        "QUIET_HOURS_NORMAL_SPEED_I18N.string",
                                        { value: normalSpeed },
                                    ),
                                }}
                                ceilingHint={t(
                                    "QUIET_HOURS_SPEED_ABOVE_NORMAL_I18N.string",
                                    { value: normalSpeed },
                                )}
                                disabled={
                                    disabled ||
                                    !quietHoursSpeedAdjustable(values)
                                }
                                scrollRef={scrollRef}
                                onChange={async (value) => {
                                    stage(
                                        quietHoursSpeedPatch(
                                            latest.current.values,
                                            value,
                                        ),
                                    );
                                }}
                                onCommit={(value) => {
                                    stage(
                                        quietHoursSpeedPatch(
                                            latest.current.values,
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
            {changed ? (
                <Button
                    testID="quiet-hours-done"
                    label={t("QUIET_HOURS_DONE_I18N.string")}
                    disabled={!valid || (disabled && !applying)}
                    loading={applying}
                    onPress={done}
                />
            ) : null}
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
