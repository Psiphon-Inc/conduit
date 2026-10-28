/*
 * Copyright (c) 2026, Psiphon Inc.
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
import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Icon } from "@/src/components/Icon";
import { useModal } from "@/src/components/ModalStore";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { Button } from "@/src/components/ui/Button";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

/**
 * Shared option C panel (Figma confirm set `1427:9582`, “Open Ryve” `1470:42`
 * / “Get Ryve” `1470:62`): centred glass info modal grown from the tapped
 * OAT button or Rewards row (350 ms; 250 ms back; Reduce Motion 150 ms
 * crossfade). Jura Bold 22/28 title, Medium 15/22 body, Primary then Outline
 * actions. Info modal: X, scrim, Escape and Android back close it.
 * `onDismissed` runs after the close morph, once the ModalStore entry is
 * released, with the action that closed it (null for X/scrim/Back/Escape).
 */
export function RyveInfoPanel<Action extends string>({
    source,
    testID,
    title,
    body,
    primary,
    secondary,
    notice,
    onDismissed,
}: {
    readonly source: ModalSourceRect | null;
    readonly testID: string;
    readonly title: string;
    readonly body: string;
    readonly primary: {
        readonly label: string;
        readonly action: Action;
        /** Runs instead of closing; resolve true to close, false to stay open. */
        readonly run?: () => Promise<boolean>;
    };
    /** Omitted for single-action panels (too many stations: Close only). */
    readonly secondary?: { readonly label: string; readonly action: Action };
    readonly notice?: string | null;
    readonly onDismissed?: (action: Action | null) => void;
}) {
    const { skin } = useAppAppearance();
    const { closeModal } = useModal();
    const chosen = React.useRef<Action | null>(null);
    const [pending, setPending] = React.useState(false);
    const onDismissedRef = React.useRef(onDismissed);
    onDismissedRef.current = onDismissed;
    const textColor = skin.home.text;

    return (
        <MorphModalPanel
            source={source}
            onDismissed={() => {
                closeModal();
                onDismissedRef.current?.(chosen.current);
            }}
            accessibilityLabel={title}
            testID={testID}
            actions={(close) => (
                <View style={{ gap: 10, paddingTop: 8 }}>
                    <Button
                        testID={`${testID}-primary`}
                        label={primary.label}
                        loading={pending}
                        onPress={() => {
                            if (!primary.run) {
                                chosen.current = primary.action;
                                close();
                                return;
                            }
                            setPending(true);
                            void primary
                                .run()
                                .then((done) => {
                                    if (!done) return;
                                    chosen.current = primary.action;
                                    close();
                                })
                                .finally(() => setPending(false));
                        }}
                    />
                    {secondary ? (
                        <Button
                            testID={`${testID}-secondary`}
                            variant="secondary"
                            label={secondary.label}
                            onPress={() => {
                                chosen.current = secondary.action;
                                close();
                            }}
                        />
                    ) : null}
                </View>
            )}
        >
            {(close) => (
                <View style={{ gap: 12 }}>
                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "flex-start",
                            gap: 10,
                        }}
                    >
                        <Text
                            accessibilityRole="header"
                            style={{
                                flex: 1,
                                fontFamily: "JuraBold",
                                fontSize: 22,
                                lineHeight: 28,
                                color: textColor,
                            }}
                        >
                            {title}
                        </Text>
                        <RyveCloseButton
                            testID={`${testID}-close`}
                            color={textColor}
                            onPress={close}
                        />
                    </View>
                    <Text
                        testID={`${testID}-body`}
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 15,
                            lineHeight: 22,
                            color: textColor,
                        }}
                    >
                        {body}
                    </Text>
                    {notice ? (
                        <Text
                            testID={`${testID}-notice`}
                            accessibilityRole="alert"
                            style={{
                                fontFamily: "JuraMedium",
                                fontSize: 14,
                                lineHeight: 20,
                                color: skin.home.errorText,
                            }}
                        >
                            {notice}
                        </Text>
                    ) : null}
                </View>
            )}
        </MorphModalPanel>
    );
}

/** 44px X used by the Ryve panels (hover 8% / press 12%, shared focus ring). */
export function RyveCloseButton({
    testID,
    color,
    onPress,
}: {
    readonly testID: string;
    readonly color: string;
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
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={t("CLOSE_RYVE_MODAL_ACCESSIBILITY_I18N.string")}
            onPress={onPress}
            style={({ pressed }) => [
                {
                    width: 44,
                    height: 44,
                    margin: -10,
                    borderRadius: 22,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : "transparent",
                },
                focusStyle,
            ]}
        >
            <Icon name="close" color={color} size={24} />
        </Pressable>
    );
}

