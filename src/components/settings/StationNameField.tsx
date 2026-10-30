import React from "react";
import {
    Platform,
    Pressable,
    TextInput,
    type TextInputProps,
    type TextStyle,
    View,
    type ViewStyle,
} from "react-native";
import Svg, { Path } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";
import { useTextInputAccent } from "@/src/components/ui/textInputAccent";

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

export interface StationNameFieldTestIDs {
    readonly field: string;
    readonly input: string;
    readonly clear: string;
}

/**
 * The one Station name text field: a glass card (`useGlassCardSurface`)
 * holding an unlabelled input — the surrounding page or row names it, and
 * `accessibilityLabel` names it for assistive tech — with the purple caret
 * (`useTextInputAccent`), a 2px accent focus ring instead of the rim, and a
 * clear × while it has text. Pressing anywhere on the card focuses the input.
 * Used by Settings › Station name and the pairing “Sharing from” row's
 * in-place editor, so both look identical.
 */
export function StationNameField({
    inputRef,
    value,
    onChangeText,
    accessibilityLabel,
    placeholder,
    clearLabel,
    onClear,
    testIDs,
    editable = true,
    autoFocus = false,
    onFocus,
    onBlur,
    onSubmitEditing,
    onClearPressIn,
    keepFocusOnSubmit = false,
}: {
    readonly inputRef: React.RefObject<TextInput | null>;
    readonly value: string;
    readonly onChangeText: (text: string) => void;
    readonly accessibilityLabel: string;
    readonly placeholder: string;
    readonly clearLabel: string;
    readonly onClear: () => void;
    readonly testIDs: StationNameFieldTestIDs;
    readonly editable?: boolean;
    readonly autoFocus?: boolean;
    readonly onFocus?: () => void;
    readonly onBlur?: () => void;
    readonly onSubmitEditing?: TextInputProps["onSubmitEditing"];
    /** Fires before the clear × takes the press (it may blur the input). */
    readonly onClearPressIn?: () => void;
    /**
     * Done/Enter submits without blurring (native `submitBehavior="submit"`,
     * web `blurOnSubmit={false}`), so a rejected submit keeps the field and
     * keyboard up; the caller dismisses the keyboard when the submit
     * succeeds. Default: RN's single-line blur-and-submit (the Station name
     * page saves on leave, not on Done).
     */
    readonly keepFocusOnSubmit?: boolean;
}) {
    const { skin } = useAppAppearance();
    const [focused, setFocused] = React.useState(false);
    const card = useGlassCardSurface(24);
    const inputAccent = useTextInputAccent();
    return (
        <View
            testID={testIDs.field}
            // The whole card focuses the field (F6); the clear × claims its
            // own press first. Presses on the input itself are left to it, so
            // caret placement and drag selection keep working.
            onStartShouldSetResponder={(event) =>
                event.nativeEvent.target !== (inputRef.current as unknown)
            }
            onResponderRelease={() => inputRef.current?.focus()}
            {...glassCardMarker(skin.id)}
            style={[
                WEB_TEXT_CURSOR,
                {
                    // The input sits on the glass card itself.
                    ...card.surfaceStyle,
                    // The field's focus ring: 2px accent instead of the rim.
                    borderColor: focused ? skin.accent : skin.home.cardBorder,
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
                        ref={inputRef}
                        testID={testIDs.input}
                        accessibilityLabel={accessibilityLabel}
                        autoFocus={autoFocus}
                        value={value}
                        editable={editable}
                        onChangeText={onChangeText}
                        onFocus={() => {
                            setFocused(true);
                            onFocus?.();
                        }}
                        onBlur={() => {
                            setFocused(false);
                            onBlur?.();
                        }}
                        onSubmitEditing={onSubmitEditing}
                        {...(keepFocusOnSubmit
                            ? Platform.OS === "web"
                                ? { blurOnSubmit: false }
                                : { submitBehavior: "submit" as const }
                            : null)}
                        placeholder={placeholder}
                        // Distinct from typed text (Classic Light's mutedText
                        // equals the text colour).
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
                                // 44px target; the negative margins keep the
                                // 32px line and card height.
                                minHeight: STATION_NAME_INPUT_TARGET,
                                marginVertical:
                                    -(STATION_NAME_INPUT_TARGET - 32) / 2,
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
                        testID={testIDs.clear}
                        label={clearLabel}
                        onPressIn={onClearPressIn}
                        onPress={() => {
                            onClear();
                            inputRef.current?.focus();
                        }}
                    />
                ) : null}
            </View>
        </View>
    );
}

function ClearButton({
    testID,
    label,
    onPress,
    onPressIn,
}: {
    readonly testID: string;
    readonly label: string;
    readonly onPress: () => void;
    readonly onPressIn?: () => void;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPressIn={onPressIn}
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
