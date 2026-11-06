import React from "react";
import { AppState, BackHandler, Platform } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { GuidedFlow } from "@/src/components/guidedFlow/GuidedFlow";
import {
    GUIDED_FLOW_ACTIVATION_REMEASURE_MS,
    GUIDED_FLOW_PRESENT_TIMEOUT_MS,
    GUIDED_FLOW_SPOTLIGHT_SETTLE_TIMEOUT_MS,
} from "@/src/components/guidedFlow/GuidedFlow";
import {
    GuidedFlowPresenceProvider,
    useGuidedFlowPresence,
} from "@/src/components/guidedFlow/presence";
import type { HighlightTargetActivationHandler } from "@/src/components/guidedFlow/targetRegistry";
import type {
    GuidedFlowHandle,
    GuidedFlowPersistence,
    GuidedFlowStep,
} from "@/src/components/guidedFlow/types";

const mockBeginMeasurementSession = jest.fn(() => 1);
const mockRemeasure = jest.fn();
let mockActivationHandler: HighlightTargetActivationHandler | null = null;
/** A target reporting its use, as `useHighlightTargetActivation` does. */
function activate(id: string) {
    return mockActivationHandler?.(id) ?? "ignored";
}
const mockTargets = new Map<
    string,
    {
        owner: symbol;
        rectangle: { x: number; y: number; width: number; height: number };
        measurementSession: number;
    }
>();

jest.mock("@/src/components/guidedFlow/targetRegistry", () => ({
    useHighlightTargetRegistry: () => ({
        beginMeasurementSession: mockBeginMeasurementSession,
        measurementSession: 1,
        targets: mockTargets,
        remeasure: mockRemeasure,
        setActivationHandler: (
            handler: HighlightTargetActivationHandler | null,
        ) => {
            mockActivationHandler = handler;
        },
    }),
}));

/**
 * The spotlight's animations: each generation settles after 350ms, unless
 * reports are lost (`mockSpotlightReports = false`); a snap settles at once.
 */
let mockSpotlightGenerations: number[] = [];
let mockSpotlightReports = true;
let mockSpotlightSnaps: (number | null)[] = [];
let mockSpotlightOnSettled: ((generation: number) => void) | undefined;
jest.mock("@/src/components/guidedFlow/SpotlightOverlay", () => {
    const ReactModule = jest.requireActual("react") as typeof React;
    return {
        SpotlightOverlay: ({
            generation,
            snapGeneration = null,
            onSettled,
        }: {
            generation: number;
            snapGeneration?: number | null;
            onSettled?: (generation: number) => void;
        }) => {
            mockSpotlightOnSettled = onSettled;
            ReactModule.useEffect(() => {
                mockSpotlightGenerations.push(generation);
                if (!mockSpotlightReports) return;
                const timer = setTimeout(() => onSettled?.(generation), 350);
                return () => clearTimeout(timer);
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, [generation]);
            ReactModule.useEffect(() => {
                mockSpotlightSnaps.push(snapGeneration);
                if (snapGeneration !== null && snapGeneration === generation)
                    onSettled?.(generation);
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, [snapGeneration, generation]);
            return null;
        },
    };
});

jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 40, right: 0, bottom: 20, left: 0 }),
}));

const steps: readonly GuidedFlowStep[] = [
    {
        id: "one",
        targetId: "target.one",
        title: "First step",
        body: "First body",
        placement: "below",
        spotlight: { shape: "circle" },
    },
    {
        id: "two",
        targetId: "target.two",
        title: "Second step",
        body: "Second body",
        placement: "above",
        spotlight: { shape: "rounded-rectangle", cornerRadius: 12 },
    },
];

function registerTargets(): void {
    mockTargets.set("target.one", {
        owner: Symbol("one"),
        rectangle: { x: 100, y: 100, width: 80, height: 80 },
        measurementSession: 1,
    });
    mockTargets.set("target.two", {
        owner: Symbol("two"),
        rectangle: { x: 20, y: 400, width: 232, height: 158 },
        measurementSession: 1,
    });
}

