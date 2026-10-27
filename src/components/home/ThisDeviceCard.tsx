import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { MBToBytes, bytesToMB } from "@/src/common/utils";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { Icon } from "@/src/components/Icon";
import {
    CardDivider,
    ConnectionStat,
    CountValue,
    Disclosure,
    DisclosureChevron,
    SectionLabel,
    StationCard,
} from "@/src/components/home/StationCard";
import {
    type StationCapacity,
    clampPeerLimit,
    resolveFullUseBandwidth,
} from "@/src/components/home/homeStationModel";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import {
    INPROXY_MAX_CLIENTS_MAX,
    INPROXY_MAX_CLIENTS_TOTAL_MAX,
    INPROXY_MAX_MBPS_PER_PEER_MAX,
} from "@/src/constants";
import type { RuntimeSettingsValues } from "@/src/inproxy/runtimeSettings";

/** Same per-peer speed range as Settings; MB/s is decimal (1 MB = 1,000,000 B). */
const SPEED_MIN_MBPS = 2;

export type ThisDeviceNotice =
    | "next-start"
    | "apply-failed"
    | "load-failed"
    | "invalid"
    | null;

/** Live preview/release wiring; Home passes the shared runtime owner. */
export interface ThisDeviceSettingsControls {
    readonly baseline: RuntimeSettingsValues;
    readonly desired: RuntimeSettingsValues;
    readonly personalMin: number;
    readonly disabled: boolean;
    readonly onStage: (patch: Partial<RuntimeSettingsValues>) => void;
    readonly onRelease: (patch: Partial<RuntimeSettingsValues>) => void;
}

/**
 * This Device card (Figma `1334:2`, `1327:2`, `1403:11981`): collapsed header
 * shows live total against the configured total; expanded shows PUBLIC and
 * PERSONAL tiles and the Station settings disclosure. No Save button: slider
 * release goes through the owner's restart confirmation.
 */
export function ThisDeviceCard({
    expanded,
    onToggle,
    capacity,
    metricsPending,
    controls,
    quietHours,
    onOpenQuietHours,
    notice,
    onRetry,
    scrollRef,
    initialSettingsOpen = false,
}: {
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly capacity: StationCapacity;
    readonly metricsPending: boolean;
    readonly controls: ThisDeviceSettingsControls | null;
    readonly quietHours: {
        readonly start: string;
        readonly end: string;
    } | null;
    readonly onOpenQuietHours: () => void;
    readonly notice: ThisDeviceNotice;
    readonly onRetry?: () => void;
    readonly scrollRef: React.RefObject<any>;
    readonly initialSettingsOpen?: boolean;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const [settingsOpen, setSettingsOpen] = React.useState(initialSettingsOpen);
    const total = capacity.total;
    const countText = metricsPending ? "–" : String(total.connected);
    return (
        <StationCard
            id="this-device"
            title={t("HOME_THIS_DEVICE_I18N.string")}
            expanded={expanded}
            onToggle={onToggle}
            accessibilityLabel={t(
                "HOME_STATION_CARD_ACCESSIBILITY_I18N.string",
                {
                    station: t("HOME_THIS_DEVICE_I18N.string"),
                    connected: countText,
                    cap: total.cap,
                },
            )}
            value={
                <CountValue
                    testID="home-this-device-total"
                    count={countText}
                    suffix={
                        expanded
                            ? t("HOME_CONNECTED_SUFFIX_I18N.string")
                            : `/ ${total.cap}`
                    }
                />
            }
        >
            <CardDivider />
            <View style={{ gap: 8 }}>
                <SectionLabel>
                    {t("HOME_CONNECTED_NOW_I18N.string")}
                </SectionLabel>
                <View style={{ flexDirection: "row", gap: 12 }}>
                    <ConnectionStat
                        testID="home-this-device-public"
                        label={t("HOME_PUBLIC_I18N.string")}
                        pool={capacity.public}
                        pending={metricsPending}
                    />
                    <ConnectionStat
                        testID="home-this-device-personal"
                        label={t("HOME_PERSONAL_I18N.string")}
                        pool={capacity.personal}
                        pending={metricsPending}
                    />
                </View>
            </View>
            {notice ? <NoticeLine notice={notice} onRetry={onRetry} /> : null}
            {controls ? (
                <>
                    <CardDivider />
                    <SettingsDisclosureRow
                        expanded={settingsOpen}
                        onPress={() => setSettingsOpen((open) => !open)}
                    />
                    <Disclosure
                        expanded={settingsOpen}
                        testID="home-station-settings"
                    >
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
        </StationCard>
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
    const { baseline, desired, personalMin, disabled, onStage, onRelease } =
        controls;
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

/** Off or the actual local schedule; opens the existing working Quiet hours path. */
function QuietHoursRow({
    summary,
    onPress,
}: {
    readonly summary: { readonly start: string; readonly end: string } | null;
    readonly onPress: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const value = summary
        ? t("HOME_QUIET_HOURS_RANGE_I18N.string", {
              start: summary.start,
              end: summary.end,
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
