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
import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import React from "react";
import { useTranslation } from "react-i18next";
import {
    BackHandler,
    Keyboard,
    Platform,
    Pressable,
    Text,
    TextInput,
    View,
} from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    limitStationNameDraft,
    persistConduitAlias,
    resolveStationNameEdit,
} from "@/src/common/conduitAlias";
import { MAX_NICKNAME_LENGTH } from "@/src/common/precis";
import { StationNameField } from "@/src/components/settings/StationNameField";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useConduitName } from "@/src/hooks";
import { useHostedAliasOwner } from "@/src/hosted/experience/hooks";
import { playSound } from "@/src/sound";

/** A blur this long without refocus (e.g. the clear ×) ends the edit. */
export const BLUR_COMMIT_DELAY_MS = 120;

/**
 * A blur or keyboard hide this soon after a rejected Done is the platform
 * reacting to that Done, not the user leaving: the field stays open with the
 * reason. Later ones follow the leave semantics (keep the stored name).
 */
export const REJECTED_SUBMIT_GRACE_MS = 500;

export type SharingFromRowVariant = "modal" | "page";

/**
 * Pairing “Sharing from” row (, user request 2026-10-30), shared by the
 * Home Personal Pairing modal (`pairing-modal-*`, Figma `1164:11`: 14px row)
 * and the Personal Pairing page (`pairing-page-*`, Figma `1440:8663`: 56px
 * settings row). Left “Sharing from”, right the station name and a pencil.
 * Without a valid name the row keeps its shape and height but the value is
 * the call to action: a filled pill chip in the
 * primary button colours (`home.actionPrimary` fill, `home.onActionPrimary`
 * exclamation-in-circle and “Name your station”), with no pencil — the chip
 * is the affordance; the whole row stays the tap target. Long translations
 * wrap inside the chip rather than truncate. Tapping the row edits the name in place: the
 * row becomes the glass `StationNameField` (no label, purple caret, clear ×)
 * with the “Anyone you share personal pairing with will see this text”
 * helper. Done/Enter, blur, the Android keyboard closing or unmounting
 * saves through the shared alias writer (`resolveStationNameEdit` +
 * `persistConduitAlias`: max 32, PRECIS, signed in the hosted account owns
 * the name and it can't be emptied); Escape (web) or Android Back cancels.
 * A rejected name keeps the field open on Enter with the reason; a blur
 * then leaves the stored name unchanged. The name is what peers see in the
 * pairing link.
 */
