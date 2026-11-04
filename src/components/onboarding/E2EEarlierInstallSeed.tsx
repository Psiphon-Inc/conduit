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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import React from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import { seedEarlierInstallForE2E } from "@/src/components/onboarding/onboardingState";

/**
 * E2E builds only (rendered behind `isE2E()` on the first-launch pages): a
 * small target that rewrites storage to what an earlier version leaves
 * behind, so a Maestro flow can relaunch into the upgrade path (Home tour
 * once, no first-launch pages) without installing that version. Shows
 * `e2e-earlier-install-seeded` once the write finished.
 */
export function E2EEarlierInstallSeed() {
    const [seeded, setSeeded] = React.useState(false);
    return (
        <View pointerEvents="box-none" style={styles.corner}>
            <Pressable
                testID="e2e-seed-earlier-install"
                accessibilityLabel="e2e-seed-earlier-install"
                style={styles.target}
                onPress={() => {
                    seedEarlierInstallForE2E().then(
                        () => setSeeded(true),
                        (error: unknown) =>
                            timedLog(
                                `e2e: earlier install not seeded: ${toErrorString(error)}`,
                            ),
                    );
                }}
            />
            {seeded ? (
                <View
                    testID="e2e-earlier-install-seeded"
                    accessibilityLabel="e2e-earlier-install-seeded"
                    pointerEvents="none"
                    style={styles.target}
                />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    corner: {
        position: "absolute",
        left: 0,
        bottom: 0,
        flexDirection: "row",
        zIndex: 1,
    },
    target: {
        width: 24,
        height: 24,
        backgroundColor: "#000",
    },
});
