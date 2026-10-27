import { createRef } from "react";
import { GestureDetector } from "react-native-gesture-handler";
import { act, create } from "react-test-renderer";

import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import i18nService from "@/src/i18n/i18n";

it("keeps drag callbacks separate from release, and restores the controlled preview", async () => {
    i18nService.initI18n();
    const changes: number[] = [];
    const commits: number[] = [];
    const scrollRef = createRef();
    const view = (stagedValue: number) => (
        <EditableNumberSlider
            label="Public"
            originalValue={2}
            stagedValue={stagedValue}
            min={1}
            max={30}
            scrollRef={scrollRef}
            onChange={async (value) => {
                changes.push(value);
            }}
            onCommit={(value) => {
                commits.push(value);
            }}
        />
    );
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(view(5));
    });
    if (!renderer) throw new Error("Slider test did not mount");
    const mounted = renderer;
    try {
        const gesture = () =>
            mounted.root.findByType(GestureDetector).props.gesture;
        await act(async () => {
            gesture().handlers.onEnd({}, false);
        });
        expect(commits).toEqual([]);
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5]);
        expect(changes).toEqual([]);
        await act(async () => {
            mounted.update(view(2));
        });
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2]);
        await act(async () => {
            mounted.update(view(5));
        });
        await act(async () => {
            mounted.root
                .findAll((node) => typeof node.props.onLayout === "function", {
                    deep: false,
                })[0]
                .props.onLayout({
                    nativeEvent: { layout: { width: 200, height: 40 } },
                });
            gesture().handlers.onStart({});
            gesture().handlers.onUpdate({ translationX: 18 });
        });
        expect(changes).toEqual([8]);
        await act(async () => {
            mounted.update(view(8));
        });
        await act(async () => {
            gesture().handlers.onUpdate({ translationX: 36 });
        });
        expect(changes).toEqual([8, 11]);
        expect(commits).toEqual([5, 2]);
        // A delayed controlled echo must not move the thumb or its live value
        // while the finger remains down.
        await act(async () => {
            mounted.update(view(9));
        });
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2, 11]);
        await act(async () => {
            gesture().handlers.onFinalize({});
        });
        // Finger release must keep the committed value, not the stale echo (9).
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2, 11, 11]);
        // The commit's own echo, then a later controlled restore (e.g. cancel),
        // still synchronize the thumb outside a drag.
        await act(async () => {
            mounted.update(view(11));
        });
        await act(async () => {
            mounted.update(view(4));
        });
        await act(async () => {
            gesture().handlers.onEnd({}, true);
        });
        expect(commits).toEqual([5, 2, 11, 11, 4]);
    } finally {
        await act(async () => {
            mounted.unmount();
        });
    }
});
