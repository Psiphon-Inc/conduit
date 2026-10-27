import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, create } from "react-test-renderer";

import { QUERYKEY_INPROXY_KEYPAIR } from "@/src/constants";
import {
    DIAGNOSTICS_RESULT_TIMEOUT_MS,
    InproxyProvider,
    sendFeedbackThroughModule,
    useInproxyContext,
} from "@/src/inproxy/context";
import type { ConduitModuleAPI } from "@/src/inproxy/module";

function feedbackModule(
    workId: null | string,
    observed?: (workId: string, timeoutMs: number) => Promise<string>,
) {
    const calls: string[] = [];
    const module: Pick<
        ConduitModuleAPI,
        "sendFeedback" | "awaitFeedbackResult"
    > = {
        sendFeedback: async (inproxyId) => {
            calls.push(`send:${inproxyId}`);
            return workId;
        },
        awaitFeedbackResult: observed
            ? async (id, timeoutMs) => {
                  calls.push(`await:${id}:${timeoutMs}`);
                  return observed(id, timeoutMs);
              }
            : undefined,
    };
    return { module, calls };
}

describe("sendFeedbackThroughModule", () => {
    it("reports sent only when the scheduled FeedbackWorker request succeeded", async () => {
        const { module, calls } = feedbackModule(
            "work-1",
            async () => "succeeded",
        );
        await expect(
            sendFeedbackThroughModule(module, "proxy-id"),
        ).resolves.toBe("sent");
        expect(calls).toEqual([
            "send:proxy-id",
            `await:work-1:${DIAGNOSTICS_RESULT_TIMEOUT_MS}`,
        ]);
    });

    it.each([
        ["failed", "failed"],
        ["retrying", "failed"],
        ["unknown", "failed"],
        ["pending", "queued"],
        ["not-a-result", "queued"],
    ] as const)("maps native %s to %s", async (observed, expected) => {
        const { module } = feedbackModule("work-1", async () => observed);
        await expect(
            sendFeedbackThroughModule(module, "proxy-id", 5),
        ).resolves.toBe(expected);
    });

    it("never claims sent when completion cannot be observed", async () => {
        // No request ID (older adapter) or no observer: scheduled, not sent.
        await expect(
            sendFeedbackThroughModule(
                feedbackModule(null, async () => "succeeded").module,
                "id",
            ),
        ).resolves.toBe("queued");
        await expect(
            sendFeedbackThroughModule(feedbackModule("work-1").module, "id"),
        ).resolves.toBe("queued");
        await expect(
            sendFeedbackThroughModule(
                feedbackModule("work-1", async () => {
                    throw new Error("bridge lost");
                }).module,
                "id",
            ),
        ).resolves.toBe("queued");
    });

    it("lets scheduling failures reject so the provider can report them", async () => {
        const module: Pick<ConduitModuleAPI, "sendFeedback"> = {
            sendFeedback: async () => {
                throw new Error("WorkManager unavailable");
            },
        };
        await expect(sendFeedbackThroughModule(module, "id")).rejects.toThrow(
            "WorkManager unavailable",
        );
    });
});

describe("InproxyProvider.sendFeedback", () => {
    function nativeModule(
        sendFeedback: ConduitModuleAPI["sendFeedback"],
        awaitFeedbackResult?: ConduitModuleAPI["awaitFeedbackResult"],
    ) {
        const errors: string[] = [];
        const module: ConduitModuleAPI = {
            paramsChanged: async () => {},
            toggleInProxy: async () => {},
            sendFeedback,
            awaitFeedbackResult,
            emitCurrentInproxyState: () => {},
            addInproxyEventListener: () => ({ remove: () => {} }),
            addIpcEventListener: () => ({ remove: () => {} }),
            logInfo: () => {},
            logWarn: () => {},
            logError: (_tag, message) => {
                errors.push(message);
            },
        };
        return { module, errors };
    }

    async function sendThrough(module: ConduitModuleAPI) {
        const queryClient = new QueryClient({
            defaultOptions: {
                queries: {
                    retry: false,
                    staleTime: Infinity,
                    gcTime: Infinity,
                },
            },
        });
        queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
            privateKey: new Uint8Array(32),
            publicKey: new Uint8Array(32),
        });
        let inproxy: ReturnType<typeof useInproxyContext> | undefined;
        function Consumer() {
            inproxy = useInproxyContext();
            return null;
        }
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(
                <QueryClientProvider client={queryClient}>
                    <InproxyProvider module={module}>
                        <Consumer />
                    </InproxyProvider>
                </QueryClientProvider>,
            );
        });
        try {
            let result: string | undefined;
            await act(async () => {
                result = await inproxy!.sendFeedback();
            });
            return result;
        } finally {
            await act(async () => renderer?.unmount());
            queryClient.clear();
        }
    }

    it("resolves the observed result for the scheduled request", async () => {
        const observed: string[] = [];
        const { module } = nativeModule(
            async () => "work-9",
            async (workId) => {
                observed.push(workId);
                return "succeeded";
            },
        );
        await expect(sendThrough(module)).resolves.toBe("sent");
        expect(observed).toEqual(["work-9"]);
    });

    it("reports a scheduling failure as failed and logs it, instead of swallowing it", async () => {
        const { module, errors } = nativeModule(async () => {
            throw new Error("Failed to schedule feedback upload");
        });
        jest.spyOn(console, "error").mockImplementation(() => {});
        await expect(sendThrough(module)).resolves.toBe("failed");
        expect(errors.join("\n")).toContain("Failed to send feedback");
    });

    it("reports platforms without native diagnostics as unavailable", async () => {
        const unsupported = new Error("Feedback upload is not implemented");
        unsupported.name = "InproxyUnsupportedError";
        const { module, errors } = nativeModule(async () => {
            throw unsupported;
        });
        await expect(sendThrough(module)).resolves.toBe("unavailable");
        expect(errors).toEqual([]);
    });
});

describe("mock module diagnostics", () => {
    it("never claims completion unless an outcome is selected explicitly", async () => {
        const { ConduitModule: mock, mockFeedbackResult } = jest.requireActual<
            typeof import("@/src/inproxy/mockModule")
        >("@/src/inproxy/mockModule");
        expect(mockFeedbackResult(undefined)).toBe("pending");
        expect(mockFeedbackResult("not-a-result")).toBe("pending");
        expect(mockFeedbackResult(" succeeded ")).toBe("succeeded");
        expect(mockFeedbackResult("failed")).toBe("failed");
        await expect(sendFeedbackThroughModule(mock, "id")).resolves.toBe(
            "queued",
        );
    });
});
