import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { MBToBytes, bytesToMB } from "@/src/common/utils";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { Icon } from "@/src/components/Icon";
import {
    CardDivider,
    Disclosure,
    DisclosureChevron,
    SectionLabel,
} from "@/src/components/home/StationCard";
import {
    clampPeerLimit,
    clampReducedToNormal,
    resolveFullUseBandwidth,
    resolveQuietHoursSummary,
    sameRuntimeConfiguration,
} from "@/src/components/home/homeStationModel";
import {
    formatQuietHoursTime,
    useQuietHoursClock,
} from "@/src/components/quietHours/quietHoursClock";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardTintMarker } from "@/src/components/ui/glassCard";
import {
    INPROXY_MAX_CLIENTS_MAX,
    INPROXY_MAX_CLIENTS_TOTAL_MAX,
    INPROXY_MAX_MBPS_PER_PEER_MAX,
    INPROXY_MIN_PERSONAL_CLIENTS,
} from "@/src/constants";
import { useInproxyContext } from "@/src/inproxy/context";
import type {
    RuntimeSettingsSnapshot,
    RuntimeSettingsValues,
} from "@/src/inproxy/runtimeSettings";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";

/** Same per-peer speed range everywhere; MB/s is decimal (1 MB = 1,000,000 B). */
const SPEED_MIN_MBPS = 2;

export type ThisDeviceNotice =
    | "next-start"
    | "apply-failed"
    | "load-failed"
    | "invalid"
    | null;

/** Live preview/release wiring; callers pass the shared runtime owner. */
export interface ThisDeviceSettingsControls {
    readonly baseline: RuntimeSettingsValues;
    readonly desired: RuntimeSettingsValues;
    readonly personalMin: number;
    /** Input blocked (not ready, load failed, pairing not ready, applying). */
    readonly disabled: boolean;
    /**
     * Tracks dimmed: the genuinely disabled cases, and an apply only once it
     * has run `STATION_SETTINGS_APPLY_DIM_DELAY_MS` (a quick apply never
     * blinks every slider).
     */
    readonly dimmed: boolean;
    readonly onStage: (patch: Partial<RuntimeSettingsValues>) => void;
    readonly onRelease: (patch: Partial<RuntimeSettingsValues>) => void;
}

export type QuietHoursSummary = {
    readonly start: string;
    readonly end: string;
} | null;

/** Inline This Device notice derived from the shared owner, never from requested values. */
export function resolveThisDeviceNotice(
    state: RuntimeSettingsSnapshot,
): ThisDeviceNotice {
    if (state.error === "load-failed") return "load-failed";
    if (state.error === "invalid") return "invalid";
    if (state.error) return "apply-failed";
    // Start-during-write race: storage holds newer values than the running station.
    if (
        state.station === "RUNNING" &&
        state.persisted !== null &&
        !sameRuntimeConfiguration(state.persisted, state.baseline)
    )
        return "next-start";
    return null;
}

/** An apply this long (continuously) dims the blocked sliders. */
export const STATION_SETTINGS_APPLY_DIM_DELAY_MS = 600;

/** True once `active` has stayed true for `delayMs`; false as soon as it ends. */
function useActiveFor(active: boolean, delayMs: number): boolean {
    const [elapsed, setElapsed] = React.useState(false);
    React.useEffect(() => {
        if (!active) {
            setElapsed(false);
            return;
        }
        const timer = setTimeout(() => setElapsed(true), delayMs);
        return () => clearTimeout(timer);
    }, [active, delayMs]);
    return active && elapsed;
}

export interface StationSettingsModel {
    readonly controls: ThisDeviceSettingsControls;
    readonly quietHours: QuietHoursSummary;
    readonly notice: ThisDeviceNotice;
    readonly onRetry?: () => void;
}

/**
 * Station settings wired to the shared runtime owner: `stage` while
 * dragging, `release` on finger-up (no Save). The owner decides whether the
 * restart needs consent (only with connected peers). Home's This Device card
 * and Settings › This Device both use this model with `StationSettings`.
 */