export function SharingFromRow({
    variant,
    testIDPrefix,
    name,
    hasValidName,
}: {
    readonly variant: SharingFromRowVariant;
    readonly testIDPrefix: "pairing-modal" | "pairing-page";
    /** `usePairingShare().name`: normalized stored name. */
    readonly name: string;
    readonly hasValidName: boolean;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const queryClient = useQueryClient();
    const { data: storedName } = useConduitName();
    const { authenticated, updateAccountAlias } = useHostedAliasOwner();
    const stored = storedName ?? "";
    const [draft, setDraft] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const editing = draft !== null;
    const input = React.useRef<TextInput>(null);
    const row = React.useRef<View>(null);
    const restoreRowFocus = React.useRef(false);
    const blurTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const clearPressing = React.useRef(false);
    const rejectedAt = React.useRef(Number.NEGATIVE_INFINITY);

    const latest = React.useRef({
        draft,
        stored,
        authenticated,
        updateAccountAlias,
    });
    latest.current = { draft, stored, authenticated, updateAccountAlias };

    const cancelBlurCommit = () => {
        if (blurTimer.current) clearTimeout(blurTimer.current);
        blurTimer.current = null;
    };
    const finish = React.useCallback((restoreFocus: boolean) => {
        cancelBlurCommit();
        restoreRowFocus.current = restoreFocus;
        latest.current = { ...latest.current, draft: null };
        setDraft(null);
        setError(null);
    }, []);
    const rejection = React.useCallback(
        (reason: "required" | "invalid") =>
            reason === "required"
                ? t("STATION_NAME_REQUIRED_SIGNED_IN_I18N.string")
                : `${t("STATION_NAME_KEPT_I18N.string")} ${t(
                      "CONDUIT_ALIAS_VALIDATION_ERROR_I18N.string",
                      { maxLength: MAX_NICKNAME_LENGTH },
                  )}`,
        [t],
    );
    /** `submit`: Done/Enter (a rejected name keeps the field open). */
    const commit = React.useCallback(
        (how: "submit" | "leave") => {
            const current = latest.current;
            if (current.draft === null) return;
            const edit = resolveStationNameEdit({
                draft: current.draft,
                stored: current.stored,
                authenticated: current.authenticated,
            });
            if (edit.kind === "rejected" && how === "submit") {
                rejectedAt.current = Date.now();
                setError(rejection(edit.reason));
                return;
            }
            if (
                how === "leave" &&
                Date.now() - rejectedAt.current < REJECTED_SUBMIT_GRACE_MS
            )
                return;
            finish(how === "submit");
            // Done keeps focus (`keepFocusOnSubmit`): close the keyboard
            // only once the submit is accepted.
            if (how === "submit") Keyboard.dismiss();
            if (edit.kind !== "save") return;
            void persistConduitAlias(edit.name, {
                queryClient,
                updateAccountAlias: current.updateAccountAlias,
            })
                .then(() => {
                    playSound("successConfirm", { haptic: false });
                    void Haptics.notificationAsync(
                        Haptics.NotificationFeedbackType.Success,
                    );
                })
                .catch((cause: unknown) => {
                    // The row rolls back to the stored name.
                    console.error("Failed to persist station name:", cause);
                });
        },
        [finish, queryClient, rejection],
    );
    const commitRef = React.useRef(commit);
    commitRef.current = commit;

    // Leaving (modal closed, page left) while editing saves, like the
    // Station name page.
    React.useEffect(
        () => () => {
            if (blurTimer.current) clearTimeout(blurTimer.current);
            commitRef.current("leave");
        },
        [],
    );

    React.useEffect(() => {
        if (!editing) {
            if (restoreRowFocus.current && Platform.OS === "web")
                row.current?.focus();
            restoreRowFocus.current = false;
            return;
        }
        // autoFocus alone can miss while the row swaps to the field.
        const timer = setTimeout(() => input.current?.focus(), 100);
        return () => clearTimeout(timer);
    }, [editing]);

    // Escape (web) and Android Back cancel the edit instead of closing the
    // modal or leaving the page: window capture runs before the modal's
    // document-level Escape, and the newest Back handler runs first.
    React.useEffect(() => {
        if (!editing) return;
        if (Platform.OS === "web" && typeof window !== "undefined") {
            const onKeyDown = (event: KeyboardEvent) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                finish(true);
            };
            window.addEventListener("keydown", onKeyDown, true);
            return () => window.removeEventListener("keydown", onKeyDown, true);
        }
        if (Platform.OS !== "android") return;
        const back = BackHandler.addEventListener("hardwareBackPress", () => {
            finish(false);
            return true;
        });
        // Closing the keyboard (IME back/hide) keeps what was typed.
        const hide = Keyboard.addListener("keyboardDidHide", () =>
            commitRef.current("leave"),
        );
        return () => {
            back.remove();
            hide.remove();
        };
    }, [editing, finish]);

    const startEditing = () => {
        if (Platform.OS !== "web")
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setError(null);
        setDraft(limitStationNameDraft(stored));
    };

    if (editing) {
        const captionStyle = {
            fontFamily: "JuraMedium",
            fontSize: variant === "page" ? 14 : 12,
            lineHeight: variant === "page" ? 20 : 16,
            color: skin.home.text,
        } as const;
        return (
            <View
                testID={`${testIDPrefix}-name-editor`}
                style={{
                    gap: 8,
                    paddingVertical: variant === "page" ? 8 : 0,
                }}
            >
                <StationNameField
                    inputRef={input}
                    testIDs={{
                        field: `${testIDPrefix}-name-field`,
                        input: `${testIDPrefix}-name-input`,
                        clear: `${testIDPrefix}-name-clear`,
                    }}
                    accessibilityLabel={t("SETTINGS_STATION_NAME_I18N.string")}
                    autoFocus
                    value={draft}
                    onChangeText={(text) => {
                        setDraft(limitStationNameDraft(text));
                        rejectedAt.current = Number.NEGATIVE_INFINITY;
                        if (error) setError(null);
                    }}
                    placeholder={t("INPUT_YOUR_CONDUIT_NAME_I18N.string")}
                    clearLabel={t("STATION_NAME_CLEAR_I18N.string")}
                    onClear={() => setDraft("")}
                    onClearPressIn={() => {
                        clearPressing.current = true;
                        cancelBlurCommit();
                    }}
                    onFocus={() => {
                        clearPressing.current = false;
                        cancelBlurCommit();
                    }}
                    onBlur={() => {
                        if (clearPressing.current) return;
                        cancelBlurCommit();
                        blurTimer.current = setTimeout(
                            () => commitRef.current("leave"),
                            BLUR_COMMIT_DELAY_MS,
                        );
                    }}
                    onSubmitEditing={() => commit("submit")}
                    keepFocusOnSubmit
                />
                {error ? (
                    <Text
                        testID={`${testIDPrefix}-name-error`}
                        accessibilityRole="alert"
                        accessibilityLiveRegion="polite"
                        style={[captionStyle, { color: skin.home.errorText }]}
                    >
                        {error}
                    </Text>
                ) : (
                    <Text
                        testID={`${testIDPrefix}-name-helper`}
                        style={captionStyle}
                    >
                        {t("ALIAS_VISIBILITY_HINT_I18N.string")}
                    </Text>
                )}
            </View>
        );
    }

    return (
        <SharingFromDisplay
            rowRef={row}
            variant={variant}
            testIDPrefix={testIDPrefix}
            name={name}
            hasValidName={hasValidName}
            onPress={startEditing}
        />
    );
}