function createPersistence(
    completed = false,
): GuidedFlowPersistence & { markComplete: jest.Mock } {
    return {
        isComplete: jest.fn(async () => completed),
        markComplete: jest.fn(async () => undefined),
    };
}

let presence: ReturnType<typeof useGuidedFlowPresence> = {
    flowActive: false,
    activeTargetId: null,
    interactiveTargetId: null,
};
function PresenceProbe() {
    presence = useGuidedFlowPresence();
    return null;
}

async function advance(ms: number): Promise<void> {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

/** Unmounted after each test, so no earlier tree publishes presence. */
const mounted: ReactTestRenderer[] = [];

async function mount(
    props: Partial<React.ComponentProps<typeof GuidedFlow>> & {
        ref?: React.Ref<GuidedFlowHandle>;
    } = {},
): Promise<ReactTestRenderer> {
    let renderer: ReactTestRenderer | null = null;
    await act(async () => {
        renderer = create(
            <GuidedFlowPresenceProvider>
                <GuidedFlow
                    flowId="test-flow"
                    steps={steps}
                    skipLabel="Skip tour"
                    continueLabel="Next"
                    doneLabel="Done"
                    counterLabel={(current, total) => `${current} of ${total}`}
                    {...props}
                />
                <PresenceProbe />
            </GuidedFlowPresenceProvider>,
        );
    });
    mounted.push(renderer!);
    // Storage resolves; the hole settles (350ms) before the callout shows.
    await advance(400);
    return renderer!;
}

function byTestID(renderer: ReactTestRenderer, testID: string) {
    return renderer.root.findAll(
        (node) => node.props.testID === testID && typeof node.type !== "string",
    );
}

function press(renderer: ReactTestRenderer, testID: string): Promise<void> {
    const node = renderer.root.findAll(
        (candidate) =>
            candidate.props.testID === testID &&
            typeof candidate.props.onPress === "function",
    )[0];
    if (!node) throw new Error(`No pressable ${testID}`);
    return act(async () => node.props.onPress());
}

describe("GuidedFlow", () => {
    beforeEach(() => {
        jest.useFakeTimers();
        mockBeginMeasurementSession.mockReset();
        mockBeginMeasurementSession.mockImplementation(() => 1);
        mockTargets.clear();
        registerTargets();
        presence = {
            flowActive: false,
            activeTargetId: null,
            interactiveTargetId: null,
        };
        mockRemeasure.mockClear();
        mockSpotlightGenerations = [];
        mockSpotlightReports = true;
        mockSpotlightSnaps = [];
    });
    afterEach(async () => {
        for (const renderer of mounted.splice(0))
            await act(async () => renderer.unmount());
        jest.useRealTimers();
    });

    it("walks the steps with a counter, Skip on all but the last, and persists Done", async () => {
        const persistence = createPersistence();
        const onEnd = jest.fn();
        const renderer = await mount({ persistence, onEnd });

        expect(byTestID(renderer, "test-flow-step-one")).not.toHaveLength(0);
        expect(byTestID(renderer, "test-flow-skip")).not.toHaveLength(0);
        expect(
            renderer.root.findAll((node) => node.props.children === "1 of 2"),
        ).not.toHaveLength(0);
        expect(presence).toMatchObject({
            flowActive: true,
            activeTargetId: "target.one",
        });

        await press(renderer, "test-flow-continue");
        await advance(400);
        expect(byTestID(renderer, "test-flow-step-two")).not.toHaveLength(0);
        expect(byTestID(renderer, "test-flow-skip")).toHaveLength(0);
        expect(presence.activeTargetId).toBe("target.two");
        // One measurement session for the whole run.
        expect(mockBeginMeasurementSession).toHaveBeenCalledTimes(1);

        await press(renderer, "test-flow-done");
        expect(persistence.markComplete).toHaveBeenCalledTimes(1);
        expect(onEnd).toHaveBeenCalledWith("done");
        await advance(300);
        expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);
        expect(presence.flowActive).toBe(false);
    });

    it("Skip ends the flow at any step and persists completion", async () => {
        const persistence = createPersistence();
        const onEnd = jest.fn();
        const renderer = await mount({ persistence, onEnd });

        await press(renderer, "test-flow-skip");
        expect(onEnd).toHaveBeenCalledWith("skip");
        expect(persistence.markComplete).toHaveBeenCalledTimes(1);
        await advance(300);
        expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);
    });

    it("Skip from a later step persists the same completion", async () => {
        const threeSteps: readonly GuidedFlowStep[] = [
            ...steps,
            { ...steps[0], id: "three" },
        ];
        const persistence = createPersistence();
        const onEnd = jest.fn();
        const renderer = await mount({
            persistence,
            onEnd,
            steps: threeSteps,
        });
        await press(renderer, "test-flow-continue");
        await advance(400);
        expect(byTestID(renderer, "test-flow-step-two")).not.toHaveLength(0);
        await press(renderer, "test-flow-skip");
        expect(onEnd).toHaveBeenCalledWith("skip");
        expect(persistence.markComplete).toHaveBeenCalledTimes(1);
        await advance(300);
        expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);
    });

    it("follows a target that moves (re-measured after a host scroll)", async () => {
        const persistence = createPersistence();
        const counterLabel = (current: number, total: number) =>
            `${current} of ${total}`;
        // A fresh element each time, so an update re-renders.
        const tree = () => (
            <GuidedFlowPresenceProvider>
                <GuidedFlow
                    flowId="test-flow"
                    steps={steps}
                    persistence={persistence}
                    skipLabel="Skip tour"
                    continueLabel="Next"
                    doneLabel="Done"
                    counterLabel={counterLabel}
                />
            </GuidedFlowPresenceProvider>
        );
        let renderer: ReactTestRenderer | null = null;
        await act(async () => {
            renderer = create(tree());
        });
        await advance(400);
        const top = () =>
            byTestID(renderer!, "test-flow-callout")[0]?.props.style.top;
        const before = top();
        expect(typeof before).toBe("number");
        // The registry reports the target 200px lower (a host scroll).
        mockTargets.set("target.one", {
            owner: Symbol("one"),
            rectangle: { x: 100, y: 300, width: 80, height: 80 },
            measurementSession: 1,
        });
        await act(async () => renderer!.update(tree()));
        await advance(400);
        expect(top()).toBe(before + 200);
        expect(persistence.markComplete).not.toHaveBeenCalled();
    });

    it("treats Android Back as Skip while it is active", async () => {
        const platform = Platform.OS;
        Platform.OS = "android";
        const handlers: (() => boolean | null | undefined)[] = [];
        const spy = jest
            .spyOn(BackHandler, "addEventListener")
            .mockImplementation((_event, handler) => {
                handlers.push(handler as () => boolean);
                return { remove: () => undefined };
            });
        try {
            const persistence = createPersistence();
            const onEnd = jest.fn();
            const renderer = await mount({ persistence, onEnd });
            expect(handlers.length).toBeGreaterThan(0);

            let consumed: boolean | null | undefined = false;
            await act(async () => {
                consumed = handlers[handlers.length - 1]();
            });
            expect(consumed).toBe(true);
            expect(onEnd).toHaveBeenCalledWith("skip");
            expect(persistence.markComplete).toHaveBeenCalledTimes(1);
            await act(async () => {});
            await advance(300);
            expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);
        } finally {
            spy.mockRestore();
            Platform.OS = platform;
        }
    });

    it("leaves Android Back alone while its targets are still measuring", async () => {
        const platform = Platform.OS;
        Platform.OS = "android";
        const handlers: (() => boolean | null | undefined)[] = [];
        const spy = jest
            .spyOn(BackHandler, "addEventListener")
            .mockImplementation((_event, handler) => {
                handlers.push(handler as () => boolean);
                return { remove: () => undefined };
            });
        try {
            mockTargets.clear();
            const persistence = createPersistence();
            const onEnd = jest.fn();
            const renderer = await mount({ persistence, onEnd });
            // Active but invisible: no Back handler, so Back is not swallowed
            // and nothing is persisted for a tour never seen.
            expect(byTestID(renderer, "test-flow-preparing")).not.toHaveLength(
                0,
            );
            expect(handlers).toHaveLength(0);
            expect(onEnd).not.toHaveBeenCalled();
            expect(persistence.markComplete).not.toHaveBeenCalled();
            // (Once visible, Back skips: the test below.)
        } finally {
            spy.mockRestore();
            Platform.OS = platform;
        }
    });

    it("never stays up when completion can't be written", async () => {
        const persistence = createPersistence();
        persistence.markComplete.mockRejectedValue(new Error("disk full"));
        const renderer = await mount({ persistence });

        await press(renderer, "test-flow-skip");
        await advance(300);
        expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);
        expect(presence.flowActive).toBe(false);
    });

    it("stays out of the way when completion can't be read", async () => {
        const persistence: GuidedFlowPersistence = {
            isComplete: jest.fn(async () => {
                throw new Error("storage unavailable");
            }),
            markComplete: jest.fn(async () => undefined),
        };
        const onActiveChange = jest.fn();
        const renderer = await mount({ persistence, onActiveChange });

        expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);
        expect(byTestID(renderer, "test-flow-preparing")).toHaveLength(0);
        expect(onActiveChange).not.toHaveBeenCalledWith(true);
    });

    it("does not present a completed flow until replayed, and replays from step one", async () => {
        const persistence = createPersistence(true);
        const ref = React.createRef<GuidedFlowHandle>();
        const renderer = await mount({ persistence, ref });
        expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);

        await act(async () => ref.current?.replay());
        await advance(400);
        expect(byTestID(renderer, "test-flow-step-one")).not.toHaveLength(0);
    });

    it("calls onWillStart on every start, before the start's measurement session", async () => {
        const order: string[] = [];
        mockBeginMeasurementSession.mockImplementation(() => {
            order.push("measure");
            return 1;
        });
        const onWillStart = jest.fn(() => order.push("will-start"));
        const ref = React.createRef<GuidedFlowHandle>();
        const persistence = createPersistence(true);
        const renderer = await mount({ persistence, ref, onWillStart });
        // Completed and not replayed: no start.
        expect(onWillStart).not.toHaveBeenCalled();

        await act(async () => ref.current?.replay());
        await advance(400);
        expect(order).toEqual(["will-start", "measure"]);
        expect(byTestID(renderer, "test-flow-step-one")).not.toHaveLength(0);

        // A replay of a running flow starts it again.
        await press(renderer, "test-flow-continue");
        await act(async () => ref.current?.replay());
        await advance(400);
        expect(order).toEqual([
            "will-start",
            "measure",
            "will-start",
            "measure",
        ]);
        // Steps within a run never call it.
        await press(renderer, "test-flow-continue");
        expect(onWillStart).toHaveBeenCalledTimes(2);
    });

    it("calls onWillStart before measuring when it presents by itself", async () => {
        const order: string[] = [];
        mockBeginMeasurementSession.mockImplementation(() => {
            order.push("measure");
            return 1;
        });
        await mount({
            persistence: createPersistence(false),
            onWillStart: () => order.push("will-start"),
        });
        expect(order).toEqual(["will-start", "measure"]);
    });

    it("ignores a stale completion read once a replay starts", async () => {
        let resolveCompletion!: (completed: boolean) => void;
        const persistence: GuidedFlowPersistence = {
            isComplete: jest.fn(
                () =>
                    new Promise<boolean>((resolve) => {
                        resolveCompletion = resolve;
                    }),
            ),
            markComplete: jest.fn(async () => undefined),
        };
        const ref = React.createRef<GuidedFlowHandle>();
        const renderer = await mount({ persistence, ref });
        await act(async () => ref.current?.replay());
        await advance(400);
        await act(async () => {
            resolveCompletion(true);
        });
        expect(byTestID(renderer, "test-flow-step-one")).not.toHaveLength(0);
    });

    it("stands down when a target never registers, persisting nothing and never blocking", async () => {
        mockTargets.clear();
        const persistence = createPersistence();
        const onActiveChange = jest.fn();
        const renderer = await mount({ persistence, onActiveChange });

        expect(onActiveChange).toHaveBeenLastCalledWith(true);
        const preparing = byTestID(renderer, "test-flow-preparing");
        expect(preparing).not.toHaveLength(0);
        // Invisible while measuring: no touch blocking, nav not hidden.
        expect(preparing[0].props.pointerEvents).toBe("none");
        expect(presence.flowActive).toBe(false);

        await advance(GUIDED_FLOW_PRESENT_TIMEOUT_MS + 100);
        expect(byTestID(renderer, "test-flow-preparing")).toHaveLength(0);
        expect(onActiveChange).toHaveBeenLastCalledWith(false);
        expect(persistence.markComplete).not.toHaveBeenCalled();
    });

    it("blocks every touch on the host while visible", async () => {
        const renderer = await mount({ persistence: createPersistence() });
        const blocker = byTestID(renderer, "test-flow-blocker")[0];
        expect(blocker.props.onStartShouldSetResponder()).toBe(true);
        expect(blocker.props.pointerEvents).not.toBe("none");
    });

    it("waits while disabled and presents once enabled", async () => {
        const persistence = createPersistence();
        let renderer: ReactTestRenderer | null = null;
        const tree = (enabled: boolean) => (
            <GuidedFlowPresenceProvider>
                <GuidedFlow
                    flowId="test-flow"
                    steps={steps}
                    persistence={persistence}
                    enabled={enabled}
                    skipLabel="Skip tour"
                    continueLabel="Next"
                    doneLabel="Done"
                    counterLabel={(current, total) => `${current} of ${total}`}
                />
            </GuidedFlowPresenceProvider>
        );
        await act(async () => {
            renderer = create(tree(false));
        });
        await advance(400);
        expect(persistence.isComplete).not.toHaveBeenCalled();
        expect(byTestID(renderer!, "test-flow-overlay")).toHaveLength(0);

        await act(async () => renderer!.update(tree(true)));
        await advance(400);
        expect(byTestID(renderer!, "test-flow-step-one")).not.toHaveLength(0);
    });
    describe("interactive steps", () => {
        const interactiveSteps = steps.map((step) => ({
            ...step,
            interactive: true,
        }));

        it("opens the hole once settled: slabs around it, no full blocker", async () => {
            const renderer = await mount({
                steps: interactiveSteps,
                persistence: createPersistence(),
            });
            expect(byTestID(renderer, "test-flow-blocker")).toHaveLength(0);
            const slabs = byTestID(renderer, "test-flow-blocker-slab");
            expect(slabs.length).toBeGreaterThan(0);
            for (const slab of slabs)
                expect(slab.props.onStartShouldSetResponder()).toBe(true);
            expect(presence.interactiveTargetId).toBe("target.one");
        });

        it("advances once per activation of the spotlit target, and finishes on the last step", async () => {
            const persistence = createPersistence();
            const onEnd = jest.fn();
            const renderer = await mount({
                steps: interactiveSteps,
                persistence,
                onEnd,
            });
            // Another target, or the next step's, does nothing.
            expect(activate("target.two")).toBe("ignored");
            expect(activate("target.one")).toBe("advanced");
            // A second report of the same use (or a double tap) is ignored.
            expect(activate("target.one")).toBe("ignored");
            // Measured again at once and after what the use started.
            expect(mockRemeasure).toHaveBeenCalledTimes(1);
            await advance(GUIDED_FLOW_ACTIVATION_REMEASURE_MS);
            expect(mockRemeasure).toHaveBeenCalledTimes(2);
            await advance(400);
            expect(byTestID(renderer, "test-flow-step-two")).not.toHaveLength(
                0,
            );

            expect(activate("target.two")).toBe("finished");
            expect(activate("target.two")).toBe("ignored");
            expect(onEnd).toHaveBeenCalledWith("done");
            expect(persistence.markComplete).toHaveBeenCalledTimes(1);
            await act(async () => {});
            await advance(300);
            expect(byTestID(renderer, "test-flow-overlay")).toHaveLength(0);
        });

        it("blocks everything while the hole moves to the next target", async () => {
            const renderer = await mount({
                steps: interactiveSteps,
                persistence: createPersistence(),
            });
            expect(activate("target.one")).toBe("advanced");
            await act(async () => {
                jest.advanceTimersByTime(50);
            });
            // Not settled on step two yet: closed hole, activations ignored.
            expect(byTestID(renderer, "test-flow-blocker")).not.toHaveLength(0);
            expect(byTestID(renderer, "test-flow-blocker-slab")).toHaveLength(
                0,
            );
            expect(presence.interactiveTargetId).toBeNull();
            expect(activate("target.two")).toBe("ignored");
            await advance(400);
            expect(activate("target.two")).toBe("finished");
        });

        it("shapes the aperture to the spotlight: a circle gets corner blockers", async () => {
            const renderer = await mount({
                steps: interactiveSteps,
                persistence: createPersistence(),
            });
            // Step one's circle: four slabs plus the corner staircase.
            const slabs = byTestID(renderer, "test-flow-blocker-slab");
            expect(slabs.length).toBeGreaterThan(4);
        });

        it("closes the hole while the spotlight re-animates after a small re-measure, then opens it on the new geometry", async () => {
            const persistence = createPersistence();
            // A fresh element each time, so an update re-renders.
            const tree = () => (
                <GuidedFlowPresenceProvider>
                    <GuidedFlow
                        flowId="test-flow"
                        steps={interactiveSteps}
                        persistence={persistence}
                        skipLabel="Skip tour"
                        continueLabel="Next"
                        doneLabel="Done"
                        counterLabel={(current, total) =>
                            `${current} of ${total}`
                        }
                    />
                    <PresenceProbe />
                </GuidedFlowPresenceProvider>
            );
            let renderer: ReactTestRenderer | null = null;
            await act(async () => {
                renderer = create(tree());
            });
            mounted.push(renderer!);
            await advance(400);
            const slabTops = () =>
                byTestID(renderer!, "test-flow-blocker-slab").map(
                    (slab) => slab.props.style.top as number,
                );
            const before = slabTops();
            expect(before.length).toBeGreaterThan(0);

            // 3px lower: within the callout's 8px settling grid, so the
            // callout stays, but the spotlight animates again.
            mockTargets.set("target.one", {
                owner: Symbol("one"),
                rectangle: { x: 100, y: 103, width: 80, height: 80 },
                measurementSession: 1,
            });
            await act(async () => renderer!.update(tree()));
            expect(byTestID(renderer!, "test-flow-callout")).not.toHaveLength(
                0,
            );
            expect(byTestID(renderer!, "test-flow-blocker-slab")).toHaveLength(
                0,
            );
            expect(byTestID(renderer!, "test-flow-blocker")).not.toHaveLength(
                0,
            );
            expect(presence.interactiveTargetId).toBeNull();
            expect(activate("target.one")).toBe("ignored");

            // Mid-animation, another re-measure back to the first place
            // starts yet another animation: still closed.
            await advance(200);
            mockTargets.set("target.one", {
                owner: Symbol("one"),
                rectangle: { x: 100, y: 100, width: 80, height: 80 },
                measurementSession: 1,
            });
            await act(async () => renderer!.update(tree()));
            await advance(200);
            expect(byTestID(renderer!, "test-flow-blocker-slab")).toHaveLength(
                0,
            );
            expect(activate("target.one")).toBe("ignored");

            // That animation ends: open again, on its geometry.
            await advance(200);
            expect(slabTops()).toEqual(before);
            expect(presence.interactiveTargetId).toBe("target.one");
            expect(activate("target.one")).toBe("advanced");
        });

        it("a target that shrinks mid-step (a card collapsing) closes the hole, then opens it on the smaller one only", async () => {
            const persistence = createPersistence();
            const cardSteps: GuidedFlowStep[] = [
                {
                    ...interactiveSteps[1],
                    spotlight: {
                        shape: "rounded-rectangle",
                        cornerRadius: 24,
                        padding: 4,
                    },
                },
                interactiveSteps[0],
            ];
            const tree = () => (
                <GuidedFlowPresenceProvider>
                    <GuidedFlow
                        flowId="test-flow"
                        steps={cardSteps}
                        persistence={persistence}
                        skipLabel="Skip tour"
                        continueLabel="Next"
                        doneLabel="Done"
                        counterLabel={(current, total) =>
                            `${current} of ${total}`
                        }
                    />
                    <PresenceProbe />
                </GuidedFlowPresenceProvider>
            );
            let renderer: ReactTestRenderer | null = null;
            await act(async () => {
                renderer = create(tree());
            });
            mounted.push(renderer!);
            await advance(400);
            /** The lowest point inside the hole that no blocker covers. */
            const holeBottom = () => {
                const slabs = byTestID(renderer!, "test-flow-blocker-slab").map(
                    (slab) => slab.props.style,
                );
                expect(slabs.length).toBeGreaterThan(0);
                return Math.min(
                    ...slabs
                        .filter((slab) => slab.width >= 390)
                        .map((slab) => slab.top as number)
                        .filter((top) => top > 400),
                );
            };
            // Open: 400…558, hole to 562, its bottom blocker 1dp inside.
            expect(holeBottom()).toBe(561);

            // Collapsed to its header: measured again, the old hole closes
            // at once and opens again on the header only.
            mockTargets.set("target.two", {
                owner: Symbol("two"),
                rectangle: { x: 20, y: 400, width: 232, height: 62 },
                measurementSession: 1,
            });
            await act(async () => renderer!.update(tree()));
            expect(byTestID(renderer!, "test-flow-blocker-slab")).toHaveLength(
                0,
            );
            expect(byTestID(renderer!, "test-flow-blocker")).not.toHaveLength(
                0,
            );
            await advance(400);
            expect(holeBottom()).toBe(465);
            expect(presence.interactiveTargetId).toBe("target.two");
        });

        it("a lost settle report: snaps the spotlight and opens the hole after the timeout", async () => {
            mockSpotlightReports = false;
            const renderer = await mount({
                steps: interactiveSteps,
                persistence: createPersistence(),
            });
            // 400ms in: the animation would be over, but nothing reported.
            expect(byTestID(renderer, "test-flow-blocker")).not.toHaveLength(0);
            expect(activate("target.one")).toBe("ignored");
            await advance(GUIDED_FLOW_SPOTLIGHT_SETTLE_TIMEOUT_MS - 500);
            expect(byTestID(renderer, "test-flow-blocker-slab")).toHaveLength(
                0,
            );
            await advance(200);
            const generation =
                mockSpotlightGenerations[mockSpotlightGenerations.length - 1];
            expect(mockSpotlightSnaps).toContain(generation);
            expect(
                byTestID(renderer, "test-flow-blocker-slab").length,
            ).toBeGreaterThan(0);
            expect(activate("target.one")).toBe("advanced");
        });

        it("back in the foreground mid-animation, snaps the spotlight and opens the hole", async () => {
            mockSpotlightReports = false;
            const listeners: ((state: string) => void)[] = [];
            // The test environment's AppState is a mock: stand in for it
            // here and put it back after.
            const original = AppState.addEventListener;
            AppState.addEventListener = ((
                _type: string,
                listener: (state: string) => void,
            ) => {
                listeners.push(listener);
                return {
                    remove: () => {
                        listeners.splice(listeners.indexOf(listener), 1);
                    },
                };
            }) as unknown as typeof AppState.addEventListener;
            try {
                const renderer = await mount({
                    steps: interactiveSteps,
                    persistence: createPersistence(),
                });
                expect(
                    byTestID(renderer, "test-flow-blocker-slab"),
                ).toHaveLength(0);
                await act(async () => {
                    for (const listener of [...listeners]) listener("active");
                });
                expect(
                    byTestID(renderer, "test-flow-blocker-slab").length,
                ).toBeGreaterThan(0);
                // Settled: nothing listens any more.
                expect(listeners).toHaveLength(0);
            } finally {
                AppState.addEventListener = original;
            }
        });

        it("ignores a late settle report of an older animation", async () => {
            const persistence = createPersistence();
            const tree = () => (
                <GuidedFlowPresenceProvider>
                    <GuidedFlow
                        flowId="test-flow"
                        steps={interactiveSteps}
                        persistence={persistence}
                        skipLabel="Skip tour"
                        continueLabel="Next"
                        doneLabel="Done"
                        counterLabel={(current, total) =>
                            `${current} of ${total}`
                        }
                    />
                </GuidedFlowPresenceProvider>
            );
            let renderer: ReactTestRenderer | null = null;
            await act(async () => {
                renderer = create(tree());
            });
            mounted.push(renderer!);
            await advance(400);
            mockTargets.set("target.one", {
                owner: Symbol("one"),
                rectangle: { x: 100, y: 103, width: 80, height: 80 },
                measurementSession: 1,
            });
            await act(async () => renderer!.update(tree()));
            await advance(400);
            expect(
                byTestID(renderer!, "test-flow-blocker-slab").length,
            ).toBeGreaterThan(0);
            const latest =
                mockSpotlightGenerations[mockSpotlightGenerations.length - 1];
            // The first animation's report arrives late.
            await act(async () => mockSpotlightOnSettled?.(latest - 1));
            expect(
                byTestID(renderer!, "test-flow-blocker-slab").length,
            ).toBeGreaterThan(0);
            expect(activate("target.one")).toBe("advanced");
        });

        it("ignores activations after Skip", async () => {
            const onEnd = jest.fn();
            const renderer = await mount({
                steps: interactiveSteps,
                persistence: createPersistence(),
                onEnd,
            });
            await press(renderer, "test-flow-skip");
            expect(activate("target.one")).toBe("ignored");
            expect(onEnd).toHaveBeenCalledTimes(1);
            expect(onEnd).toHaveBeenCalledWith("skip");
        });

        it("a replay accepts the first step's activation again", async () => {
            const ref = React.createRef<GuidedFlowHandle>();
            await mount({
                steps: interactiveSteps,
                persistence: createPersistence(),
                ref,
            });
            expect(activate("target.one")).toBe("advanced");
            await act(async () => ref.current?.replay());
            await advance(400);
            expect(activate("target.one")).toBe("advanced");
        });
    });

    it("never opens a hole on a step that only explains", async () => {
        const renderer = await mount({ persistence: createPersistence() });
        expect(byTestID(renderer, "test-flow-blocker")).not.toHaveLength(0);
        expect(byTestID(renderer, "test-flow-blocker-slab")).toHaveLength(0);
        expect(presence.interactiveTargetId).toBeNull();
        expect(activate("target.one")).toBe("ignored");
        expect(byTestID(renderer, "test-flow-step-one")).not.toHaveLength(0);
    });
});
