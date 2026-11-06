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
import { Pressable, Text, View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useModal } from "@/src/components/ModalStore";
import {
    RyveClaimQR,
    ryveClaimQRSize,
} from "@/src/components/RyveCallToAction";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { Button } from "@/src/components/ui/Button";
import { CloseGlyph } from "@/src/components/ui/CloseGlyph";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { RYVE_CONDUITS_DEEP_LINK } from "@/src/constants";

/**
 * Why nothing can be handed to Ryve from this tap (`planRyveClaim`, or the
 * hosted claims could not be loaded: `hosted-unavailable`).
 */
export type RyveFailureReason =
    | { readonly kind: "identity-unavailable" }
    | { readonly kind: "hosted-unavailable" }
    | { readonly kind: "invalid-claim" }
    | { readonly kind: "too-many"; readonly count: number };

/**
 * What the Ryve claim modal shows for one tap, from one snapshot:
 * - `claim`: the planned link. `installed` is Android's `canOpenURL` answer
 *   (`true` → Open in Ryve, `false` → Get Ryve ↗); `null` where install
 *   detection is unavailable (web/iOS). The claim QR (behind Reveal QR) is
 *   offered in every case, for claiming from another phone.
 * - `get`: nothing to claim here (web/iOS without a hosted claim).
 * - `loading`: the hosted claims have not arrived yet; the modal follows
 *   the snapshot (`subscribe`) and re-plans until it is something else.
 * - `failure`: a truthful reason nothing was handed over.
 * - `claimed` (Android): Ryve on this device reports every eligible station
 *   claimed; nothing is handed over. Open Ryve (no claim) and a link to
 *   Settings › Rewards, where Claim again lives.
 * - `claim-again`: the warning Settings › Rewards shows before claiming
 *   every station again; Continue plans the claim.
 *
 * A `claim` with `alreadyClaimed` leaves out that many stations Ryve on
 * this device reports claimed, and says so.
 *
 * `ryveModalLayout` turns a claim or get state into the copy and actions
 * shown.
 */
export type RyveModalState =
    | {
          readonly kind: "claim";
          readonly link: string;
          readonly installed: boolean | null;
          readonly alreadyClaimed?: number;
      }
    | { readonly kind: "get" }
    | { readonly kind: "claimed" }
    | { readonly kind: "claim-again" }
    | { readonly kind: "loading" }
    | { readonly kind: "failure"; readonly reason: RyveFailureReason };

/**
 * The browser a web modal runs in: `mobile` (a phone or tablet browser,
 * `isMobileWebDevice`) can open Ryve but cannot tell whether it is
 * installed; `desktop` cannot run Ryve, so its claim path is the QR.
 */
export type RyveWebDevice = "mobile" | "desktop";

/** The copy and actions the claim modal shows for a non-failure state. */
export interface RyveModalLayout {
    /** Explainer (“Earn OAT rewards in Ryve”) or Get Ryve title. */
    readonly title: "explainer" | "get";
    /** Explainer body (“This opens the Ryve app”) or Get body (the stores). */
    readonly body: "explainer" | "get";
    /** Open in Ryve (hands over the claim), Open Ryve (no claim) or none. */
    readonly open: "claim" | "app" | null;
    /** Get Ryve ↗ as the primary or a secondary action, or none. */
    readonly store: "primary" | "secondary" | null;
    /** “Don’t have Ryve?” above a secondary Get Ryve ↗. */
    readonly storePrompt: boolean;
    /**
     * The claim QR section: behind Reveal QR (`hidden`), shown from the
     * start (`shown`, the desktop claim path), or none. A claim with no
     * legible QR shows the too-long message instead.
     */
    readonly qr: "hidden" | "shown" | null;
    /** The QR section follows the actions (phone browser) instead of preceding them. */
    readonly qrAfterActions: boolean;
}

