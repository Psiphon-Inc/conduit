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
import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Icon } from "@/src/components/Icon";
import { PAIRING_LANGUAGE_OPTIONS } from "@/src/components/pairing/usePairingShare";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardTintMarker } from "@/src/components/ui/glassCard";

/** Inline share-language radio list (no stacked modal), shared by the pairing modal and page. */
export function PairingLanguageList({
    selected,
    onSelect,
}: {
    readonly selected: string;
    readonly onSelect: (code: string) => void;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            {...glassCardTintMarker(skin.id)}
            accessibilityRole="radiogroup"
            style={{
                borderRadius: 12,
                backgroundColor: skin.home.tileSurface,
                paddingVertical: 4,
            }}
        >
            {PAIRING_LANGUAGE_OPTIONS.map((option) => (
                <LanguageOption
                    key={option.code}
                    code={option.code}
                    label={option.label}
                    selected={option.code === selected}
                    onSelect={onSelect}
                />
            ))}
        </View>
    );
}

function LanguageOption({
    code,
    label,
    selected,
    onSelect,
}: {
    readonly code: string;
    readonly label: string;
    readonly selected: boolean;
    readonly onSelect: (code: string) => void;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <Pressable
            {...interaction}
            testID={`pairing-language-${code}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            aria-checked={selected}
            onPress={() => onSelect(code)}
            style={[
                {
                    minHeight: 44,
                    paddingHorizontal: 14,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    borderRadius: 8,
                    backgroundColor: hovered
                        ? skin.bottomNav.hover
                        : "transparent",
                },
                focusStyle,
            ]}
        >
            <Text
                style={{
                    fontFamily: selected ? "JuraBold" : "JuraMedium",
                    fontSize: 14,
                    lineHeight: 18,
                    letterSpacing: 0.28,
                    color: skin.home.text,
                }}
            >
                {label}
            </Text>
            {selected ? (
                <Icon name="check" color={skin.home.text} size={16} />
            ) : null}
        </Pressable>
    );
}
