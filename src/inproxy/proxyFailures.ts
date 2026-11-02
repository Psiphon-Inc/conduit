import { useQuery } from "@tanstack/react-query";

/**
 * Latest native start/restart failure (`proxyError`), published by the native
 * InproxyProvider. `sequence` increases per received report within the
 * provider's lifetime, so a consumer only reacts to reports newer than its own
 * request (a replayed pending error from an earlier session is ignored).
 * Stop has no native failure report; callers keep a deadline backstop.
 */
export interface InproxyFailureReport {
    readonly action: "inProxyStartFailed" | "inProxyRestartFailed";
    readonly sequence: number;
}

/** In-memory only; never persisted across launches. */
export const INPROXY_LAST_FAILURE_QUERY_KEY = ["inproxyLastFailure"] as const;

/** Subscribe to the latest native start/restart failure report, or `null`. */
export function useInproxyLastFailure(): InproxyFailureReport | null {
    return useQuery<InproxyFailureReport | null>({
        queryKey: INPROXY_LAST_FAILURE_QUERY_KEY,
        queryFn: () => null,
        enabled: false,
        initialData: null,
        gcTime: Infinity,
    }).data;
}
