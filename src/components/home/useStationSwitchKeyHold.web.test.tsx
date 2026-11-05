/** @jest-environment jsdom */
import { type ReactNode, act } from "react";

import { useStationSwitchKeyHold } from "@/src/components/home/useStationSwitchKeyHold";

// React DOM is installed but its declarations are not; keep this test interop local.
const {
    createRoot,
}: {
    createRoot: (container: HTMLElement) => {
        render: (children: ReactNode) => void;
        unmount: () => void;
    };
} = require("react-dom/client");

// StationSwitch's STATION_SWITCH_HOLD_MS (not imported: it pulls in RN).
const STATION_SWITCH_HOLD_MS = 1000;

/** The hook as `StationSwitch` wires it, on a focusable DOM element. */
let cancelHold: (() => void) | undefined;

function Probe({ value, calls }: { value: boolean; calls: string[] }) {
    const keyHold = useStationSwitchKeyHold({
        value,
        disabled: false,
        holdMs: STATION_SWITCH_HOLD_MS,
        onStart: () => calls.push("start"),
        onCancel: () => calls.push("cancel"),
        onComplete: () => calls.push("off"),
        onHint: () => calls.push("hint"),
        onTurnOn: () => calls.push("on"),
    });
    cancelHold = keyHold.cancel;
    return (
        <div
            data-testid="switch"
            tabIndex={0}
            onKeyDown={(event) => keyHold.onKeyDown(event)}
        />
    );
}

let root: ReturnType<typeof createRoot>;
let element: HTMLElement;
const calls: string[] = [];

async function mount(value: boolean) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<Probe value={value} calls={calls} />));
    element = container.querySelector('[data-testid="switch"]')!;
    element.focus();
}

const key = (type: "keydown" | "keyup", name: string, repeat = false) =>
    act(async () => {
        (type === "keydown" ? element : document).dispatchEvent(
            new KeyboardEvent(type, {
                key: name,
                repeat,
                bubbles: true,
                cancelable: true,
            }),
        );
    });
const advance = (ms: number) =>
    act(async () => {
        jest.advanceTimersByTime(ms);
    });

beforeEach(() => {
    jest.useFakeTimers();
    calls.length = 0;
});
afterEach(async () => {
    await act(async () => root?.unmount());
    jest.useRealTimers();
    document.body.innerHTML = "";
});

test.each([" ", "Enter"])(
    "held %j for 1 s turns off (repeats ignored)",
    async (name) => {
        await mount(true);
        await key("keydown", name);
        await advance(400);
        await key("keydown", name, true);
        await key("keydown", name, true);
        await advance(STATION_SWITCH_HOLD_MS - 400);
        expect(calls).toEqual(["start", "off"]);
        await key("keyup", name);
        await advance(10);
        expect(calls).toEqual(["start", "off"]);
    },
);

test("an early keyup cancels and hints; Space while off turns on", async () => {
    await mount(true);
    await key("keydown", "Enter");
    await advance(300);
    await key("keyup", "Enter");
    await advance(STATION_SWITCH_HOLD_MS);
    expect(calls).toEqual(["start", "cancel", "hint"]);
    await act(async () => root.unmount());
    calls.length = 0;
    await mount(false);
    await key("keydown", " ");
    expect(calls).toEqual(["on"]);
});

test("unmounting mid-hold removes the keyup listener: no hint, no off", async () => {
    await mount(true);
    await key("keydown", " ");
    await advance(300);
    await act(async () => root.unmount());
    await key("keyup", " ");
    await advance(STATION_SWITCH_HOLD_MS);
    expect(calls).toEqual(["start"]);
});

test("cancel abandons a hold in progress: no completion, no hint on release, a new press starts over", async () => {
    await mount(true);
    await key("keydown", "Enter");
    await advance(STATION_SWITCH_HOLD_MS / 2);
    await act(async () => cancelHold?.());
    expect(calls).toEqual(["start", "cancel"]);
    await advance(STATION_SWITCH_HOLD_MS);
    await key("keyup", "Enter");
    expect(calls).toEqual(["start", "cancel"]);
    // Nothing in progress: cancelling again does nothing.
    await act(async () => cancelHold?.());
    expect(calls).toEqual(["start", "cancel"]);
    await key("keydown", "Enter");
    await advance(STATION_SWITCH_HOLD_MS);
    expect(calls).toEqual(["start", "cancel", "start", "off"]);
});
