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
import {
    QueryClient,
    UseQueryResult,
    useQuery,
    useQueryClient,
} from "@tanstack/react-query";

import { syncHostedProfileCaches } from "@/src/hosted/accountQueries";
import { createHostedApiClient } from "@/src/hosted/apiClient";
import { ConduitsSnapshot } from "@/src/hosted/contracts";
import { isAwaitingCloudStation } from "@/src/hosted/experience/cloudStationReady";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import {
    HostedSessionDependencies,
    useHostedSessionQuery,
    withHostedSessionRecovery,
} from "@/src/hosted/sessionQueries";

type HostedClient = ReturnType<typeof createHostedApiClient>;

interface HostedConduitDependencies extends HostedSessionDependencies {
    hostedClient: HostedClient;
    isOnline?: boolean;
    /**
     * Polling while waiting for a Cloud station, owned by the
     * hosted experience provider: `true` = poll at the provisioning
     * interval, `false` = paused, absent = HCB's hint only.
     */
    cloudSetupPolling?: boolean;
}

export function useHostedConduitsQuery(
    input: HostedConduitDependencies,
): UseQueryResult<ConduitsSnapshot | null> {
    const queryClient = useQueryClient();
    const sessionQuery = useHostedSessionQuery(input);

    return useQuery({
        queryKey: hostedQueryKeys.conduits(
            input.baseUrl,
            sessionQuery.data?.accountId ?? null,
        ),
        enabled: Boolean(
            input.baseUrl &&
                sessionQuery.data?.accountId &&
                input.isOnline !== false,
        ),
        retry: input.isOnline === false ? false : 3,
        queryFn: async () => fetchHostedConduitsSnapshot(queryClient, input),
        refetchOnReconnect: true,
        refetchInterval: (query) =>
            resolveConduitsRefetchInterval({
                isOnline: input.isOnline,
                error: query.state.error,
                snapshot: query.state.data,
                cloudSetupPolling: input.cloudSetupPolling,
            }),
    });
}

/** HCB's provisioning poll interval (`poll_after_seconds` 10). */
export const CLOUD_SETUP_POLL_MS = 10_000;

/**
 * Conduits snapshot poll interval. Offline: none. After an error: 10 s.
 * While the account waits for its Cloud station (`isAwaitingCloudStation`)
 * and the caller passes `cloudSetupPolling`, the caller's window wins:
 * `true` polls every `CLOUD_SETUP_POLL_MS` even when the snapshot carries
 * no hint (zero conduits), `false` pauses (backgrounded or the bounded
 * window ran out). Otherwise HCB's `poll_after_seconds` hint, if any.
 */
export function resolveConduitsRefetchInterval({
    isOnline,
    error,
    snapshot,
    cloudSetupPolling,
}: {
    readonly isOnline?: boolean;
    readonly error: unknown;
    readonly snapshot: ConduitsSnapshot | null | undefined;
    readonly cloudSetupPolling?: boolean;
}): number | false {
    if (isOnline === false) {
        return false;
    }

    if (error) {
        return 10_000;
    }

    if (
        cloudSetupPolling !== undefined &&
        snapshot &&
        isAwaitingCloudStation(snapshot)
    ) {
        return cloudSetupPolling ? CLOUD_SETUP_POLL_MS : false;
    }

    const pollAfterSeconds =
        snapshot?.poll_after_seconds ??
        snapshot?.conduits[0]?.poll_after_seconds ??
        null;
    return pollAfterSeconds == null ? false : pollAfterSeconds * 1000;
}

/**
 * The conduits snapshot of the current session; with `sessionGeneration`,
 * only of that logical session (an account action's own), never another's.
 */
export async function fetchHostedConduitsSnapshot(
    queryClient: QueryClient,
    input: HostedConduitDependencies,
    sessionGeneration?: number,
): Promise<ConduitsSnapshot> {
    return withHostedSessionRecovery(
        queryClient,
        input,
        async (session) => {
            const snapshot = await input.hostedClient.getConduitsSnapshot(
                session.accessToken,
            );
            if (snapshot.account) {
                await syncHostedProfileCaches(
                    queryClient,
                    input,
                    session,
                    snapshot.account,
                );
            }
            return snapshot;
        },
        sessionGeneration,
    );
}