export function useStationSettingsModel(): StationSettingsModel {
    const { owner, state } = useInproxyRuntimeSettings();
    const { inproxyParameters, isPersonalPairingReady } = useInproxyContext();
    const notice = resolveThisDeviceNotice(state);
    const unavailable =
        !state.ready ||
        state.error === "load-failed" ||
        !isPersonalPairingReady;
    const applying = state.phase === "applying";
    const applyingLong = useActiveFor(
        applying,
        STATION_SETTINGS_APPLY_DIM_DELAY_MS,
    );
    return {
        controls: {
            // While applying, the sliders keep showing `desired` (the
            // released values) and only block input.
            baseline: state.baseline,
            desired: state.desired,
            personalMin: inproxyParameters.personalCompartmentId
                ? INPROXY_MIN_PERSONAL_CLIENTS
                : 0,
            disabled: unavailable || applying,
            dimmed: unavailable || applyingLong,
            // Lowering a normal limit below a Quiet hours limit lowers that
            // reduced limit too, so the release stays valid (reduced ≤ normal).
            // Deliberately lossy: the clamp is applied to every staged drag
            // step, so dragging a normal slider down past the reduced value and
            // back up within one drag leaves the reduced limit at the lowest
            // value passed (e.g. Public 10 → 3 → 10 with Quiet hours 6 releases
            // reduced 3). It never raises a reduced limit; the user restores it
            // on the Quiet hours page. Cancel at the restart prompt still
            // restores the whole baseline, including the reduced limit.
            onStage: (patch) =>
                owner.stage(
                    clampReducedToNormal(owner.getSnapshot().desired, patch),
                ),
            onRelease: (patch) => {
                owner.release(
                    clampReducedToNormal(owner.getSnapshot().desired, patch),
                );
            },
        },
        quietHours: resolveQuietHoursSummary(state.baseline),
        notice,
        onRetry:
            notice === "load-failed"
                ? () => owner.reload()
                : notice === "apply-failed"
                  ? () => {
                        owner.release();
                    }
                  : undefined,
    };
}

/**
 * The one Station settings component (Figma `1403:11981`): runtime notice,
 * the “Station settings” disclosure with grouped Public/Personal sliders
 * (“Together, they can't go over 30 peers.”), Speed per peer with its
 * bandwidth helper, and the Quiet hours row. Rendered inside Home's This
 * Device card and in Settings › This Device with identical test IDs
 * (`home-station-settings-toggle`, `home-public-peers`, …). No Save button.
 *
 * The disclosure keeps its own open state (`initialOpen`) unless the host
 * passes `open` and `onOpenChange`. Home does, so it can close the disclosure
 * again before the Home tour starts (`useHomeCards`).
 */
export function StationSettings({
    controls,
    quietHours,
    onOpenQuietHours,
    notice,
    onRetry,
    scrollRef,
    initialOpen = false,
    open: controlledOpen,
    onOpenChange,
    leadingDivider = true,
}: {
    readonly controls: ThisDeviceSettingsControls | null;
    readonly quietHours: QuietHoursSummary;
    readonly onOpenQuietHours: () => void;
    readonly notice: ThisDeviceNotice;
    readonly onRetry?: () => void;
    readonly scrollRef: React.RefObject<any>;
    readonly initialOpen?: boolean;
    /** Host-owned open state; pass with `onOpenChange`. */
    readonly open?: boolean;
    readonly onOpenChange?: (open: boolean) => void;
    /** Home separates the disclosure from the PUBLIC/PERSONAL tiles. */
    readonly leadingDivider?: boolean;
}) {
    const { skin } = useAppAppearance();
    const [ownOpen, setOwnOpen] = React.useState(initialOpen);
    const open = controlledOpen ?? ownOpen;
    const toggle = () => {
        if (controlledOpen === undefined) setOwnOpen(!open);
        onOpenChange?.(!open);
    };
    return (
        <>
            {notice ? <NoticeLine notice={notice} onRetry={onRetry} /> : null}
            {controls ? (
                <>
                    {leadingDivider ? <CardDivider /> : null}
                    <SettingsDisclosureRow expanded={open} onPress={toggle} />
                    <Disclosure expanded={open} testID="home-station-settings">
                        <View style={{ paddingTop: 10, gap: 14 }}>
                            <ThisDeviceSettings
                                controls={controls}
                                scrollRef={scrollRef}
                            />
                            <View
                                style={{
                                    height: 1,
                                    backgroundColor: skin.home.divider,
                                }}
                            />
                            <QuietHoursRow
                                summary={quietHours}
                                onPress={onOpenQuietHours}
                            />
                        </View>
                    </Disclosure>
                </>
            ) : null}
        </>
    );
}

