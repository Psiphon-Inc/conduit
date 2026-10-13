import { HostedAuthServiceError } from "@/src/hosted/auth/types";
import { createAppQueryClient } from "@/src/telemetry/queryClient";

describe("app query client error reporting", () => {
    let client: ReturnType<typeof createAppQueryClient>;
    let errorLog: jest.SpyInstance;
    let eventLog: jest.SpyInstance;

    beforeEach(() => {
        client = createAppQueryClient();
        errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
        eventLog = jest.spyOn(console, "log").mockImplementation(() => {});
    });

    afterEach(() => {
        client
            .getMutationCache()
            .getAll()
            .forEach((mutation) => mutation.destroy());
        client.clear();
        jest.restoreAllMocks();
    });

    it("does not report typed auth cancellation from either nested mutation", async () => {
        const cancellation = authError("cancelled");
        const authMutation = client.getMutationCache().build(client, {
            mutationKey: ["hosted-auth"],
            mutationFn: async () => {
                throw cancellation;
            },
        });
        const setupMutation = client.getMutationCache().build(client, {
            mutationKey: ["hosted-setup"],
            mutationFn: () => authMutation.execute(undefined),
        });

        await expect(setupMutation.execute(undefined)).rejects.toBe(
            cancellation,
        );
        // Cancellation still reaches callers and mutation state; only technical
        // reporting is exempted at the composition boundary.
        expect(authMutation.state).toMatchObject({
            status: "error",
            error: cancellation,
        });
        expect(setupMutation.state).toMatchObject({
            status: "error",
            error: cancellation,
        });
        expect(errorLog).not.toHaveBeenCalled();
        expect(eventLog).not.toHaveBeenCalled();
    });

    it.each([
        ["unavailable auth/config", authError("unavailable")],
        ["invalid auth response", authError("invalid_response")],
        ["unknown auth failure", authError("unknown")],
        ["network failure", new Error("Network request failed")],
        ["cancellation wording", new Error("Sign-in was cancelled")],
        [
            "plain cancellation properties",
            { name: "HostedAuthServiceError", code: "cancelled" },
        ],
        [
            "decorated ordinary error",
            Object.assign(new Error("Sign-in was cancelled"), {
                name: "HostedAuthServiceError",
                code: "cancelled",
            }),
        ],
    ])("still reports %s mutation errors", async (_label, error) => {
        const mutation = client.getMutationCache().build(client, {
            mutationKey: ["test-mutation"],
            mutationFn: async () => {
                throw error;
            },
        });

        await expect(mutation.execute(undefined)).rejects.toBe(error);
        expect(errorLog).toHaveBeenCalledTimes(1);
        expect(errorLog).toHaveBeenCalledWith(
            "[client-event-error]",
            "react_query.mutation_error",
            expect.objectContaining({ mutationKey: ["test-mutation"] }),
            error,
        );
        expect(eventLog).toHaveBeenCalledWith(
            "[client-event]",
            "react_query.mutation_error",
            expect.objectContaining({ error: expect.any(Object) }),
        );
    });

    it.each([
        ["network failure", new Error("Query request failed")],
        ["typed auth cancellation", authError("cancelled")],
    ])("preserves query error reporting for %s", async (_label, error) => {
        await expect(
            client.fetchQuery({
                queryKey: ["test-query"],
                queryFn: async () => {
                    throw error;
                },
                retry: false,
            }),
        ).rejects.toBe(error);
        expect(errorLog).toHaveBeenCalledTimes(1);
        expect(errorLog).toHaveBeenCalledWith(
            "[client-event-error]",
            "react_query.query_error",
            expect.objectContaining({ queryKey: ["test-query"] }),
            error,
        );
    });
});

function authError(
    code: HostedAuthServiceError["code"],
): HostedAuthServiceError {
    return new HostedAuthServiceError({
        code,
        message: "Hosted auth test diagnostic",
        userMessage: "Hosted auth test message",
    });
}
