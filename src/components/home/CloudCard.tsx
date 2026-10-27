import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    CardDivider,
    ConnectionStat,
    CountValue,
    SectionLabel,
    StationCard,
} from "@/src/components/home/StationCard";
import {
    CLOUD_PERSONAL_PEER_CAP,
    CLOUD_PUBLIC_PEER_CAP,
    type StationCapacity,
} from "@/src/components/home/homeStationModel";

/**
 * Conduit Cloud card (Figma `1324:4618`, `1403:12278`): fixed 99/99 limits with
 * reported hosted counts; no sliders or pairing link. Render only for an owned,
 * accessible Cloud station — never as a placeholder for a signed-out account.
 */
export function CloudCard({
    expanded,
    onToggle,
    capacity,
    metricsPending,
    emphasis = null,
}: {
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly capacity: StationCapacity;
    readonly metricsPending: boolean;
    /** Personal pool orb focus outlines the PERSONAL tile. */
    readonly emphasis?: "personal" | null;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const countText = metricsPending ? "–" : String(capacity.total.connected);
    return (
        <StationCard
            id="cloud"
            title={t("HOME_CLOUD_I18N.string")}
            expanded={expanded}
            onToggle={onToggle}
            accessibilityLabel={t(
                "HOME_STATION_CARD_ACCESSIBILITY_I18N.string",
                {
                    station: t("HOME_CLOUD_I18N.string"),
                    connected: countText,
                    cap: capacity.total.cap,
                },
            )}
            value={
                <CountValue
                    testID="home-cloud-total"
                    count={countText}
                    suffix={
                        expanded
                            ? t("HOME_CONNECTED_SUFFIX_I18N.string")
                            : `/ ${capacity.total.cap}`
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
                        testID="home-cloud-public"
                        label={t("HOME_PUBLIC_I18N.string")}
                        pool={capacity.public}
                        pending={metricsPending}
                    />
                    <ConnectionStat
                        testID="home-cloud-personal"
                        label={t("HOME_PERSONAL_I18N.string")}
                        pool={capacity.personal}
                        pending={metricsPending}
                        emphasized={emphasis === "personal"}
                    />
                </View>
                <Text
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 12,
                        lineHeight: 16,
                        color: skin.home.secondaryText,
                        marginTop: 4,
                    }}
                >
                    {t("HOME_CLOUD_FIXED_LIMIT_I18N.string", {
                        publicCap: CLOUD_PUBLIC_PEER_CAP,
                        personalCap: CLOUD_PERSONAL_PEER_CAP,
                    })}
                </Text>
            </View>
        </StationCard>
    );
}