function SettingsDisclosureRow({
    expanded,
    onPress,
}: {
    readonly expanded: boolean;
    readonly onPress: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID="home-station-settings-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            aria-expanded={expanded}
            accessibilityLabel={t("HOME_STATION_SETTINGS_I18N.string")}
            onPress={onPress}
            style={[
                {
                    minHeight: 44,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    borderRadius: 10,
                    backgroundColor: hovered
                        ? skin.home.tileSurface
                        : "transparent",
                },
                focusStyle,
            ]}
        >
            <SectionLabel>
                {t("HOME_STATION_SETTINGS_I18N.string")}
            </SectionLabel>
            <DisclosureChevron expanded={expanded} color={skin.home.text} />
        </Pressable>
    );
}

/** Grouped Public/Personal sliders, Speed per peer and the real bandwidth helper. */
export function ThisDeviceSettings({
    controls,
    scrollRef,
}: {
    readonly controls: ThisDeviceSettingsControls;
    readonly scrollRef: React.RefObject<any>;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const {
        baseline,
        desired,
        personalMin,
        disabled,
        dimmed,
        onStage,
        onRelease,
    } = controls;
    const publicRange = { min: 1, max: INPROXY_MAX_CLIENTS_MAX };
    const personalRange = { min: personalMin, max: INPROXY_MAX_CLIENTS_MAX };
    const bandwidth = resolveFullUseBandwidth(desired);
    const helperStyle = {
        fontFamily: "JuraMedium",
        fontSize: 12,
        lineHeight: 16,
        color: skin.home.secondaryText,
    } as const;

    const publicValue = (value: number) =>
        clampPeerLimit(value, desired.maxPersonalClients, publicRange);
    const personalValue = (value: number) =>
        clampPeerLimit(value, desired.maxClients, personalRange);

    return (
        <>
            <View
                {...glassCardTintMarker(skin.id)}
                style={{
                    backgroundColor: skin.home.tileSurface,
                    borderRadius: 14,
                    padding: 12,
                    gap: 14,
                }}
            >
                <EditableNumberSlider
                    testID="home-public-peers"
                    layout="stacked"
                    label={t("HOME_PUBLIC_PEERS_I18N.string")}
                    valueLabel={t("HOME_UP_TO_I18N.string", {
                        value: desired.maxClients,
                    })}
                    originalValue={baseline.maxClients}
                    stagedValue={desired.maxClients}
                    min={publicRange.min}
                    max={publicRange.max}
                    disabled={disabled}
                    dimmed={dimmed}
                    scrollRef={scrollRef}
                    onChange={async (value) => {
                        onStage({ maxClients: publicValue(value) });
                    }}
                    onCommit={(value) =>
                        onRelease({ maxClients: publicValue(value) })
                    }
                />
                <EditableNumberSlider
                    testID="home-personal-peers"
                    layout="stacked"
                    label={t("HOME_PERSONAL_PEERS_I18N.string")}
                    valueLabel={t("HOME_UP_TO_I18N.string", {
                        value: desired.maxPersonalClients,
                    })}
                    originalValue={baseline.maxPersonalClients}
                    stagedValue={desired.maxPersonalClients}
                    min={personalRange.min}
                    max={personalRange.max}
                    disabled={disabled}
                    dimmed={dimmed}
                    scrollRef={scrollRef}
                    onChange={async (value) => {
                        onStage({ maxPersonalClients: personalValue(value) });
                    }}
                    onCommit={(value) =>
                        onRelease({ maxPersonalClients: personalValue(value) })
                    }
                />
                <Text style={helperStyle}>
                    {t("HOME_COMBINED_PEERS_NOTE_I18N.string", {
                        max: INPROXY_MAX_CLIENTS_TOTAL_MAX,
                    })}
                </Text>
            </View>
            <View style={{ height: 1, backgroundColor: skin.home.divider }} />
            <View style={{ gap: 6 }}>
                <EditableNumberSlider
                    testID="home-speed-per-peer"
                    layout="stacked"
                    label={t("HOME_SPEED_PER_PEER_I18N.string")}
                    valueLabel={t("HOME_UP_TO_MBPS_I18N.string", {
                        value: bytesToMB(desired.limitUpstreamBytesPerSecond),
                    })}
                    originalValue={bytesToMB(
                        baseline.limitUpstreamBytesPerSecond,
                    )}
                    stagedValue={bytesToMB(desired.limitUpstreamBytesPerSecond)}
                    min={SPEED_MIN_MBPS}
                    max={INPROXY_MAX_MBPS_PER_PEER_MAX}
                    disabled={disabled}
                    dimmed={dimmed}
                    scrollRef={scrollRef}
                    onChange={async (value) => {
                        onStage({
                            limitUpstreamBytesPerSecond: MBToBytes(value),
                            limitDownstreamBytesPerSecond: MBToBytes(value),
                        });
                    }}
                    onCommit={(value) =>
                        onRelease({
                            limitUpstreamBytesPerSecond: MBToBytes(value),
                            limitDownstreamBytesPerSecond: MBToBytes(value),
                        })
                    }
                />
                <Text testID="home-bandwidth-helper" style={helperStyle}>
                    {bandwidth.upstream === bandwidth.downstream
                        ? t("HOME_FULL_USE_BANDWIDTH_I18N.string", {
                              value: bandwidth.upstream,
                          })
                        : t("HOME_FULL_USE_BANDWIDTH_SPLIT_I18N.string", {
                              up: bandwidth.upstream,
                              down: bandwidth.downstream,
                          })}
                </Text>
            </View>
        </>
    );
}

/**
 * Off or the actual local schedule in the device's locale and 12/24-hour
 * format (“22:00–07:00”, “10:00 PM–7:00 AM”); opens the Quiet hours page.
 */
function QuietHoursRow({
    summary,
    onPress,
}: {
    readonly summary: QuietHoursSummary;
    readonly onPress: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const clock = useQuietHoursClock();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const value = summary
        ? t("HOME_QUIET_HOURS_RANGE_I18N.string", {
              start: formatQuietHoursTime(summary.start, clock),
              end: formatQuietHoursTime(summary.end, clock),
          })
        : t("HOME_QUIET_HOURS_OFF_I18N.string");
    return (
        <Pressable
            {...interaction}
            testID="home-quiet-hours"
            accessibilityRole="button"
            accessibilityLabel={`${t("HOME_QUIET_HOURS_I18N.string")}, ${value}`}
            onPress={onPress}
            style={[
                {
                    minHeight: 48,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderRadius: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    backgroundColor: hovered
                        ? skin.home.tileSurface
                        : "transparent",
                },
                focusStyle,
            ]}
        >
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 15,
                        color: skin.home.text,
                    }}
                >
                    {t("HOME_QUIET_HOURS_I18N.string")}
                </Text>
                <Text
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 12,
                        color: skin.home.secondaryText,
                    }}
                >
                    {t("HOME_QUIET_HOURS_DESCRIPTION_I18N.string")}
                </Text>
            </View>
            <Text
                testID="home-quiet-hours-value"
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 15,
                    color: skin.home.text,
                    fontVariant: ["tabular-nums"],
                }}
            >
                {value}
            </Text>
            <Icon name="chevron-right" color={skin.home.text} size={20} />
        </Pressable>
    );
}

