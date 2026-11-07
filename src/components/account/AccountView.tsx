import React from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { AccountGroup, AccountRow } from "@/src/components/account/AccountRows";
import {
    type AccountSubscriptionChip,
    type AccountSubscriptionSummary,
    accountMonogram,
    signInMethodKey,
} from "@/src/components/account/accountModel";
import { Button } from "@/src/components/ui/Button";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import type { HostedAccountSignInMethod } from "@/src/hosted/auth/accountIdentity";
import type { HostedSignOutCleanupNotice } from "@/src/hosted/experience/useHostedSignOutCleanupNotice";

export interface AccountSubscriptionAction {
    readonly label: string;
    readonly onPress: () => void;
    readonly loading?: boolean;
    readonly testID: string;
}

export interface AccountSignedInModel {
    readonly email: string | null;
    readonly method: HostedAccountSignInMethod | null;
    readonly subscription: AccountSubscriptionSummary;
    /** Existing billing destination; the row shows a chevron only when set. */
    readonly onOpenSubscription?: () => void;
    readonly subscriptionTestID?: string;
    /** Existing billing actions kept from the previous page (renew, restore, …). */
    readonly subscriptionActions: readonly AccountSubscriptionAction[];
    readonly onSignOut: (source: View | null) => void;
    readonly onDelete: (source: View | null) => void;
    /** Another account action is running. */
    readonly busy: boolean;
}

export interface AccountSignInModel {
    readonly onPress: () => void;
    readonly loading: boolean;
    readonly error: string | null;
}

/**
 * Account sub-page (Figma `1427:9263` signed out, `1427:9534`
 * signed in). Presentational: the route container supplies real identity,
 * entitlement and actions; the visual lab supplies fixtures.
 */
export function AccountView({
    signedIn,
    signIn,
    notice,
    error,
    returnToConduitNotice = null,
    signOutCleanup = null,
}: {
    readonly signedIn: AccountSignedInModel | null;
    readonly signIn: AccountSignInModel;
    readonly notice?: string | null;
    readonly error?: string | null;
    /** W4: after a change from a desktop handoff, “Return to Conduit to see the change.” */
    readonly returnToConduitNotice?: string | null;
    /** Signed out, but the saved sign-in couldn't be removed: warning and Try again. */
    readonly signOutCleanup?: HostedSignOutCleanupNotice | null;
}) {
    const { t } = useTranslation();
    return (
        <View
            testID={signedIn ? "account-signed-in" : "account-signed-out"}
            style={{ gap: 8, paddingHorizontal: 16, paddingTop: 8 }}
        >
            <ScreenHeader
                variant="subpage"
                title={t("ACCOUNT_I18N.string")}
                back={{
                    label: t("SETTINGS_I18N.string"),
                    accessibilityLabel: t(
                        "ACCOUNT_BACK_ACCESSIBILITY_I18N.string",
                    ),
                    fallbackHref: "/(app)/settings",
                    testID: "account-back",
                }}
            />
            <View style={{ gap: 20 }}>
                {signedIn ? (
                    <SignedInGroups model={signedIn} />
                ) : (
                    <SignedOutGroups
                        signIn={signIn}
                        signOutCleanup={signOutCleanup}
                    />
                )}
                <Caption text={notice} testID="account-notice" />
                <Caption
                    text={returnToConduitNotice}
                    testID="account-desktop-return"
                />
                <Caption text={error} testID="account-error" error />
            </View>
        </View>
    );
}

function SignedOutGroups({
    signIn,
    signOutCleanup,
}: {
    readonly signIn: AccountSignInModel;
    readonly signOutCleanup: HostedSignOutCleanupNotice | null;
}) {
    const { t } = useTranslation();
    return (
        <>
            {signOutCleanup ? (
                <View testID="hosted-sign-out-cleanup" style={{ gap: 12 }}>
                    <Caption
                        text={signOutCleanup.message}
                        testID="hosted-sign-out-cleanup-warning"
                        error
                    />
                    <View style={{ paddingHorizontal: 18 }}>
                        <Button
                            testID="hosted-sign-out-cleanup-retry"
                            variant="secondary"
                            label={signOutCleanup.retryLabel}
                            loading={signOutCleanup.pending}
                            onPress={signOutCleanup.onRetry}
                        />
                    </View>
                </View>
            ) : null}
            <AccountGroup>
                <AccountRow
                    testID="account-signin"
                    leading={{ icon: "sign-in" }}
                    label={t("SIGN_IN_I18N.string")}
                    secondary={t("ACCOUNT_SIGN_IN_DESCRIPTION_I18N.string")}
                    chevron
                    loading={signIn.loading}
                    onPress={signIn.onPress}
                />
            </AccountGroup>
            <Caption
                text={t("ACCOUNT_SIGNED_OUT_HELPER_I18N.string")}
                testID="account-signed-out-helper"
            />
            <Caption text={signIn.error} testID="account-signin-error" error />
        </>
    );
}

