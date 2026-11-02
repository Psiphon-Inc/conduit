import React from "react";
import { type LayoutChangeEvent, View } from "react-native";
import { act, create } from "react-test-renderer";

import {
    HighlightTargetProvider,
    useHighlightTarget,
    useHighlightTargetRegistry,
} from "@/src/components/guidedFlow/targetRegistry";

type Registry = ReturnType<typeof useHighlightTargetRegistry>;

let rectangle = { x: 10, y: 20, width: 100, height: 50 };

const MeasurableView = React.forwardRef<
    View,
    { onLayout: (event: LayoutChangeEvent) => void; testID: string }
>(function MeasurableView({ onLayout, testID }, ref) {
    React.useImperativeHandle(
        ref,
        () =>
            ({
                measureInWindow: (
                    callback: (
                        x: number,
                        y: number,
                        width: number,
                        height: number,
                    ) => void,
                ) =>
                    callback(
                        rectangle.x,
                        rectangle.y,
                        rectangle.width,
                        rectangle.height,
                    ),
            }) as View,
        [],
    );
    return <View testID={testID} onLayout={onLayout} />;
});

function Harness({ onRegistry }: { onRegistry: (r: Registry) => void }) {
    const target = useHighlightTarget("test.target");
    onRegistry(useHighlightTargetRegistry());
    return (
        <MeasurableView
            ref={target.ref}
            onLayout={target.onLayout}
            testID="target"
        />
    );
}

describe("highlight target registry", () => {
    let frame: jest.SpyInstance;
    beforeEach(() => {
        rectangle = { x: 10, y: 20, width: 100, height: 50 };
        frame = jest
            .spyOn(global, "requestAnimationFrame")
            .mockImplementation((callback) => {
                callback(0);
                return 1;
            });
    });
    afterEach(() => frame.mockRestore());

    it("registers nothing until a flow begins a measurement session", async () => {
        let registry: Registry | null = null;
        await act(async () => {
            create(
                <HighlightTargetProvider>
                    <Harness onRegistry={(r) => (registry = r)} />
                </HighlightTargetProvider>,
            );
        });
        expect(registry!.targets.size).toBe(0);

        await act(async () => {
            registry!.beginMeasurementSession();
        });
        expect(registry!.targets.get("test.target")).toMatchObject({
            rectangle: { x: 10, y: 20, width: 100, height: 50 },
            measurementSession: 1,
        });
    });

    it("follows a moved target on remeasure and drops it on unmount", async () => {
        let registry: Registry | null = null;
        function Reader() {
            registry = useHighlightTargetRegistry();
            return null;
        }
        const tree = (mounted: boolean) => (
            <HighlightTargetProvider>
                {mounted ? <Harness onRegistry={() => undefined} /> : null}
                <Reader />
            </HighlightTargetProvider>
        );
        let renderer: ReturnType<typeof create> | null = null;
        await act(async () => {
            renderer = create(tree(true));
        });
        await act(async () => {
            registry!.beginMeasurementSession();
        });

        // A host scroll moves the view without a layout event.
        rectangle = { x: 10, y: 300, width: 100, height: 50 };
        await act(async () => {
            registry!.remeasure();
        });
        expect(registry!.targets.get("test.target")?.rectangle.y).toBe(300);

        await act(async () => {
            renderer!.update(tree(false));
        });
        expect(registry!.targets.has("test.target")).toBe(false);
    });

    it("ignores zero-size measurements (a view that is not laid out)", async () => {
        rectangle = { x: 0, y: 0, width: 0, height: 0 };
        let registry: Registry | null = null;
        await act(async () => {
            create(
                <HighlightTargetProvider>
                    <Harness onRegistry={(r) => (registry = r)} />
                </HighlightTargetProvider>,
            );
        });
        await act(async () => {
            registry!.beginMeasurementSession();
        });
        expect(registry!.targets.has("test.target")).toBe(false);
    });

    it("is a no-op without a provider", async () => {
        function Bare() {
            const target = useHighlightTarget("bare");
            return (
                <MeasurableView
                    ref={target.ref}
                    onLayout={target.onLayout}
                    testID="bare"
                />
            );
        }
        await act(async () => {
            create(<Bare />);
        });
    });
});
