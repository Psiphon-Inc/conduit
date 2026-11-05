import { act, create } from "react-test-renderer";

import { SpotlightOverlay } from "@/src/components/guidedFlow/SpotlightOverlay";
import type { GuidedFlowLayout } from "@/src/components/guidedFlow/geometry";

const paint = { scrim: "#000", ring: "#fff", ringGlow: "#fff" };

function layout(y: number): GuidedFlowLayout {
    return {
        target: { x: 20, y, width: 100, height: 40 },
        targetCornerRadius: 12,
        callout: { x: 16, y: y + 60, width: 358, height: 200 },
        placement: "below",
        calloutMaxHeight: 700,
        caretX: 70,
    };
}

test("reports each generation's animation as settled, at once under Reduce Motion", async () => {
    const settled: number[] = [];
    const tree = (generation: number, y: number) => (
        <SpotlightOverlay
            layout={layout(y)}
            generation={generation}
            onSettled={(value) => settled.push(value)}
            width={390}
            height={844}
            paint={paint}
            reducedMotion
        />
    );
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(tree(1, 100));
    });
    expect(settled).toEqual([1]);
    await act(async () => renderer!.update(tree(2, 103)));
    expect(settled).toEqual([1, 2]);
    // The same generation re-rendered starts no animation.
    await act(async () => renderer!.update(tree(2, 103)));
    expect(settled).toEqual([1, 2]);
    await act(async () => renderer!.unmount());
});

test("with motion, reports a generation only when its animation ends", async () => {
    jest.useFakeTimers();
    try {
        const settled: number[] = [];
        const tree = (generation: number, y: number) => (
            <SpotlightOverlay
                layout={layout(y)}
                generation={generation}
                onSettled={(value) => settled.push(value)}
                width={390}
                height={844}
                paint={paint}
                reducedMotion={false}
            />
        );
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(tree(1, 100));
        });
        await act(async () => {
            jest.advanceTimersByTime(1000);
        });
        expect(settled).toEqual([1]);
        await act(async () => renderer!.update(tree(2, 103)));
        expect(settled).toEqual([1]);
        await act(async () => {
            jest.advanceTimersByTime(1000);
        });
        expect(settled).toEqual([1, 2]);
        // A newer animation cuts the running one short: only it reports.
        await act(async () => renderer!.update(tree(3, 110)));
        await act(async () => {
            jest.advanceTimersByTime(100);
        });
        await act(async () => renderer!.update(tree(4, 100)));
        await act(async () => {
            jest.advanceTimersByTime(1000);
        });
        expect(settled).toEqual([1, 2, 4]);
        await act(async () => renderer!.unmount());
    } finally {
        jest.useRealTimers();
    }
});

test("a snap to the current generation settles it at once, and its animation never reports later", async () => {
    jest.useFakeTimers();
    try {
        const settled: number[] = [];
        const tree = (generation: number, snapGeneration: number | null) => (
            <SpotlightOverlay
                layout={layout(100 + generation)}
                generation={generation}
                snapGeneration={snapGeneration}
                onSettled={(value) => settled.push(value)}
                width={390}
                height={844}
                paint={paint}
                reducedMotion={false}
            />
        );
        let renderer: ReturnType<typeof create> | undefined;
        await act(async () => {
            renderer = create(tree(1, null));
        });
        await act(async () => {
            jest.advanceTimersByTime(100);
        });
        expect(settled).toEqual([]);
        // A snap for another generation does nothing.
        await act(async () => renderer!.update(tree(1, 0)));
        expect(settled).toEqual([]);
        await act(async () => renderer!.update(tree(1, 1)));
        expect(settled).toEqual([1]);
        await act(async () => {
            jest.advanceTimersByTime(1000);
        });
        expect(settled).toEqual([1]);
        await act(async () => renderer!.unmount());
    } finally {
        jest.useRealTimers();
    }
});
