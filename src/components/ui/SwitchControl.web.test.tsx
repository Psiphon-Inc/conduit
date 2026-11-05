/** @jest-environment jsdom */
import { type ReactNode, act } from "react";
import { Platform } from "react-native";

import { APP_SKINS } from "@/src/appearance/appSkins";
import { SwitchControl } from "@/src/components/ui/SwitchControl.web";

// React DOM is installed but its declarations are not; keep this test interop local.
const {
    createRoot,
}: {
    createRoot: (container: HTMLElement) => {
        render: (children: ReactNode) => void;
        unmount: () => void;
    };
} = require("react-dom/client");

afterEach(() => {
    document.body.innerHTML = "";
});

test("web switch is a real role=switch checkbox in a 48×44 target with the accent ring", async () => {
    const changes: boolean[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const render = (value: boolean) =>
        root.render(
            <SwitchControl
                testID="sound"
                accessibilityLabel="Sound effects"
                value={value}
                onValueChange={(next) => changes.push(next)}
                activeTrackColor="#7E5CB8"
                thumbColor="#FFFFFF"
            />,
        );
    await act(async () => render(true));
    const input = container.querySelector<HTMLInputElement>(
        '[data-testid="sound"]',
    );
    if (!input) throw new Error("switch input missing");
    const target = input.closest("label");
    if (!target) throw new Error("switch target missing");
    expect(input.getAttribute("role")).toBe("switch");
    expect(input.type).toBe("checkbox");
    expect(input.checked).toBe(true);
    expect(input.getAttribute("aria-label")).toBe("Sound effects");
    // The input covers the whole target; negative margins keep the 40×20 layout.
    expect(input.style.position).toBe("absolute");
    expect(target.style.width).toBe("48px");
    expect(target.style.height).toBe("44px");
    expect(target.style.margin).toBe("-12px -4px");
    expect(target.style.outline).toBe("none");

    await act(async () => input.focus());
    expect(target.style.outline).toBe(`2px solid ${APP_SKINS.current.accent}`);
    expect(target.style.outlineOffset).toBe("2px");
    await act(async () => input.click());
    expect(changes).toEqual([false]);
    await act(async () => input.blur());
    expect(target.style.outline).toBe("none");
    await act(async () => root.unmount());
});

test("Space keeps the native checkbox activation: nothing prevents it and the activation toggles", async () => {
    const changes: boolean[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            <SwitchControl
                testID="sound"
                accessibilityLabel="Sound effects"
                value={false}
                onValueChange={(next) => changes.push(next)}
                activeTrackColor="#7E5CB8"
                thumbColor="#FFFFFF"
            />,
        ),
    );
    const input = container.querySelector<HTMLInputElement>(
        '[data-testid="sound"]',
    );
    if (!input) throw new Error("switch input missing");
    await act(async () => input.focus());
    const keys = ["keydown", "keyup"].map(
        (type) =>
            new KeyboardEvent(type, {
                key: " ",
                code: "Space",
                bubbles: true,
                cancelable: true,
            }),
    );
    for (const event of keys) {
        await act(async () => input.dispatchEvent(event));
        expect(event.defaultPrevented).toBe(false);
    }
    // Browsers activate a focused checkbox on Space keyup with a click
    // (jsdom has no default keyboard actions; Chromium verified in the sweep).
    await act(async () => input.click());
    expect(changes).toEqual([true]);
    await act(async () => root.unmount());
});

test("a click or tap focuses the switch without the keyboard focus ring", async () => {
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", { configurable: true, value: "web" });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
        await act(async () =>
            root.render(
                <SwitchControl
                    testID="sound"
                    accessibilityLabel="Sound effects"
                    value={false}
                    onValueChange={() => {}}
                    activeTrackColor="#7E5CB8"
                    thumbColor="#FFFFFF"
                />,
            ),
        );
        const input = container.querySelector<HTMLInputElement>(
            '[data-testid="sound"]',
        );
        const target = input?.closest("label");
        if (!input || !target) throw new Error("switch missing");
        // Browsers do not match :focus-visible after a pointer press.
        const matches = jest
            .spyOn(input, "matches")
            .mockImplementation((selector) => selector !== ":focus-visible");
        await act(async () => input.focus());
        expect(document.activeElement).toBe(input);
        expect(target.style.outline).toBe("none");
        await act(async () => input.blur());
        matches.mockRestore();
        // Keyboard focus (jsdom matches :focus-visible on any focus) shows it.
        await act(async () => input.focus());
        expect(target.style.outline).toBe(
            `2px solid ${APP_SKINS.current.accent}`,
        );
        await act(async () => input.blur());
        expect(target.style.outline).toBe("none");
    } finally {
        await act(async () => root.unmount());
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
    }
});