function SignedInGroups({ model }: { readonly model: AccountSignedInModel }) {
    const { t } = useTranslation();
    const signOutRow = React.useRef<View>(null);
    const deleteRow = React.useRef<View>(null);
    const methodKey = signInMethodKey(model.method);
    const chip = model.subscription.chip;
    // Without an email the row states only what is known (“Signed in with
    // Google”, else “Signed in”) under a plain “Account” heading, never
    // “Signed in as” with nothing after it.
    const email = model.email;
    return (
        <>
            <AccountGroup
                heading={
                    email
                        ? t("ACCOUNT_SIGNED_IN_AS_I18N.string")
                        : t("ACCOUNT_I18N.string")
                }
                testID="account-profile"
            >
                <AccountRow
                    testID="account-identity"
                    leading={{ monogram: accountMonogram(email) }}
                    label={
                        email ??
                        t(methodKey ?? "ACCOUNT_SIGNED_IN_FALLBACK_I18N.string")
                    }
                    secondary={email && methodKey ? t(methodKey) : null}
                />
            </AccountGroup>
            <AccountGroup
                heading={t("ACCOUNT_SUBSCRIPTION_I18N.string")}
                testID="account-subscription-group"
            >
                <AccountRow
                    testID={model.subscriptionTestID ?? "account-subscription"}
                    leading={{ icon: "cloud" }}
                    label={t("ACCOUNT_CONDUIT_CLOUD_I18N.string")}
                    chip={chip ? chipLabel(chip, t) : null}
                    secondary={
                        chip ? null : t("ACCOUNT_NO_SUBSCRIPTION_I18N.string")
                    }
                    chevron={Boolean(model.onOpenSubscription)}
                    disabled={model.busy}
                    onPress={model.onOpenSubscription}
                />
                {model.subscriptionActions.map((action) => (
                    <AccountRow
                        key={action.testID}
                        testID={action.testID}
                        divider
                        leading={{ icon: "cloud" }}
                        label={action.label}
                        loading={action.loading}
                        disabled={model.busy}
                        onPress={action.onPress}
                    />
                ))}
            </AccountGroup>
            <AccountGroup>
                <AccountRow
                    ref={signOutRow}
                    testID="account-signout"
                    leading={{ icon: "sign-out" }}
                    label={t("SIGN_OUT_I18N.string")}
                    disabled={model.busy}
                    onPress={() => model.onSignOut(signOutRow.current)}
                />
            </AccountGroup>
            <AccountGroup>
                <AccountRow
                    ref={deleteRow}
                    testID="account-delete"
                    leading={{ icon: "delete" }}
                    label={t("DELETE_ACCOUNT_I18N.string")}
                    danger
                    disabled={model.busy}
                    onPress={() => model.onDelete(deleteRow.current)}
                />
            </AccountGroup>
        </>
    );
}

function chipLabel(
    chip: AccountSubscriptionChip,
    t: ReturnType<typeof useTranslation>["t"],
): string {
    switch (chip.kind) {
        case "renews":
            return t("ACCOUNT_RENEWS_DATE_I18N.string", { date: chip.date });
        case "active":
            return t("ACCOUNT_STATUS_ACTIVE_I18N.string");
        case "ends":
            return t("ACCOUNT_EXPIRES_ON_I18N.string", { date: chip.date });
        case "not-renewing":
            return t("ACCOUNT_STATUS_NOT_RENEWING_I18N.string");
        case "expired":
            return t("ACCOUNT_STATUS_EXPIRED_I18N.string");
    }
}

function Caption({
    text,
    testID,
    error = false,
}: {
    readonly text: string | null | undefined;
    readonly testID: string;
    readonly error?: boolean;
}) {
    const { skin } = useAppAppearance();
    if (!text) return null;
    return (
        <Text
            testID={testID}
            accessibilityRole={error ? "alert" : undefined}
            accessibilityLiveRegion={error ? "polite" : undefined}
            style={{
                paddingHorizontal: 18,
                fontFamily: "JuraMedium",
                fontSize: 14,
                lineHeight: 20,
                color: error ? skin.home.errorText : skin.home.text,
            }}
        >
            {text}
        </Text>
    );
}
