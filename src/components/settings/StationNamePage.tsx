import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import {
    Platform,
    Pressable,
    TextInput,
    type TextStyle,
    View,
    type ViewStyle,
} from "react-native";
import Svg, { Path } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    limitStationNameDraft,
    persistConduitAlias,
    resolveStationNameEdit,
} from "@/src/common/conduitAlias";
import { MAX_NICKNAME_LENGTH } from "@/src/common/precis";
import { SettingsCaption } from "@/src/components/settings/SettingsRows";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";
import { useTextInputAccent } from "@/src/components/ui/textInputAccent";
import { useConduitName } from "@/src/hooks";
import {
    useHostedExperienceActions,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import { playSound } from "@/src/sound";

/** The field card draws the focus ring; RN types lack CSS `outline-style`. */
const WEB_INPUT_WITHOUT_OUTLINE =
    Platform.OS === "web"
        ? ({ outlineStyle: "none" } as unknown as TextStyle)
        : null;

/** Minimum text-field target (F6: the 32px line was the only target). */
export const STATION_NAME_INPUT_TARGET = 44;

/** RN types allow only `auto`/`pointer` cursors; the card reads as a text field. */
const WEB_TEXT_CURSOR =
    Platform.OS === "web" ? ({ cursor: "text" } as unknown as ViewStyle) : null;

/**
 * Commits the Station name draft exactly when the page is left, never per
 * keystroke: unmount covers the back row, swipe, Android Back, browser Back
 * and leaving through a navigation tab (tab roots replace this page); web
 * Escape goes back; `pagehide` covers closing or reloading the browser page.
 * Backgrounding (AppState / visibility) is deliberately not a leave. The
 * same normalized name is never written twice.
 */
export function useStationNameLeaveCommit(commit: () => void): void {
    const commitRef = React.useRef(commit);
    commitRef.current = commit;
    React.useEffect(() => () => commitRef.current(), []);
    React.useEffect(() => {
        if (Platform.OS !== "web" || typeof window === "undefined") return;
        // Capture phase: the focused text field must not swallow Escape.
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            commitRef.current();
            if (router.canGoBack()) router.back();
            else router.replace(SETTINGS_HREF);
        };
        const onPageHide = () => commitRef.current();
        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("pagehide", onPageHide);
        return () => {
            window.removeEventListener("keydown", onKeyDown, true);
            window.removeEventListener("pagehide", onPageHide);
        };
    }, []);
}

/**
 * Settings › Station name (, S11; look-reference `1463:6854`): “‹
 * Settings”, title, one glass field (no visible label since , user
 * decision; the input is labelled “Station name” for assistive tech) focused
 * on open with a clear × and the hint “Input your Conduit name”, helper
 * “Saved when you leave this page.”. Max 32; empty falls back to
 * “Conduit Station”. Persists through the shared alias writer (hosted
 * account when signed in, else SecureStore), so every name consumer and the
 * hosted alias cache stay on one owner.
 */
