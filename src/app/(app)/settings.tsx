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
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams } from "expo-router";
import { View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { ConduitSettings } from "@/src/components/ConduitSettings";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";

export default function SettingsScreen() {
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    // Home's Quiet hours row opens the existing working schedule controls.
    const { section } = useLocalSearchParams<{ section?: string }>();

    return (
        <View style={{ flex: 1 }}>
            <LinearGradient
                style={{
                    position: "absolute",
                    width: win.width,
                    height: win.height,
                }}
                start={{ x: 0, y: 1 }}
                end={{ x: 0, y: 0 }}
                colors={skin.screenGradient}
                locations={[0.08, 0.19, 0.33, 0.78]}
            />
            <SafeAreaView includeBottomInset={false}>
                <View
                    style={{
                        flex: 1,
                        width: "100%",
                        maxWidth: APP_MAX_CONTENT_WIDTH,
                        alignSelf: "center",
                    }}
                >
                    <ConduitSettings
                        inline={true}
                        initialSection={
                            section === "quiet-hours" ? "quiet-hours" : null
                        }
                    />
                </View>
            </SafeAreaView>
        </View>
    );
}
