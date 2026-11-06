import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useHighlightTargetActivation } from "@/src/components/guidedFlow";
import {
    CardDivider,
    ConnectionStat,
    CountValue,
    SectionLabel,
    StationCard,
    StationCardAction,
    StationCardStatus,
} from "@/src/components/home/StationCard";
import {
    type QuietHoursSummary,
    StationSettings,
    type ThisDeviceNotice,
    type ThisDeviceSettingsControls,
} from "@/src/components/home/StationSettings";
import { type StationCapacity } from "@/src/components/home/homeStationModel";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";

export type {
    ThisDeviceNotice,
    ThisDeviceSettingsControls,
} from "@/src/components/home/StationSettings";

/**
 * This Device card (Figma `1334:2`, `1327:2`, `1403:11981`): collapsed header
 * shows live total against the configured total; expanded shows PUBLIC and
 * PERSONAL tiles and the shared `StationSettings` (also rendered by
 * Settings › This Device). No Save button: slider release goes through the
 * owner, which asks before a restart only when peers are connected.
 */
export function ThisDeviceCard({
    expanded,
    onToggle,
    capacity,
    metricsPending,
    waitingForPeers = false,
    controls,
    quietHours,
    onOpenQuietHours,
    notice,
    onRetry,
    scrollRef,
    initialSettingsOpen = false,
    settingsOpen,
    onSettingsOpenChange,
    emphasis = null,
    onTurnOn,
}: {
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly capacity: StationCapacity;
    readonly metricsPending: boolean;
    /**
     * Running and announcing with nobody connected: “Waiting for people to
     * connect…” under the header, collapsed or expanded.
     */
    readonly waitingForPeers?: boolean;
    readonly controls: ThisDeviceSettingsControls | null;
    readonly quietHours: QuietHoursSummary;
    readonly onOpenQuietHours: () => void;
    readonly notice: ThisDeviceNotice;
    readonly onRetry?: () => void;
    readonly scrollRef: React.RefObject<any>;
    readonly initialSettingsOpen?: boolean;
    /** Host-owned Station settings disclosure state (`StationSettings`). */
    readonly settingsOpen?: boolean;
    readonly onSettingsOpenChange?: (open: boolean) => void;
    /** Personal pool orb focus outlines the PERSONAL tile. */
    readonly emphasis?: "personal" | null;
    /**
     * While the (displayed) station is off: “Tap to turn on” replaces the
     * count and turns the station on (same owner as the header switch).
     */
    readonly onTurnOn?: () => void;
}) {
    const { t } = useTranslation();
    // Home tour step 3 spotlights the whole card: besides its header
    // toggle, “Tap to turn on” and the Station settings disclosure also
    // move the tour on.
    const tourActivated = useHighlightTargetActivation(
        HOME_TOUR_TARGET_IDS.thisDevice,
    );
    const total = capacity.total;
    const countText = metricsPending ? "–" : String(total.connected);
    return (
        <StationCard
            id="this-device"
            // Home tour step 3 (“Who’s connected”) spotlights the card.
            highlightTargetId={HOME_TOUR_TARGET_IDS.thisDevice}
            title={t("HOME_THIS_DEVICE_I18N.string")}
            expanded={expanded}
            onToggle={onToggle}
            // Off, the count is replaced by “Tap to turn on”, so the toggle
            // says the station is off instead of “0 of n connected”.
            accessibilityLabel={
                onTurnOn
                    ? t("HOME_STATION_CARD_OFF_ACCESSIBILITY_I18N.string", {
                          station: t("HOME_THIS_DEVICE_I18N.string"),
                      })
                    : t("HOME_STATION_CARD_ACCESSIBILITY_I18N.string", {
                          station: t("HOME_THIS_DEVICE_I18N.string"),
                          connected: countText,
                          cap: total.cap,
                      })
            }
            action={
                onTurnOn ? (
                    <StationCardAction
                        testID="home-this-device-turn-on"
                        label={t("HOME_TAP_TO_TURN_ON_I18N.string")}
                        hint={t("HOME_TURN_ON_ACCESSIBILITY_HINT_I18N.string")}
                        onPress={() => {
                            onTurnOn();
                            tourActivated();
                        }}
                    />
                ) : undefined
            }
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
            status={
                waitingForPeers && !onTurnOn ? (
                    <StationCardStatus testID="home-this-device-waiting">
                        {t("HOME_THIS_DEVICE_WAITING_I18N.string")}
                    </StationCardStatus>
                ) : undefined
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
                        emphasized={emphasis === "personal"}
                    />
                </View>
            </View>
            <StationSettings
                controls={controls}
                quietHours={quietHours}
                onOpenQuietHours={onOpenQuietHours}
                notice={notice}
                onRetry={onRetry}
                scrollRef={scrollRef}
                initialOpen={initialSettingsOpen}
                open={settingsOpen}
                onOpenChange={(open) => {
                    onSettingsOpenChange?.(open);
                    tourActivated();
                }}
            />
        </StationCard>
    );
}
