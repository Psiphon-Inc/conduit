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
import React from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { PersonalPairingPage } from "@/src/components/pairing/PersonalPairingPage";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Settings › Personal Pairing: pushed sub-page, navigation stays visible. */
export default function PersonalPairingRoute() {
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    const scrollRef = React.useRef<ScrollView>(null);
    const scroll = useNavigationScroll(scrollRef);
    const padding = useNavigationScrollPadding();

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
                <ScrollView
                    ref={scrollRef}
                    {...scroll}
                    contentContainerStyle={{
                        ...padding,
                        flexGrow: 1,
                        width: "100%",
                        maxWidth: APP_MAX_CONTENT_WIDTH,
                        alignSelf: "center",
                    }}
                >
                    <PersonalPairingPage />
                </ScrollView>
            </SafeAreaView>
        </View>
    );
}
