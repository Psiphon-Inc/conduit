import React from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import type {
    QuietHoursTimePicker,
    TimeOfDayPick,
} from "@/src/components/quietHours/systemTimePicker";
import { resolveTextInputAccent } from "@/src/components/ui/textInputAccent";

interface PendingPick {
    readonly initial: TimeOfDayPick;
    readonly resolve: (pick: TimeOfDayPick | null) => void;
}

const pad = (value: number) => `${value}`.padStart(2, "0");

/**
 * Lab-only stand-in for Android's system time picker (the browser has none):
 * a plainly labelled panel with an `HH:MM` field, OK and Cancel. It resolves
 * the same `QuietHoursTimePicker` contract the app's system dialog does, so
 * verifiers can drive picks and dismissals. Never used by the app.
 */
export function useLabTimePicker(): {
    readonly pickTime: QuietHoursTimePicker;
    readonly overlay: React.ReactNode;
} {
    const [pending, setPending] = React.useState<PendingPick | null>(null);
    const [draft, setDraft] = React.useState("");
    const pickTime = React.useCallback<QuietHoursTimePicker>(
        (request) =>
            new Promise((resolve) => {
                setDraft(
                    `${pad(request.initial.hours)}:${pad(request.initial.minutes)}`,
                );
                setPending({ initial: request.initial, resolve });
            }),
        [],
    );
    const finish = (pick: TimeOfDayPick | null) => {
        pending?.resolve(pick);
        setPending(null);
    };
    const overlay = pending ? (
        <View
            testID="lab-time-picker"
            style={{
                position: "absolute",
                left: 16,
                right: 16,
                top: 120,
                padding: 16,
                gap: 12,
                borderRadius: 12,
                backgroundColor: "#FFFFFF",
                borderWidth: 1,
                borderColor: "#1A0F30",
            }}
        >
            <Text style={{ color: "#1A0F30", fontSize: 14 }}>
                Lab: system time picker (Android shows its own dialog)
            </Text>
            <TextInput
                testID="lab-time-picker-input"
                value={draft}
                onChangeText={setDraft}
                // Always-white stand-in for the light system dialog.
                {...resolveTextInputAccent("#4E3677")}
                style={{
                    color: "#1A0F30",
                    borderWidth: 1,
                    borderColor: "#1A0F30",
                    padding: 8,
                    fontSize: 16,
                }}
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
                <Pressable
                    testID="lab-time-picker-ok"
                    onPress={() => {
                        const match = /^(\d{1,2}):(\d{2})$/.exec(draft.trim());
                        if (!match) return;
                        finish({
                            hours: Number(match[1]) % 24,
                            minutes: Number(match[2]) % 60,
                        });
                    }}
                    style={{ padding: 8 }}
                >
                    <Text style={{ color: "#1A0F30" }}>OK</Text>
                </Pressable>
                <Pressable
                    testID="lab-time-picker-cancel"
                    onPress={() => finish(null)}
                    style={{ padding: 8 }}
                >
                    <Text style={{ color: "#1A0F30" }}>Cancel</Text>
                </Pressable>
            </View>
        </View>
    ) : null;
    return { pickTime, overlay };
}
