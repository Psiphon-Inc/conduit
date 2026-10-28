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
import { useModal } from "@/src/components/ModalStore";
import { RyveClaimQR } from "@/src/components/RyveCallToAction";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { Button } from "@/src/components/ui/Button";
import { CloseGlyph } from "@/src/components/ui/CloseGlyph";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

/** Why nothing can be handed to Ryve from this tap (`planRyveClaim`). */
export type RyveFailureReason =
    | { readonly kind: "identity-unavailable" }
    | { readonly kind: "invalid-claim" }
    | { readonly kind: "too-many"; readonly count: number };

/**
 * What the Ryve claim modal shows for one tap, from one snapshot:
 * - `claim`: the planned link. `installed` is Android's `canOpenURL` answer
 *   (`true` → Open in Ryve, `false` → Get Ryve ↗); `null` where install
 *   detection is unreliable (web/iOS) → Open in Ryve and Get Ryve ↗.
 *   The claim QR (behind Reveal QR) is offered in every case, for claiming
 *   from another phone.
 * - `get`: nothing to claim here (web/iOS without a hosted claim) → Get Ryve.
 * - `failure`: a truthful reason nothing was handed over.
 */
export type RyveModalState =
    | {
          readonly kind: "claim";
          readonly link: string;
          readonly installed: boolean | null;
      }
    | { readonly kind: "get" }
    | { readonly kind: "failure"; readonly reason: RyveFailureReason };

const FAILURE_BODY = {
    "identity-unavailable": "RYVE_IDENTITY_UNAVAILABLE_I18N.string",
    "invalid-claim": "RYVE_INVALID_CLAIM_I18N.string",
} as const;

/**
 * The Ryve claim modal (decision “Ryve claim modal
 * restored”): every OAT / Settings › Rewards tap opens it, Android and web.
 * Same shell as the Home Personal Pairing modal (`MorphModalPanel`: centred
 * glass grown from the tapped control, 350 ms morph / 250 ms back, Reduce
 * Motion 150 ms crossfade, focus moved in and restored, X / scrim / Escape /
 * Android Back dismiss) and its type scale (Jura Bold 18/23 title, Regular
 * 14/18 copy). Content, from the 2.5 claim modal: title, short explainer,
 * the primary action (Open in Ryve when Ryve is installed, Get Ryve ↗ when
 * not; both on web) and the claim QR behind Reveal QR. A refused open or
 * store keeps the modal open with an inline notice; a successful store
 * open, and on Android a successful Open in Ryve, closes it so nothing is
 * left behind on return. Failures render here too; Try again re-plans from
 * a fresh snapshot in place (too many stations: Close only).
 */
