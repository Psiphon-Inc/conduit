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
import { Text, View } from "react-native";
import Animated, {
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from "react-native-reanimated";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { formatUpdatedAtTime } from "@/src/common/formatters";
import { sharedStyles as ss } from "@/src/styles";

/**
 * “Updated …” / “Syncing…” under the Home station cards. It sits on the open
 * sky, where no opaque text colour reaches APCA Lc 75 on the light skin's
 * peach band (even pure black measures Lc 53–60), so the row uses the Home
 * card glass and text pair (`home.cardSurface` / `home.secondaryText`, ).
 */
export function StatsSyncStatusRow({
    updatedAt,
    isSyncing,
}: {
    updatedAt: string | null;
    isSyncing: boolean;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const syncingOpacity = useSharedValue(isSyncing ? 1 : 0);

    React.useEffect(() => {
        if (isSyncing) {
            syncingOpacity.value = withRepeat(
                withSequence(
                    withTiming(1, { duration: 220 }),
                    withTiming(0.35, { duration: 760 }),
                ),
                -1,
                false,
            );
            return;
        }

        cancelAnimation(syncingOpacity);
        syncingOpacity.value = withTiming(0, { duration: 180 });
    }, [isSyncing, syncingOpacity]);

    const syncingStyle = useAnimatedStyle(() => ({
        opacity: syncingOpacity.value,
    }));

    return (
        <View
            style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 12,
                backgroundColor: skin.home.cardSurface,
            }}
        >
            <Text style={[ss.tinyFont, { color: skin.home.secondaryText }]}>
                {t("UPDATED_AT_I18N.string", {
                    time: formatUpdatedAtTime(updatedAt) ?? "--",
                })}
            </Text>
            {isSyncing ? (
                <Animated.Text
                    style={[
                        ss.tinyFont,
                        { color: skin.home.secondaryText },
                        syncingStyle,
                    ]}
                >
                    {t("SYNCING_I18N.string")}
                </Animated.Text>
            ) : null}
        </View>
    );
}