/**
 * Android first tap once Ryve is installed (option C): “Earn OAT rewards in
 * Ryve”, Open Ryve / Not now.
 */
export function RyveExplainerModal({
    source,
    onOpenRyve,
}: {
    readonly source: ModalSourceRect | null;
    /** Runs after the explainer has closed, only when Open Ryve was chosen. */
    readonly onOpenRyve: () => void;
}) {
    const { t } = useTranslation();
    return (
        <RyveInfoPanel
            source={source}
            testID="ryve-explainer"
            title={t("RYVE_EXPLAINER_TITLE_I18N.string")}
            body={t("RYVE_EXPLAINER_BODY_I18N.string")}
            primary={{ label: t("OPEN_RYVE_I18N.string"), action: "open" }}
            secondary={{ label: t("NOT_NOW_I18N.string"), action: "dismiss" }}
            onDismissed={(action) => {
                if (action === "open") onOpenRyve();
            }}
        />
    );
}

/**
 * Ryve not installed (every tap on Android, the first included: fewest
 * taps), or no claim to hand over on web: “Get Ryve to claim your rewards”, Get Ryve ↗ (platform store) /
 * Not now. A store that cannot be opened keeps the modal open with an
 * inline notice instead of pretending it opened.
 */
export function GetRyveModal({
    source,
    openStore,
}: {
    readonly source: ModalSourceRect | null;
    /** Opens the platform store listing; rejects when it cannot be opened. */
    readonly openStore: () => Promise<void>;
}) {
    const { t } = useTranslation();
    const [failed, setFailed] = React.useState(false);
    return (
        <RyveInfoPanel
            source={source}
            testID="ryve-get"
            title={t("RYVE_GET_TITLE_I18N.string")}
            body={t("RYVE_GET_BODY_I18N.string")}
            notice={failed ? t("RYVE_STORE_FAILURE_I18N.string") : null}
            primary={{
                label: t("GET_RYVE_EXTERNAL_I18N.string"),
                action: "store",
                run: async () => {
                    try {
                        await openStore();
                        return true;
                    } catch {
                        setFailed(true);
                        return false;
                    }
                },
            }}
            secondary={{ label: t("NOT_NOW_I18N.string"), action: "dismiss" }}
        />
    );
}

export type RyveFailureReason =
    | { readonly kind: "open-failed" }
    | { readonly kind: "identity-unavailable" }
    | { readonly kind: "invalid-claim" }
    | { readonly kind: "too-many"; readonly count: number };

/**
 * Truthful failure; nothing was handed to Ryve. Ryve reported as installed
 * refused the link, this device's station identity is not available, a
 * claim's key material is malformed, or more stations are eligible than one
 * claim bundle holds (16; never silently truncated — Close only). Try again
 * repeats the whole handoff from a fresh snapshot after closing.
 */
export function RyveFailureModal({
    source,
    reason,
    onRetry,
}: {
    readonly source: ModalSourceRect | null;
    readonly reason: RyveFailureReason;
    readonly onRetry: () => void;
}) {
    const { t } = useTranslation();
    if (reason.kind === "too-many")
        return (
            <RyveInfoPanel
                source={source}
                testID="ryve-failure"
                title={t("RYVE_TOO_MANY_TITLE_I18N.string")}
                body={t("RYVE_TOO_MANY_BODY_I18N.string", {
                    count: reason.count,
                })}
                primary={{ label: t("CLOSE_I18N.string"), action: "dismiss" }}
            />
        );
    const body = {
        "open-failed": "RYVE_LINK_FAILURE_I18N.string",
        "identity-unavailable": "RYVE_IDENTITY_UNAVAILABLE_I18N.string",
        "invalid-claim": "RYVE_INVALID_CLAIM_I18N.string",
    }[reason.kind];
    return (
        <RyveInfoPanel
            source={source}
            testID="ryve-failure"
            title={t("RYVE_FAILURE_TITLE_I18N.string")}
            body={t(body)}
            primary={{ label: t("TRY_AGAIN_I18N.string"), action: "retry" }}
            secondary={{ label: t("CLOSE_I18N.string"), action: "dismiss" }}
            onDismissed={(action) => {
                if (action === "retry") onRetry();
            }}
        />
    );
}