/**
 * The copy and actions for one modal state.
 *
 * Native (`webDevice` null): Android with Ryve → Open in Ryve; without →
 * Get Ryve title and body, Get Ryve ↗; iOS (undetectable) → Open in Ryve
 * and Get Ryve ↗; no claim → Get Ryve. The claim QR is shown whenever there
 * is a claim.
 *
 * Web never states that Ryve is missing (it cannot know), so the title is
 * always the explainer:
 * - `mobile`: Open in Ryve (claim) or Open Ryve (no claim) first, then
 *   “Don’t have Ryve?” Get Ryve ↗; the QR too when there is a claim, after
 *   those actions (it is for scanning from another phone).
 * - `desktop`: Ryve runs on a phone, so the body names the stores and the
 *   claim QR, shown from the start, is the way to claim, with “Don’t have
 *   Ryve?” Get Ryve ↗ below; no claim → Get Ryve ↗ only. A claim with no
 *   legible QR (`qrFits` false, a large bundle) falls back to Open in Ryve,
 *   as the too-long message says.
 */
export function ryveModalLayout(
    state: Extract<RyveModalState, { readonly kind: "claim" | "get" }>,
    webDevice: RyveWebDevice | null,
    qrFits: boolean,
): RyveModalLayout {
    const claim = state.kind === "claim";
    const offer = (
        layout: Omit<
            RyveModalLayout,
            "storePrompt" | "qr" | "qrAfterActions"
        > & {
            readonly storePrompt?: boolean;
        },
    ): RyveModalLayout => ({
        storePrompt: false,
        qr: claim ? "hidden" : null,
        qrAfterActions: false,
        ...layout,
    });
    if (webDevice === null) {
        if (state.kind === "get" || state.installed === false)
            return offer({
                title: "get",
                body: "get",
                open: null,
                store: "primary",
            });
        return offer({
            title: "explainer",
            body: "explainer",
            open: "claim",
            store: state.installed ? null : "secondary",
        });
    }
    if (webDevice === "mobile")
        return {
            title: "explainer",
            body: "explainer",
            open: claim ? "claim" : "app",
            store: "secondary",
            storePrompt: true,
            qr: claim ? "hidden" : null,
            qrAfterActions: claim,
        };
    if (claim && !qrFits)
        return offer({
            title: "explainer",
            body: "explainer",
            open: "claim",
            store: "secondary",
            storePrompt: true,
        });
    if (claim)
        return {
            title: "explainer",
            body: "get",
            open: null,
            store: "secondary",
            storePrompt: true,
            qr: "shown",
            qrAfterActions: false,
        };
    return offer({
        title: "explainer",
        body: "get",
        open: null,
        store: "primary",
    });
}

const FAILURE_BODY = {
    "identity-unavailable": "RYVE_IDENTITY_UNAVAILABLE_I18N.string",
    "hosted-unavailable": "HOSTED_ONBOARDING_OFFLINE_DETAIL_I18N.string",
    "invalid-claim": "RYVE_INVALID_CLAIM_I18N.string",
} as const;

/**
 * The Ryve claim modal: every OAT / Settings › Rewards tap opens it, Android and web.
 * Same shell as the Home Personal Pairing modal (`MorphModalPanel`: centred
 * glass grown from the tapped control, 350 ms morph / 250 ms back, Reduce
 * Motion 150 ms crossfade, focus moved in and restored, X / scrim / Escape /
 * Android Back dismiss) and its type scale (Jura Bold 18/23 title, Regular
 * 14/18 copy). Content, from the 2.5 claim modal: title, short explainer,
 * the claim QR behind Reveal QR and the actions `ryveModalLayout` picks for
 * this device (pinned below the content; on a phone browser they come
 * before the QR, inside the content). While the hosted claims load it shows
 * a loading line and re-plans on every snapshot change (`subscribe`). A
 * refused open or store keeps the modal open with an inline notice; a
 * successful store open, and on Android a successful Open in Ryve, closes
 * it so nothing is left behind on return. Failures render here too; Try
 * again (`retry`) re-plans in place (too many stations: Close only).
 *
 * With `subscribeClaimStatus`, the modal re-plans whenever Ryve's claim
 * status changes (for example the user claimed in Ryve and came back) and
 * shows the new plan: the claimed state, the stations left, or a failure
 * such as too many stations. The Claim again warning is never replaced.
 */
