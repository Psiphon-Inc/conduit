/** @jest-environment jsdom */
import { type ReactNode, act } from "react";

import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary.web";
import { SegmentedControl } from "@/src/components/ui/SegmentedControl.web";

// React DOM is installed but its declarations are not; keep this test interop local.
const {
    createRoot,
}: {
    createRoot: (container: HTMLElement) => {
        render: (children: ReactNode) => void;
        unmount: () => void;
    };
} = require("react-dom/client");

test("web dialog traps keyboard focus, ignores Escape, and restores its trigger", async () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            <ModalFocusBoundary
                initialFocusTestID="cancel"
                restoreFocus={() => trigger.focus()}
            >
                <button tabIndex={-1}>Scrim</button>
                <button>Delete</button>
                <button data-testid="cancel">Cancel</button>
            </ModalFocusBoundary>,
        ),
    );
    const [, confirm, cancel] = container.querySelectorAll("button");
    expect(document.activeElement).toBe(cancel);
    await act(async () =>
        document.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Tab",
                bubbles: true,
                cancelable: true,
            }),
        ),
    );
    expect(document.activeElement).toBe(confirm);
    await act(async () =>
        document.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Tab",
                shiftKey: true,
                bubbles: true,
                cancelable: true,
            }),
        ),
    );
    expect(document.activeElement).toBe(cancel);
    const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => trigger.focus());
    expect(document.activeElement).toBe(confirm);
    await act(async () => root.unmount());
    expect(document.activeElement).toBe(trigger);
    container.remove();
    trigger.remove();
});

test("web dialog takes focus itself without scrolling the page", async () => {
    // A guided flow's boundary has no control yet when it opens: it focuses
    // the dialog, an overlay laid out in the viewport. A page even 1px taller
    // than the viewport would scroll to show it, shifting the host under the
    // spotlight.
    const focus = jest.spyOn(HTMLElement.prototype, "focus");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            <ModalFocusBoundary pointerEvents="box-none">
                <div />
            </ModalFocusBoundary>,
        ),
    );
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    expect(document.activeElement).toBe(dialog);
    // Tab with no control keeps focus on the dialog, again without a scroll;
    // so does focus that escapes it.
    const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(tab);
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement).toBe(dialog);
    const dialogFocuses = focus.mock.contexts.flatMap((context, index) =>
        context === dialog ? [focus.mock.calls[index]] : [],
    );
    expect(dialogFocuses.length).toBeGreaterThanOrEqual(3);
    for (const args of dialogFocuses)
        expect(args).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
    await act(async () => root.unmount());
    outside.remove();
    container.remove();
});

test("web dialog forwards Escape to its entry policy and stops intercepting input once dismissed", async () => {
    const background = document.createElement("button");
    document.body.appendChild(background);
    const backgroundPresses: string[] = [];
    background.addEventListener("click", () => backgroundPresses.push("bg"));
    background.focus();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const requests: string[] = [];
    await act(async () =>
        root.render(
            <ModalFocusBoundary
                initialFocusTestID="cancel"
                restoreFocus={() => background.focus()}
                onRequestClose={() => requests.push("escape")}
            >
                <button data-testid="cancel">Cancel</button>
            </ModalFocusBoundary>,
        ),
    );
    const escape = () =>
        new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
        });
    const open = escape();
    document.dispatchEvent(open);
    expect(open.defaultPrevented).toBe(true);
    expect(requests).toEqual(["escape"]);

    // Dismissal: the boundary unmounts with its portal content; afterwards
    // Escape, Tab and focus are no longer captured and clicks reach the page.
    await act(async () => root.unmount());
    expect(document.activeElement).toBe(background);
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
    const closed = escape();
    document.dispatchEvent(closed);
    expect(closed.defaultPrevented).toBe(false);
    expect(requests).toEqual(["escape"]);
    const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    const other = document.createElement("input");
    document.body.appendChild(other);
    other.focus();
    expect(document.activeElement).toBe(other);
    background.click();
    expect(backgroundPresses).toEqual(["bg"]);
    other.remove();
    container.remove();
    background.remove();
});

test("web segmented control renders real grouped radios with selected and disabled states", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const changes: string[] = [];
    await act(async () =>
        root.render(
            <SegmentedControl
                label="Period"
                options={[
                    { value: "first", label: "First" },
                    { value: "second", label: "Second" },
                    { value: "third", label: "Third", disabled: true },
                ]}
                value="first"
                onChange={(value) => changes.push(value)}
            />,
        ),
    );
    const radios = container.querySelectorAll("input");
    expect(
        container
            .querySelector('[role="radiogroup"]')
            ?.getAttribute("aria-label"),
    ).toBe("Period");
    expect(radios[0].type).toBe("radio");
    expect(radios[0].checked).toBe(true);
    expect(radios[1].name).toBe(radios[0].name);
    expect(radios[2].disabled).toBe(true);
    await act(async () => {
        radios[1].click();
        radios[2].click();
    });
    expect(changes).toEqual(["second"]);
    await act(async () => {
        radios[0].focus();
        radios[0].dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "ArrowLeft",
                bubbles: true,
                cancelable: true,
            }),
        );
    });
    expect(document.activeElement).toBe(radios[1]);
    expect(changes).toEqual(["second", "second"]);
    await act(async () =>
        radios[1].dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "ArrowRight",
                bubbles: true,
                cancelable: true,
            }),
        ),
    );
    expect(document.activeElement).toBe(radios[0]);
    expect(changes).toEqual(["second", "second", "first"]);
    await act(async () => root.unmount());
    container.remove();
});

test("an inactive web dialog (entry under a pushed one) traps nothing and keeps focus when it is active again", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const restores: string[] = [];
    const requests: string[] = [];
    const render = (active: boolean) =>
        root.render(
            <>
                <ModalFocusBoundary
                    active={active}
                    restoreFocus={() => restores.push("below")}
                    onRequestClose={() => requests.push("below")}
                >
                    <button data-testid="first">First</button>
                    <button data-testid="name">Name</button>
                </ModalFocusBoundary>
                {active ? null : <button data-testid="editor">Editor</button>}
            </>,
        );
    await act(async () => render(true));
    const [first, name] = container.querySelectorAll("button");
    expect(document.activeElement).toBe(first);
    await act(async () => name.focus());
    // Pushed over: inactive, no Escape, no focus trap, no restore.
    await act(async () => render(false));
    const editor = container.querySelector<HTMLButtonElement>(
        '[data-testid="editor"]',
    );
    await act(async () => editor?.focus());
    expect(document.activeElement).toBe(editor);
    const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(escape);
    expect(requests).toEqual([]);
    expect(restores).toEqual([]);
    // Active again with focus already inside: focus is kept, not reset.
    await act(async () => name.focus());
    await act(async () => render(true));
    expect(document.activeElement).toBe(name);
    expect(restores).toEqual([]);
    await act(async () => root.unmount());
    expect(restores).toEqual(["below"]);
    container.remove();
});