function NoticeLine({
    notice,
    onRetry,
}: {
    readonly notice: Exclude<ThisDeviceNotice, null>;
    readonly onRetry?: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const error = notice !== "next-start";
    const message =
        notice === "next-start"
            ? t("HOME_NEXT_START_SETTINGS_I18N.string")
            : notice === "load-failed"
              ? t("RUNTIME_SETTINGS_LOAD_FAILED_I18N.string")
              : notice === "invalid"
                ? t("HOME_SETTINGS_INVALID_I18N.string")
                : t("HOME_SETTINGS_APPLY_FAILED_I18N.string");
    return (
        <View
            testID={`home-this-device-notice-${notice}`}
            style={{
                marginTop: 10,
                gap: 6,
                flexDirection: "row",
                alignItems: "center",
                flexWrap: "wrap",
            }}
        >
            <Text
                accessibilityRole={error ? "alert" : "text"}
                style={{
                    flex: 1,
                    minWidth: 160,
                    fontFamily: "JuraMedium",
                    fontSize: 12,
                    lineHeight: 16,
                    color: error ? skin.home.errorText : skin.home.text,
                }}
            >
                {message}
            </Text>
            {onRetry && error && notice !== "invalid" ? (
                <Pressable
                    testID="home-this-device-retry"
                    accessibilityRole="button"
                    onPress={onRetry}
                    style={{
                        minHeight: 44,
                        minWidth: 44,
                        paddingHorizontal: 12,
                        justifyContent: "center",
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: skin.home.outlineBorder,
                    }}
                >
                    <Text
                        style={{
                            fontFamily: "JuraBold",
                            fontSize: 13,
                            color: skin.home.text,
                        }}
                    >
                        {t("TRY_AGAIN_I18N.string")}
                    </Text>
                </Pressable>
            ) : null}
        </View>
    );
}