export function RyveClaimModal({
    source,
    initial,
    replan,
    openLink,
    openStore,
}: {
    readonly source: ModalSourceRect | null;
    readonly initial: RyveModalState;
    /** Plans this tap again from a fresh snapshot (Try again). */
    readonly replan: () => Promise<RyveModalState>;
    /** Opens the claim link; rejects when the platform refuses it. */
    readonly openLink: (url: string) => Promise<void>;
    /** Opens the platform store / Ryve site; rejects when it cannot. */
    readonly openStore: () => Promise<void>;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { closeModal } = useModal();
    const [state, setState] = React.useState(initial);
    const [notice, setNotice] = React.useState<string | null>(null);
    const [pending, setPending] = React.useState<
        "open" | "store" | "retry" | null
    >(null);
    const textColor = skin.home.text;
    const textStyle = {
        fontFamily: "JuraRegular",
        fontSize: 14,
        lineHeight: 18,
        letterSpacing: 0.28,
        color: textColor,
    } as const;

    const notInstalled =
        state.kind === "get" ||
        (state.kind === "claim" && state.installed === false);
    const title =
        state.kind === "failure"
            ? t(
                  state.reason.kind === "too-many"
                      ? "RYVE_TOO_MANY_TITLE_I18N.string"
                      : "RYVE_FAILURE_TITLE_I18N.string",
              )
            : t(
                  notInstalled
                      ? "RYVE_GET_TITLE_I18N.string"
                      : "RYVE_EXPLAINER_TITLE_I18N.string",
              );
    const body =
        state.kind === "failure"
            ? state.reason.kind === "too-many"
                ? t("RYVE_TOO_MANY_BODY_I18N.string", {
                      count: state.reason.count,
                  })
                : t(FAILURE_BODY[state.reason.kind])
            : t(
                  notInstalled
                      ? "RYVE_GET_BODY_I18N.string"
                      : "RYVE_EXPLAINER_BODY_I18N.string",
              );

    const run = (
        kind: "open" | "store" | "retry",
        work: () => Promise<void>,
    ) => {
        if (pending) return;
        setNotice(null);
        setPending(kind);
        void work().finally(() => setPending(null));
    };

    return (
        <MorphModalPanel
            source={source}
            onDismissed={closeModal}
            accessibilityLabel={title}
            testID="ryve-claim"
            actions={(close) => {
                const openInRyve =
                    state.kind === "claim" && state.installed !== false ? (
                        <Button
                            testID="ryve-claim-open"
                            label={t("OPEN_IN_RYVE_I18N.string")}
                            loading={pending === "open"}
                            onPress={() =>
                                run("open", async () => {
                                    try {
                                        await openLink(state.link);
                                    } catch {
                                        setNotice(
                                            t("RYVE_LINK_FAILURE_I18N.string"),
                                        );
                                        return;
                                    }
                                    // Android: Ryve took over; leave nothing
                                    // open behind it. Web cannot tell (a
                                    // custom scheme fails silently), so the
                                    // QR stays at hand.
                                    if (state.installed) close();
                                })
                            }
                        />
                    ) : null;
                const getRyve =
                    state.kind === "get" ||
                    (state.kind === "claim" && state.installed !== true) ? (
                        <Button
                            testID="ryve-claim-get"
                            variant={openInRyve ? "secondary" : "primary"}
                            label={t("GET_RYVE_EXTERNAL_I18N.string")}
                            loading={pending === "store"}
                            onPress={() =>
                                run("store", async () => {
                                    try {
                                        await openStore();
                                    } catch {
                                        setNotice(
                                            t("RYVE_STORE_FAILURE_I18N.string"),
                                        );
                                        return;
                                    }
                                    close();
                                })
                            }
                        />
                    ) : null;
                const failure =
                    state.kind === "failure" ? (
                        <>
                            {state.reason.kind === "too-many" ? null : (
                                <Button
                                    testID="ryve-claim-retry"
                                    label={t("TRY_AGAIN_I18N.string")}
                                    loading={pending === "retry"}
                                    onPress={() =>
                                        run("retry", async () => {
                                            setState(await replan());
                                        })
                                    }
                                />
                            )}
                            <Button
                                testID="ryve-claim-dismiss"
                                variant={
                                    state.reason.kind === "too-many"
                                        ? "primary"
                                        : "secondary"
                                }
                                label={t("CLOSE_I18N.string")}
                                onPress={close}
                            />
                        </>
                    ) : null;
                return (
                    <View style={{ gap: 10 }}>
                        {openInRyve}
                        {getRyve}
                        {failure}
                    </View>
                );
            }}
        >
            {(close) => (
                <>
                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                        }}
                    >
                        <Text
                            accessibilityRole="header"
                            style={{
                                flex: 1,
                                fontFamily: "JuraBold",
                                fontSize: 18,
                                lineHeight: 23,
                                letterSpacing: 0.54,
                                color: textColor,
                            }}
                        >
                            {title}
                        </Text>
                        <RyveCloseButton
                            testID="ryve-claim-close"
                            color={textColor}
                            onPress={close}
                        />
                    </View>
                    <Text
                        testID={
                            state.kind === "failure"
                                ? "ryve-claim-failure"
                                : "ryve-claim-body"
                        }
                        accessibilityRole={
                            state.kind === "failure" ? "alert" : undefined
                        }
                        style={textStyle}
                    >
                        {body}
                    </Text>
                    {state.kind === "claim" ? (
                        <RyveClaimQR
                            link={state.link}
                            openInRyveOffered={state.installed !== false}
                            textStyle={{
                                ...textStyle,
                                fontFamily: "JuraMedium",
                            }}
                        />
                    ) : null}
                    {notice ? (
                        <Text
                            testID="ryve-claim-notice"
                            accessibilityRole="alert"
                            style={{
                                ...textStyle,
                                fontFamily: "JuraMedium",
                                color: skin.home.errorText,
                            }}
                        >
                            {notice}
                        </Text>
                    ) : null}
                </>
            )}
        </MorphModalPanel>
    );
}

/** 44px X used by the Ryve modal (hover 8% / press 12%, shared focus ring). */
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
            <CloseGlyph testID={`${testID}-glyph`} color={color} />
        </Pressable>
    );
}