function SharingFromDisplay({
    rowRef,
    variant,
    testIDPrefix,
    name,
    hasValidName,
    onPress,
}: {
    readonly rowRef: React.RefObject<View | null>;
    readonly variant: SharingFromRowVariant;
    readonly testIDPrefix: string;
    readonly name: string;
    readonly hasValidName: boolean;
    readonly onPress: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const page = variant === "page";
    // Figma: modal 14/18 (+0.28 tracking), page label 16/24 and value 14.
    const labelStyle = page
        ? { fontFamily: "JuraMedium", fontSize: 16, lineHeight: 24 }
        : {
              fontFamily: "JuraMedium",
              fontSize: 14,
              lineHeight: 18,
              letterSpacing: 0.28,
          };
    const valueStyle = page
        ? { fontSize: 14, lineHeight: 20 }
        : { fontSize: 14, lineHeight: 18, letterSpacing: 0.28 };
    const label = t("PAIRING_SHARING_FROM_I18N.string");
    const callToAction = t("PAIRING_NAME_YOUR_STATION_I18N.string");
    return (
        <Pressable
            {...interaction}
            ref={rowRef}
            testID={`${testIDPrefix}-sharing-from`}
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${hasValidName ? name : callToAction}`}
            accessibilityHint={t("PAIRING_SHARING_FROM_HINT_I18N.string")}
            onPress={onPress}
            style={({ pressed }) => [
                {
                    minHeight: page ? 56 : 44,
                    marginHorizontal: page ? -4 : -8,
                    paddingHorizontal: page ? 4 : 8,
                    borderRadius: page ? 16 : 12,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    // Unnamed: where label and chip don't fit on one line
                    // (en below ~350px wide), the whole chip moves under the
                    // label, right-aligned, instead of squeezing both.
                    ...(hasValidName
                        ? null
                        : {
                              flexWrap: "wrap" as const,
                              rowGap: 6,
                              paddingVertical: 6,
                          }),
                    backgroundColor: pressed
                        ? skin.bottomNav.pressed
                        : hovered
                          ? skin.bottomNav.hover
                          : "transparent",
                },
                focusStyle,
            ]}
        >
            <Text
                // Shrinks (wraps) only when a translation leaves no room.
                style={[labelStyle, { flexShrink: 1, color: skin.home.text }]}
            >
                {label}
            </Text>
            {hasValidName ? <View style={{ flex: 1 }} /> : null}
            {hasValidName ? (
                <Text
                    testID={`${testIDPrefix}-name`}
                    numberOfLines={1}
                    style={[
                        valueStyle,
                        {
                            flexShrink: 1,
                            fontFamily: page ? "JuraMedium" : "JuraBold",
                            color: skin.home.text,
                        },
                    ]}
                >
                    {name}
                </Text>
            ) : (
                <NameNeededChip
                    testID={`${testIDPrefix}-name-needed`}
                    label={callToAction}
                />
            )}
            {hasValidName ? (
                <PencilGlyph
                    testID={`${testIDPrefix}-name-pencil`}
                    color={skin.home.secondaryText}
                />
            ) : null}
        </Pressable>
    );
}

/**
 * The unnamed row's call to action: a compact pill (28px+, fits the 44px
 * modal and 56px page rows) in the primary button colours, pushed to the
 * row's end. Text wraps instead of truncating when a translation is longer
 * than the row.
 */
function NameNeededChip({
    testID,
    label,
}: {
    readonly testID: string;
    readonly label: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID={testID}
            style={{
                marginLeft: "auto",
                flexShrink: 1,
                minHeight: 28,
                paddingVertical: 4,
                paddingLeft: 6,
                paddingRight: 10,
                borderRadius: 999,
                backgroundColor: skin.home.actionPrimary,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
            }}
        >
            <AttentionGlyph color={skin.home.onActionPrimary} />
            <Text
                style={{
                    flexShrink: 1,
                    fontFamily: "JuraBold",
                    fontSize: 14,
                    lineHeight: 18,
                    color: skin.home.onActionPrimary,
                }}
            >
                {label}
            </Text>
        </View>
    );
}

/** Lucide `circle-alert` (24 viewBox) at 16px, decorative. */
function AttentionGlyph({ color }: { readonly color: string }) {
    return (
        <Svg width={16} height={16} viewBox="0 0 24 24" aria-hidden>
            <Circle
                cx={12}
                cy={12}
                r={10}
                stroke={color}
                strokeWidth={2.2}
                fill="none"
            />
            <Path
                d="M12 8v4M12 16h.01"
                stroke={color}
                strokeWidth={2.4}
                strokeLinecap="round"
                fill="none"
            />
        </Svg>
    );
}

/** Lucide `pencil` (24 viewBox) at 16px: the row edits in place. */
function PencilGlyph({
    testID,
    color,
}: {
    readonly testID: string;
    readonly color: string;
}) {
    return (
        <Svg
            testID={testID}
            width={16}
            height={16}
            viewBox="0 0 24 24"
            aria-hidden
        >
            <Path
                d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"
                stroke={color}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
            />
            <Path
                d="m15 5 4 4"
                stroke={color}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
            />
        </Svg>
    );
}
