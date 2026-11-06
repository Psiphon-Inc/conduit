import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { APP_APPEARANCE_LABELS } from "@/src/appearance/appearancePreference";
import { getDisplayBuildVersion } from "@/src/buildInfo";
import { isE2E } from "@/src/common/e2e";
import { useRyveAction } from "@/src/components/nav/useRyveAction";
import { E2ERyveClaimStatusTargets } from "@/src/components/ryve/E2ERyveClaimStatusTargets";
import { SettingsRow } from "@/src/components/settings/SettingsRows";
import {
    ACCOUNT_HREF,
    APPEARANCE_HREF,
    CONDUIT_CLOUD_RESOLVE_TIMEOUT_MS,
    HOSTED_SETUP_HREF,
    PERSONAL_PAIRING_HREF,
    STATION_NAME_HREF,
    resolveConduitCloudSettingsTarget,
} from "@/src/components/settings/settingsRoutes";
import { SwitchControl } from "@/src/components/ui/SwitchControl";
import { PRIVACY_POLICY_URL } from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import {
    useHostedExperienceInitialSessionResolved,
    useHostedExperienceSnapshotBootstrapPending,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import { playSound, setSoundEnabled, useSoundEnabled } from "@/src/sound";

/** General › Station name: shows the saved name or the “Conduit Station” fallback. */
export function StationNameRow() {
    const { t } = useTranslation();
    const router = useRouter();
    const { data: name } = useConduitName();
    const value =
        name && name.trim().length > 0
            ? name
            : t("CONDUIT_STATION_I18N.string");
    return (
        <SettingsRow
            testID="settings-station-name"
            icon="station-name"
            label={t("SETTINGS_STATION_NAME_I18N.string")}
            value={value}
            chevron
            onPress={() => router.push(STATION_NAME_HREF)}
        />
    );
}

/**
 * General › Conduit Cloud: an active plan opens the Dashboard's Cloud view;
 * signed out or without a plan, Cloud setup (`conduitCloudSettingsHref`).
 * A tap while the session or plan is still loading shows the row busy and
 * goes once it resolves (setup after `CONDUIT_CLOUD_RESOLVE_TIMEOUT_MS`);
 * leaving Settings meanwhile cancels it.
 */
export function ConduitCloudRow() {
    const { t } = useTranslation();
    const router = useRouter();
    const focused = useIsFocused();
    const target = resolveConduitCloudSettingsTarget({
        state: useHostedExperienceState(),
        initialSessionResolved: useHostedExperienceInitialSessionResolved(),
        snapshotBootstrapPending: useHostedExperienceSnapshotBootstrapPending(),
    });
    const targetHref = target.kind === "ready" ? target.href : null;
    const [waiting, setWaiting] = useState(false);
    useEffect(() => {
        if (!focused) setWaiting(false);
    }, [focused]);
    useEffect(() => {
        if (!waiting) return;
        if (targetHref != null) {
            setWaiting(false);
            router.push(targetHref);
            return;
        }
        const timer = setTimeout(() => {
            setWaiting(false);
            router.push(HOSTED_SETUP_HREF);
        }, CONDUIT_CLOUD_RESOLVE_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [router, targetHref, waiting]);
    return (
        <SettingsRow
            testID="settings-conduit-cloud"
            icon="cloud"
            label={t("ACCOUNT_CONDUIT_CLOUD_I18N.string")}
            chevron
            divider
            loading={waiting}
            onPress={() => {
                if (targetHref != null) router.push(targetHref);
                else setWaiting(true);
            }}
        />
    );
}

/** General › Account (existing page). */
export function AccountRow() {
    const { t } = useTranslation();
    const router = useRouter();
    return (
        <SettingsRow
            testID="settings-account"
            icon="account"
            label={t("ACCOUNT_I18N.string")}
            chevron
            divider
            onPress={() => router.push(ACCOUNT_HREF)}
        />
    );
}

/**
 * General › Appearance shows the stored preference (not the resolved skin).
 * Keeps the `skin-picker` test ID that existing verifiers anchor on.
 */
export function AppearanceRow() {
    const { t } = useTranslation();
    const router = useRouter();
    const { preference } = useAppAppearance();
    return (
        <SettingsRow
            testID="skin-picker"
            icon="appearance"
            label={t("SETTINGS_APPEARANCE_I18N.string")}
            value={t(APP_APPEARANCE_LABELS[preference])}
            chevron
            divider
            onPress={() => router.push(APPEARANCE_HREF)}
        />
    );
}

/**
 * General › Sound effects; the switch is the control, the row is static. On
 * web the shared `SwitchControl` gives it a 44px target and the accent ring.
 */
export function SoundEffectsRow() {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const soundEnabled = useSoundEnabled();
    return (
        <SettingsRow
            icon="sound"
            label={t("SETTINGS_SOUND_EFFECTS_I18N.string")}
            divider
            trailing={
                <SwitchControl
                    testID="settings-sound-toggle"
                    accessibilityLabel={t("SETTINGS_SOUND_EFFECTS_I18N.string")}
                    value={soundEnabled}
                    onValueChange={(enabled) => {
                        void setSoundEnabled(enabled);
                        // Audible sample of the new setting.
                        if (enabled) playSound("successConfirm");
                    }}
                    activeTrackColor={skin.switchActiveTrack}
                    thumbColor={skin.home.switchThumb}
                />
            }
        />
    );
}

/** Network › Personal Pairing → the Personal Pairing page. */
export function PersonalPairingRow({
    preparing,
    divider = false,
}: {
    readonly preparing: boolean;
    readonly divider?: boolean;
}) {
    const { t } = useTranslation();
    const router = useRouter();
    return (
        <SettingsRow
            testID="settings-personal-pairing"
            icon="personal-pairing"
            label={t("SETTINGS_PERSONAL_PAIRING_I18N.string")}
            secondary={
                preparing
                    ? t("PREPARING_PERSONAL_PAIRING_I18N.string")
                    : t("SETTINGS_PERSONAL_PAIRING_DESCRIPTION_I18N.string")
            }
            chevron
            divider={divider}
            onPress={() => router.push(PERSONAL_PAIRING_HREF)}
        />
    );
}

/**
 * Network › Rewards: the one shared OAT/Ryve action (`useRyveAction`). When
 * Ryve on this device reports any station claimed (Android), the row shows
 * the claim status and a Claim again row follows it.
 */
export function RewardsRow({
    divider = false,
}: {
    readonly divider?: boolean;
}) {
    const { onOpenRyve, onClaimAgain, claimSummary } = useRyveAction();
    return (
        <>
            <RewardsRows
                divider={divider}
                claimed={claimSummary?.claimed ?? 0}
                total={claimSummary?.identities.length ?? 0}
                onOpenRyve={onOpenRyve}
                onClaimAgain={onClaimAgain}
            />
            {isE2E() && Platform.OS === "android" && claimSummary ? (
                <E2ERyveClaimStatusTargets
                    identities={claimSummary.identities}
                />
            ) : null}
        </>
    );
}

/**
 * The Rewards row and, once any station is claimed in Ryve on this device,
 * its claim status (`claimed` of `total`) and the Claim again row (a
 * warning, then the claim of every station).
 */
export function RewardsRows({
    divider = false,
    claimed,
    total,
    onOpenRyve,
    onClaimAgain,
}: {
    readonly divider?: boolean;
    readonly claimed: number;
    readonly total: number;
    readonly onOpenRyve: (source: View | null) => void;
    readonly onClaimAgain?: (source: View | null) => void;
}) {
    const { t } = useTranslation();
    const row = useRef<View>(null);
    const againRow = useRef<View>(null);
    const anyClaimed = claimed > 0 && onClaimAgain != null;
    return (
        <>
            <SettingsRow
                ref={row}
                testID="settings-rewards"
                icon="rewards"
                label={t("REWARDS_I18N.string")}
                secondary={
                    !anyClaimed
                        ? t("CLAIM_REWARDS_IN_RYVE_I18N.string")
                        : claimed >= total
                          ? t("RYVE_CLAIMED_TITLE_I18N.string")
                          : t("RYVE_CLAIMED_PARTIAL_STATUS_I18N.string", {
                                claimed,
                                total,
                            })
                }
                chevron
                divider={divider}
                onPress={() => onOpenRyve(row.current)}
            />
            {anyClaimed ? (
                <SettingsRow
                    ref={againRow}
                    testID="settings-rewards-claim-again"
                    // An empty icon well keeps the label in line with Rewards.
                    leading={<View />}
                    label={t("RYVE_CLAIM_AGAIN_I18N.string")}
                    secondary={t(
                        "RYVE_CLAIM_AGAIN_ROW_DESCRIPTION_I18N.string",
                    )}
                    divider
                    onPress={() => onClaimAgain?.(againRow.current)}
                />
            ) : null}
        </>
    );
}

/** Legal rows open the existing external documents. */
export function LegalRows({
    termsOfUseUrl,
}: {
    readonly termsOfUseUrl: string;
}) {
    const { t } = useTranslation();
    return (
        <>
            <SettingsRow
                testID="settings-privacy"
                accessibilityRole="link"
                icon="privacy"
                label={t("PRIVACY_POLICY_I18N.string")}
                chevron
                onPress={() => void Linking.openURL(PRIVACY_POLICY_URL)}
            />
            <SettingsRow
                testID="settings-terms"
                accessibilityRole="link"
                icon="terms"
                label={t("TERMS_OF_USE_I18N.string")}
                chevron
                divider
                onPress={() => void Linking.openURL(termsOfUseUrl)}
            />
        </>
    );
}

/** App build version under the groups, in an opaque token colour. */
export function SettingsVersion() {
    const { skin } = useAppAppearance();
    return (
        <View style={{ alignItems: "flex-end", paddingHorizontal: 18 }}>
            <Text
                testID="settings-version"
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    color: skin.home.secondaryText,
                }}
            >
                {getDisplayBuildVersion()}
            </Text>
        </View>
    );
}