export function RyveClaimModal({
    source,
    initial,
    replan,
    retry = replan,
    subscribe,
    subscribeClaimStatus,
    claimStatusChangedSinceInitial,
    openLink,
    openStore,
    openSettings,
    webDevice = null,
}: {
    readonly source: ModalSourceRect | null;
    readonly initial: RyveModalState;
    /** Plans this tap again from the latest snapshot. */
    readonly replan: () => Promise<RyveModalState>;
    /** Try again after a failure (default `replan`). */
    readonly retry?: () => Promise<RyveModalState>;
    /** Calls `listener` whenever the snapshot changes; returns unsubscribe. */
    readonly subscribe?: (listener: () => void) => () => void;
    /** Calls `listener` whenever Ryve's claim status changes. */
    readonly subscribeClaimStatus?: (listener: () => void) => () => void;
    /** Whether the claim status changed after `initial` was planned. */
    readonly claimStatusChangedSinceInitial?: () => boolean;
    /** Switches to Settings › Rewards (claimed state); omitted there. */
    readonly openSettings?: () => void;
    /** Opens a Ryve link; rejects when the platform refuses it. */
    readonly openLink: (url: string) => Promise<void>;
    /** Opens the platform store / Ryve site; rejects when it cannot. */
    readonly openStore: () => Promise<void>;
    /** The browser this web modal runs in; null on native. */
    readonly webDevice?: RyveWebDevice | null;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { closeModal } = useModal();
    const win = useWindowDimensions();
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

    // Every asynchronous plan (hosted claims changes, claim status changes,
    // Try again, Continue) takes a ticket when it starts; only the newest
    // one is applied, so a slow plan never overwrites a newer state. A
    // plan that is dropped never loses information: whatever made it stale
    // (a hosted snapshot or claim status change) re-plans from the current
    // snapshots itself.
    const planTicket = React.useRef(0);
    const mounted = React.useRef(true);
    React.useEffect(() => {
        // Set here too: Strict Mode replays cleanup and setup.
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const applyPlan = React.useCallback(
        async (
            work: () => Promise<RyveModalState>,
            accept: (
                current: RyveModalState,
                next: RyveModalState,
            ) => RyveModalState = (_current, next) => next,
        ): Promise<void> => {
            const ticket = ++planTicket.current;
            const next = await work();
            if (!mounted.current || ticket !== planTicket.current) return;
            setState((current) => {
                const chosen = accept(current, next);
                return sameRyveModalState(current, chosen) ? current : chosen;
            });
        },
        [],
    );

    // The Claim again warning stays until Continue confirms it. Confirming
    // is synchronous, before Continue's plan starts, so any later re-plan
    // (a hosted poll, a report) moves on to the claim instead of keeping
    // the warning, whichever plan's ticket wins.
    const warningConfirmed = React.useRef(false);
    const keepUnconfirmedWarning = React.useCallback(
        (current: RyveModalState, next: RyveModalState): RyveModalState =>
            current.kind === "claim-again" && !warningConfirmed.current
                ? current
                : next,
        [],
    );

    // Hosted claims: every snapshot change re-plans whatever shows (a
    // completed Try again refresh included), except the Claim again
    // warning. While loading, the plan is also made at once, in case the
    // snapshot changed before this subscription.
    const loading = state.kind === "loading";
    React.useEffect(() => {
        if (!subscribe) return;
        return subscribe(() => {
            void applyPlan(replan, keepUnconfirmedWarning);
        });
    }, [applyPlan, keepUnconfirmedWarning, replan, subscribe]);
    React.useEffect(() => {
        if (!loading) return;
        void applyPlan(replan, keepUnconfirmedWarning);
    }, [applyPlan, keepUnconfirmedWarning, loading, replan]);

    // Claim status: every new report re-plans this tap and the plan
    // replaces whatever shows (a claim, the claimed state, loading or a
    // failure such as too many stations), except the Claim again warning.
    // A change between the initial plan and this subscription re-plans too.
    React.useEffect(() => {
        if (!subscribeClaimStatus) return;
        const update = () => {
            void applyPlan(replan, keepUnconfirmedWarning);
        };
        const unsubscribe = subscribeClaimStatus(update);
        if (claimStatusChangedSinceInitial?.()) update();
        return unsubscribe;
    }, [
        applyPlan,
        claimStatusChangedSinceInitial,
        keepUnconfirmedWarning,
        replan,
        subscribeClaimStatus,
    ]);

    const qrFits =
        state.kind === "claim" &&
        ryveClaimQRSize(state.link, win.width) !== null;
    const layout =
        state.kind === "claim" || state.kind === "get"
            ? ryveModalLayout(state, webDevice, qrFits)
            : null;
    const title =
        state.kind === "failure"
            ? t(
                  state.reason.kind === "too-many"
                      ? "RYVE_TOO_MANY_TITLE_I18N.string"
                      : "RYVE_FAILURE_TITLE_I18N.string",
              )
            : state.kind === "claimed"
              ? t("RYVE_CLAIMED_TITLE_I18N.string")
              : state.kind === "claim-again"
                ? t("RYVE_CLAIM_AGAIN_TITLE_I18N.string")
                : t(
                      layout?.title === "get"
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
            : loading
              ? t("LOADING_CONDUIT_DATA_I18N.string")
              : state.kind === "claimed"
                ? t("RYVE_CLAIMED_BODY_I18N.string")
                : state.kind === "claim-again"
                  ? t("RYVE_CLAIM_AGAIN_BODY_I18N.string")
                  : t(
                        layout?.body === "get"
                            ? "RYVE_GET_BODY_I18N.string"
                            : "RYVE_EXPLAINER_BODY_I18N.string",
                    );
    const alreadyClaimed =
        state.kind === "claim" ? (state.alreadyClaimed ?? 0) : 0;

    const run = (
        kind: "open" | "store" | "retry",
        work: () => Promise<void>,
    ) => {
        if (pending) return;
        setNotice(null);
        setPending(kind);
        void work().finally(() => setPending(null));
    };

    const renderActions = (close: () => void) => {
        const open = (url: string, installed: boolean | null) =>
            run("open", async () => {
                try {
                    await openLink(url);
                } catch {
                    setNotice(t("RYVE_LINK_FAILURE_I18N.string"));
                    return;
                }
                // Android: Ryve took over; leave nothing open behind it.
                // Web cannot tell (a custom scheme fails silently), so the
                // modal stays at hand.
                if (installed) close();
            });
        const openInRyve =
            state.kind === "claim" && layout?.open === "claim" ? (
                <Button
                    testID="ryve-claim-open"
                    label={t("OPEN_IN_RYVE_I18N.string")}
                    loading={pending === "open"}
                    onPress={() => open(state.link, state.installed)}
                />
            ) : layout?.open === "app" ? (
                <Button
                    testID="ryve-claim-open-app"
                    label={t("OPEN_RYVE_I18N.string")}
                    loading={pending === "open"}
                    onPress={() => open(RYVE_CONDUITS_DEEP_LINK, null)}
                />
            ) : null;
        const getRyve = layout?.store ? (
            <>
                {layout.storePrompt ? (
                    <Text
                        testID="ryve-claim-get-prompt"
                        style={{
                            ...textStyle,
                            textAlign: "center",
                            marginTop: openInRyve ? 6 : 0,
                        }}
                    >
                        {t("DONT_HAVE_RYVE_I18N.string")}
                    </Text>
                ) : null}
                <Button
                    testID="ryve-claim-get"
                    variant={layout.store}
                    label={t("GET_RYVE_EXTERNAL_I18N.string")}
                    loading={pending === "store"}
                    onPress={() =>
                        run("store", async () => {
                            try {
                                await openStore();
                            } catch {
                                setNotice(t("RYVE_STORE_FAILURE_I18N.string"));
                                return;
                            }
                            close();
                        })
                    }
                />
            </>
        ) : null;
        const claimed =
            state.kind === "claimed" ? (
                <>
                    <Button
                        testID="ryve-claim-open-app"
                        variant="secondary"
                        label={t("OPEN_RYVE_I18N.string")}
                        loading={pending === "open"}
                        onPress={() => open(RYVE_CONDUITS_DEEP_LINK, true)}
                    />
                    {openSettings ? (
                        <Button
                            testID="ryve-claim-settings"
                            variant="text"
                            label={t("RYVE_CLAIMED_SETTINGS_LINK_I18N.string")}
                            onPress={() => {
                                close();
                                openSettings();
                            }}
                        />
                    ) : null}
                </>
            ) : null;
        const claimAgain =
            state.kind === "claim-again" ? (
                <>
                    <Button
                        testID="ryve-claim-again-continue"
                        label={t("CONTINUE_I18N.string")}
                        loading={pending === "retry"}
                        onPress={() => {
                            warningConfirmed.current = true;
                            run("retry", () => applyPlan(replan));
                        }}
                    />
                    <Button
                        testID="ryve-claim-again-cancel"
                        variant="secondary"
                        label={t("CANCEL_I18N.string")}
                        onPress={close}
                    />
                </>
            ) : null;
        const failure =
            state.kind === "failure" ? (
                <>
                    {state.reason.kind === "too-many" ? null : (
                        <Button
                            testID="ryve-claim-retry"
                            label={t("TRY_AGAIN_I18N.string")}
                            loading={pending === "retry"}
                            onPress={() => run("retry", () => applyPlan(retry))}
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
        if (!openInRyve && !getRyve && !claimed && !claimAgain && !failure)
            return null;
        return (
            <View testID="ryve-claim-action-list" style={{ gap: 10 }}>
                {openInRyve}
                {getRyve}
                {claimed}
                {claimAgain}
                {failure}
            </View>
        );
    };
    const actionsInContent = layout?.qrAfterActions === true;
    const noticeText = notice ? (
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
    ) : null;

    return (
        <MorphModalPanel
            source={source}
            onDismissed={closeModal}
            accessibilityLabel={title}
            testID="ryve-claim"
            actions={loading || actionsInContent ? undefined : renderActions}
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
                                : loading
                                  ? "ryve-claim-loading"
                                  : state.kind === "claimed"
                                    ? "ryve-claim-claimed"
                                    : state.kind === "claim-again"
                                      ? "ryve-claim-again-warning"
                                      : "ryve-claim-body"
                        }
                        accessibilityRole={
                            state.kind === "failure" ? "alert" : undefined
                        }
                        accessibilityLiveRegion={loading ? "polite" : undefined}
                        style={textStyle}
                    >
                        {body}
                    </Text>
                    {alreadyClaimed > 0 ? (
                        <Text
                            testID="ryve-claim-already-claimed"
                            style={{ ...textStyle, fontFamily: "JuraMedium" }}
                        >
                            {t("RYVE_ALREADY_CLAIMED_NOTE_I18N.string", {
                                count: alreadyClaimed,
                            })}
                        </Text>
                    ) : null}
                    {actionsInContent ? (
                        <>
                            {renderActions(close)}
                            {noticeText}
                        </>
                    ) : null}
                    {state.kind === "claim" && layout?.qr ? (
                        <RyveClaimQR
                            // A different claim starts hidden again.
                            key={state.link}
                            link={state.link}
                            openInRyveOffered={layout.open === "claim"}
                            initiallyRevealed={layout.qr === "shown"}
                            textStyle={{
                                ...textStyle,
                                fontFamily: "JuraMedium",
                            }}
                        />
                    ) : null}
                    {actionsInContent ? null : noticeText}
                </>
            )}
        </MorphModalPanel>
    );
}

/** Whether two plans show the same thing (a re-plan keeps the current one). */
function sameRyveModalState(a: RyveModalState, b: RyveModalState): boolean {
    if (a.kind === "claim" && b.kind === "claim")
        return (
            a.link === b.link &&
            a.installed === b.installed &&
            (a.alreadyClaimed ?? 0) === (b.alreadyClaimed ?? 0)
        );
    if (a.kind === "failure" && b.kind === "failure")
        return (
            a.reason.kind === b.reason.kind &&
            (a.reason.kind !== "too-many" ||
                b.reason.kind !== "too-many" ||
                a.reason.count === b.reason.count)
        );
    return a.kind === b.kind;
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
