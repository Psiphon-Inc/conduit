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
import { View } from "react-native";

import { ConduitSettings } from "@/src/components/ConduitSettings";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { SettingsBackdrop } from "@/src/components/settings/SettingsScreenFrame";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";

export default function SettingsScreen() {
    return (
        <CardBlurScope style={{ flex: 1 }}>
            <SettingsBackdrop />
            <SafeAreaView includeBottomInset={false}>
                <View
                    style={{
                        flex: 1,
                        width: "100%",
                        maxWidth: APP_MAX_CONTENT_WIDTH,
                        alignSelf: "center",
                    }}
                >
                    <ConduitSettings inline={true} />
                </View>
            </SafeAreaView>
        </CardBlurScope>
    );
}
