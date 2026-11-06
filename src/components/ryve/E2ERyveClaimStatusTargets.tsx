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
import { Pressable, StyleSheet, View } from "react-native";

import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import { useOptionalConduitActions } from "@/src/components/ConduitActionsContext";
import { e2eRyveClaimReport } from "@/src/components/ryve/ryveClaimStatus";
import { getRyveClaimStatusNative } from "@/src/components/ryve/ryveClaimStatusNative";

const KINDS = ["claimed", "partial", "unclaimed", "unknown"] as const;
type E2EClaimStatusKind = (typeof KINDS)[number];

/**
 * E2E builds only (Android Settings › Rewards, behind `isE2E()`): small
 * transparent targets `e2e-ryve-claim-status-<kind>` that inject a claim
 * status report for this device's current stations through the native
 * validation path (`injectRyveClaimStatusForTesting`, rejected by release
 * builds), so a Maestro flow can cover the claimed (every station),
 * partial (all but the last), unclaimed (none) and unknown (nothing
 * checked) states. The injected report stands in for Ryve being installed
 * until the app restarts. `e2e-ryve-claim-status-injected-<kind>` appears
 * once the report was accepted.
 */
export function E2ERyveClaimStatusTargets({
    identities,
}: {
    readonly identities: readonly string[];
}) {
    const store = useOptionalConduitActions()?.ryveClaimStatus;
    const [injected, setInjected] = React.useState<E2EClaimStatusKind | null>(
        null,
    );
    const inject = (kind: E2EClaimStatusKind) => {
        const native = getRyveClaimStatusNative();
        if (!native) return;
        setInjected(null);
        store?.publish({ assumeRyveInstalled: true });
        native
            .injectStatusForTesting(e2eRyveClaimReport(kind, identities))
            .then(
                () => setInjected(kind),
                (error: unknown) =>
                    timedLog(
                        `e2e: claim status not injected: ${toErrorString(error)}`,
                    ),
            );
    };
    return (
        <View pointerEvents="box-none" style={styles.corner}>
            {KINDS.map((kind) => (
                <Pressable
                    key={kind}
                    testID={`e2e-ryve-claim-status-${kind}`}
                    accessibilityLabel={`e2e-ryve-claim-status-${kind}`}
                    style={styles.target}
                    onPress={() => inject(kind)}
                />
            ))}
            {injected ? (
                <View
                    testID={`e2e-ryve-claim-status-injected-${injected}`}
                    accessibilityLabel={`e2e-ryve-claim-status-injected-${injected}`}
                    accessible
                    collapsable={false}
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
        top: 0,
        right: 0,
        flexDirection: "row",
        zIndex: 1,
    },
    target: {
        width: 24,
        height: 24,
    },
});
