import {
    type InproxyParameters,
    InproxyParametersSchema,
} from "@/src/inproxy/types";

/** Load legacy reduced usage safely: clamp only reduced limits, or disable an invalid schedule. */
export function parseStoredRuntimeParameters(
    input: Record<string, unknown>,
): InproxyParameters {
    const {
        reducedStartTime,
        reducedEndTime,
        reducedMaxClients,
        reducedLimitUpstreamBytesPerSecond,
        reducedLimitDownstreamBytesPerSecond,
        ...normal
    } = input;
    const base = InproxyParametersSchema.safeParse(normal);
    if (!base.success)
        throw new Error(
            "Runtime settings stored normal parameters are invalid",
        );
    const clampReduced = (value: unknown, maximum: number) =>
        typeof value === "number" ? Math.min(value, maximum) : value;
    const reduced = InproxyParametersSchema.safeParse({
        ...base.data,
        reducedStartTime,
        reducedEndTime,
        reducedMaxClients: clampReduced(
            reducedMaxClients,
            base.data.maxClients,
        ),
        reducedLimitUpstreamBytesPerSecond: clampReduced(
            reducedLimitUpstreamBytesPerSecond,
            base.data.limitUpstreamBytesPerSecond,
        ),
        reducedLimitDownstreamBytesPerSecond: clampReduced(
            reducedLimitDownstreamBytesPerSecond,
            base.data.limitDownstreamBytesPerSecond,
        ),
    });
    // Preserve the user's normal settings and identity even if their old schedule was invalid.
    return reduced.success ? reduced.data : base.data;
}
