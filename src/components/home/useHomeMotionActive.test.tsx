import { AppState, type AppStateStatus } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { useHomeMotionActive } from "@/src/components/home/useHomeMotionActive";

test("Home motion runs only while Home is focused and the app is in the foreground", async () => {
    let listener: ((state: AppStateStatus) => void) | undefined;
    const subscribe = jest
        .spyOn(AppState, "addEventListener")
        .mockImplementation((_type, handler) => {
            listener = handler as (state: AppStateStatus) => void;
            return { remove: () => {} };
        });
    const current = Object.getOwnPropertyDescriptor(AppState, "currentState");
    Object.defineProperty(AppState, "currentState", {
        configurable: true,
        value: "active",
    });
    let active: boolean | undefined;
    function Probe({ focused }: { readonly focused: boolean }) {
        active = useHomeMotionActive(focused);
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(<Probe focused />);
        });
        expect(active).toBe(true);
        await act(async () => listener?.("background"));
        expect(active).toBe(false);
        await act(async () => listener?.("active"));
        expect(active).toBe(true);
        await act(async () => renderer?.update(<Probe focused={false} />));
        expect(active).toBe(false);
        await act(async () => listener?.("inactive"));
        await act(async () => renderer?.update(<Probe focused />));
        expect(active).toBe(false);
    } finally {
        await act(async () => renderer?.unmount());
        subscribe.mockRestore();
        if (current) Object.defineProperty(AppState, "currentState", current);
    }
});