export function StationNamePage() {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const queryClient = useQueryClient();
    const { data: storedName, isPending } = useConduitName();
    const ready = !isPending;
    const { authPhase } = useHostedExperienceState();
    const { updateAccountAlias } = useHostedExperienceActions();
    const authenticated = authPhase === "authenticated";
    const stored = storedName ?? "";
    const fallback = t("CONDUIT_STATION_I18N.string");
    // null until the user edits: an unedited page never writes.
    const [draft, setDraft] = React.useState<string | null>(null);
    const value = draft ?? stored;
    const input = React.useRef<TextInput>(null);
    const [focused, setFocused] = React.useState(false);
    const card = useGlassCardSurface(24);
    const inputAccent = useTextInputAccent();

    const latest = React.useRef({
        draft,
        stored,
        authenticated,
        updateAccountAlias,
    });
    latest.current = { draft, stored, authenticated, updateAccountAlias };
    const lastWritten = React.useRef<string | null>(null);
    const commit = React.useCallback(() => {
        const current = latest.current;
        if (current.draft === null) return;
        const edit = resolveStationNameEdit({
            draft: current.draft,
            stored: current.stored,
            authenticated: current.authenticated,
        });
        if (edit.kind !== "save" || edit.name === lastWritten.current) return;
        lastWritten.current = edit.name;
        void persistConduitAlias(edit.name, {
            queryClient,
            updateAccountAlias: current.authenticated
                ? current.updateAccountAlias
                : null,
        })
            // Same confirmation as the inline alias editor (EditableConduitAlias).
            .then(() => playSound("successConfirm", { haptic: false }))
            .catch((error: unknown) => {
                // The name row rolls back to the stored name; nothing to show here.
                lastWritten.current = null;
                console.error("Failed to persist station name:", error);
            });
    }, [queryClient]);
    useStationNameLeaveCommit(commit);

    React.useEffect(() => {
        // autoFocus alone can miss while the push transition settles.
        const timer = setTimeout(() => input.current?.focus(), 150);
        return () => clearTimeout(timer);
    }, []);

    const edit = resolveStationNameEdit({
        draft: value,
        stored,
        authenticated,
    });
    const message =
        edit.kind === "rejected"
            ? edit.reason === "required"
                ? t("STATION_NAME_REQUIRED_SIGNED_IN_I18N.string")
                : `${t("STATION_NAME_KEPT_I18N.string")} ${t(
                      "CONDUIT_ALIAS_VALIDATION_ERROR_I18N.string",
                      { maxLength: MAX_NICKNAME_LENGTH },
                  )}`
            : null;

    return (
        <>
            <ScreenHeader
                variant="subpage"
                title={t("SETTINGS_STATION_NAME_I18N.string")}
                titleTestID="station-name-title"
                back={{
                    label: t("SETTINGS_I18N.string"),
                    accessibilityLabel: t(
                        "SETTINGS_BACK_ACCESSIBILITY_I18N.string",
                    ),
                    fallbackHref: SETTINGS_HREF,
                    testID: "station-name-back",
                }}
            />
            <View style={{ gap: 12, paddingTop: 8 }}>
                <View
                    testID="station-name-field"
                    // The whole card focuses the field (F6); the clear ×
                    // claims its own press first. Presses
                    // on the input itself are left to it, so caret placement
                    // and drag selection keep working (jest pins the target
                    // check; typing tests drive the input directly).
                    onStartShouldSetResponder={(event) =>
                        event.nativeEvent.target !== (input.current as unknown)
                    }
                    onResponderRelease={() => input.current?.focus()}
                    {...glassCardMarker(skin.id)}
                    style={[
                        WEB_TEXT_CURSOR,
                        {
                            // The input sits on the glass card itself.
                            ...card.surfaceStyle,
                            // The field's focus ring: 2px accent instead of the rim.
                            borderColor: focused
                                ? skin.accent
                                : skin.home.cardBorder,
                            borderWidth: focused ? 2 : 0.5,
                            borderRadius: 24,
                            paddingHorizontal: focused ? 10.5 : 12,
                            paddingVertical: focused ? 2.5 : 4,
                            overflow: "hidden",
                        },
                    ]}
                >
                    {card.backdrop}
                    <View
                        style={{
                            minHeight: 56,
                            paddingVertical: 4,
                            paddingLeft: 4,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 8,
                        }}
                    >
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <TextInput
                                ref={input}
                                testID="station-name-input"
                                // No visible label: the page title names it.
                                accessibilityLabel={t(
                                    "SETTINGS_STATION_NAME_I18N.string",
                                )}
                                autoFocus={ready}
                                value={value}
                                editable={ready}
                                onChangeText={(text) =>
                                    setDraft(limitStationNameDraft(text))
                                }
                                onFocus={() => setFocused(true)}
                                onBlur={() => setFocused(false)}
                                placeholder={t(
                                    "INPUT_YOUR_CONDUIT_NAME_I18N.string",
                                )}
                                // Distinct from typed text (Classic Light's
                                // mutedText equals the text colour).
                                placeholderTextColor={skin.aliasPlaceholder}
                                // No Android EditText underline/box behind the text.
                                underlineColorAndroid="transparent"
                                {...inputAccent}
                                autoCorrect={false}
                                autoCapitalize="words"
                                autoComplete="off"
                                returnKeyType="done"
                                style={[
                                    {
                                        // 44px target; the negative margins
                                        // keep the 32px line and card height.
                                        minHeight: STATION_NAME_INPUT_TARGET,
                                        marginVertical:
                                            -(STATION_NAME_INPUT_TARGET - 32) /
                                            2,
                                        padding: 0,
                                        backgroundColor: "transparent",
                                        fontFamily: "JuraMedium",
                                        fontSize: 16,
                                        lineHeight: 24,
                                        color: skin.home.text,
                                    },
                                    WEB_INPUT_WITHOUT_OUTLINE,
                                ]}
                            />
                        </View>
                        {value.length > 0 ? (
                            <ClearButton
                                label={t("STATION_NAME_CLEAR_I18N.string")}
                                onPress={() => {
                                    setDraft("");
                                    input.current?.focus();
                                }}
                            />
                        ) : null}
                    </View>
                </View>
                <SettingsCaption
                    testID="station-name-helper"
                    text={t("STATION_NAME_HELPER_I18N.string")}
                />
                {message ? (
                    <SettingsCaption
                        testID="station-name-error"
                        text={message}
                        error
                    />
                ) : value.trim().length === 0 && !authenticated ? (
                    <SettingsCaption
                        testID="station-name-empty-hint"
                        text={t("STATION_NAME_EMPTY_HINT_I18N.string", {
                            fallback,
                        })}
                    />
                ) : null}
            </View>
        </>
    );
}

function ClearButton({
    label,
    onPress,
}: {
    readonly label: string;
    readonly onPress: () => void;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID="station-name-clear"
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => [
                {
                    width: 44,
                    height: 44,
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
            <Svg width={20} height={20} viewBox="0 0 24 24" aria-hidden>
                <Path
                    d="M18 6 6 18M6 6l12 12"
                    stroke={skin.home.text}
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                />
            </Svg>
        </Pressable>
    );
}
