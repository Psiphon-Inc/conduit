import { makeMutable } from "react-native-reanimated";
import { act, create } from "react-test-renderer";

import { OnboardingScene } from "@/src/components/canvas/OnboardingScene";
import { NativeConnectionLight } from "@/src/components/orb-scene/native/NativeConnectionLight";

// : the 2.5 Welcome/explanation animation in the first-launch
// pages. Reduce Motion holds the connection light (no autonomous motion).
test.each([[true, 2500]])(
    "reducedMotion=%s freezes the connection light at %s ms",
    async (reducedMotion, frozen) => {
        const currentView = makeMutable(1);
        let renderer: ReturnType<typeof create> | null = null;
        await act(async () => {
            renderer = create(
                <OnboardingScene
                    currentView={currentView}
                    sceneWidth={358}
                    sceneHeight={250}
                    reducedMotion={reducedMotion}
                />,
            );
        });
        const light = renderer!.root.findByType(NativeConnectionLight);
        expect(light.props.visualFrozenElapsedMs).toBe(frozen);
        expect(
            renderer!.root.findAll(
                (node) => node.props.testID === "onboarding-scene",
            ),
        ).not.toHaveLength(0);
        await act(async () => renderer!.unmount());
    },
);
