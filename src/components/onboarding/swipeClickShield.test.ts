/** @jest-environment jsdom */
import { installSwipeClickShield } from "@/src/components/onboarding/swipeClickShield";

/**
 * A pager element with two buttons, Accept and Policy. Presses are counted
 * the way React Native Web delivers them: from `click` events bubbling to
 * React's root listener (the document here).
 */
function setUp() {
    const pager = document.createElement("div");
    const accept = document.createElement("div");
    const policy = document.createElement("div");
    pager.append(accept, policy);
    document.body.append(pager);
    const presses: string[] = [];
    const onClick = (event: Event) => {
        if (event.target === accept) presses.push("accept");
        if (event.target === policy) presses.push("policy");
    };
    document.addEventListener("click", onClick);
    const cleanup = installSwipeClickShield(pager, 12);
    return {
        accept,
        policy,
        presses,
        teardown: () => {
            cleanup();
            document.removeEventListener("click", onClick);
            pager.remove();
        },
    };
}

/** A pointer event (jsdom has no PointerEvent: a MouseEvent plus its id). */
function pointer(
    target: Element,
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    pointerId: number,
    x: number,
    y = 100,
): void {
    const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
    });
    Object.defineProperty(event, "pointerId", { value: pointerId });
    target.dispatchEvent(event);
}

/**
 * A click: a pointer's (`detail` 1, its `pointerId` unless `noPointerId`,
 * as in browsers where click is a MouseEvent), or a keyboard / assistive
 * technology activation (`detail` 0, no pointer). Returns whether it was
 * cancelled.
 */
function click(
    target: Element,
    { pointerId, detail = 1 }: { pointerId?: number; detail?: number } = {},
): boolean {
    const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail,
    });
    if (pointerId !== undefined)
        Object.defineProperty(event, "pointerId", { value: pointerId });
    target.dispatchEvent(event);
    return event.defaultPrevented;
}

/** A pointer goes down on `target`, moves by `dx`, comes back by `back`. */
function drag(target: Element, pointerId: number, dx: number, back = 0) {
    pointer(target, "pointerdown", pointerId, 100);
    pointer(target, "pointermove", pointerId, 100 + dx);
    pointer(target, "pointermove", pointerId, 100 + dx - back);
    pointer(target, "pointerup", pointerId, 100 + dx - back);
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

let page: ReturnType<typeof setUp>;
beforeEach(() => {
    page = setUp();
});
afterEach(() => page.teardown());

test("a tap presses: no movement, nothing stopped", () => {
    pointer(page.accept, "pointerdown", 1, 100);
    pointer(page.accept, "pointerup", 1, 104);
    expect(click(page.accept, { pointerId: 1 })).toBe(false);
    expect(page.presses).toEqual(["accept"]);
});

test("the click that ends a drag is swallowed, even when it comes back over the button", () => {
    drag(page.accept, 1, -60);
    expect(click(page.accept, { pointerId: 1 })).toBe(true);
    drag(page.accept, 1, -60, 60);
    expect(click(page.accept, { pointerId: 1 })).toBe(true);
    // A click without a pointer id (a MouseEvent click) right after it.
    drag(page.accept, 1, -30);
    expect(click(page.accept)).toBe(true);
    expect(page.presses).toEqual([]);
});

test("a tap straight after a drag presses", () => {
    drag(page.accept, 1, -60);
    click(page.accept, { pointerId: 1 });
    pointer(page.accept, "pointerdown", 1, 100);
    pointer(page.accept, "pointerup", 1, 100);
    expect(click(page.accept, { pointerId: 1 })).toBe(false);
    expect(page.presses).toEqual(["accept"]);
});

test("mixed: down on Accept, drag, assistive technology activates Policy, release on Accept", () => {
    pointer(page.accept, "pointerdown", 1, 100);
    pointer(page.accept, "pointermove", 1, 40);
    // Screen reader activation (no pointer): presses, uses nothing up.
    expect(click(page.policy, { detail: 0 })).toBe(false);
    pointer(page.accept, "pointerup", 1, 40);
    expect(click(page.accept, { pointerId: 1 })).toBe(true);
    expect(page.presses).toEqual(["policy"]);
});

test("keyboard and assistive technology clicks are never blocked, even with a drag's click due", () => {
    drag(page.accept, 1, -60);
    expect(click(page.policy, { detail: 0 })).toBe(false);
    expect(click(page.accept, { detail: 0 })).toBe(false);
    // The drag's own click is still swallowed.
    expect(click(page.accept, { pointerId: 1 })).toBe(true);
    expect(page.presses).toEqual(["policy", "accept"]);
});

test("another pointer's click is not the drag's", () => {
    pointer(page.accept, "pointerdown", 1, 100);
    pointer(page.policy, "pointerdown", 2, 100);
    pointer(page.accept, "pointermove", 1, 30);
    pointer(page.accept, "pointerup", 1, 30);
    pointer(page.policy, "pointerup", 2, 100);
    expect(click(page.policy, { pointerId: 2 })).toBe(false);
    expect(click(page.accept, { pointerId: 1 })).toBe(true);
    expect(page.presses).toEqual(["policy"]);
});

test("the suppression ends with its task: a later click presses", async () => {
    drag(page.accept, 1, -60);
    await nextTask();
    expect(click(page.accept, { pointerId: 1 })).toBe(false);
    expect(page.presses).toEqual(["accept"]);
});

test("a cancelled pointer arms nothing", () => {
    pointer(page.accept, "pointerdown", 1, 100);
    pointer(page.accept, "pointermove", 1, 30);
    pointer(page.accept, "pointercancel", 1, 30);
    pointer(page.accept, "pointerup", 1, 30);
    expect(click(page.accept, { pointerId: 1 })).toBe(false);
});

test("cleanup removes the listeners", () => {
    const pager = document.createElement("div");
    const button = document.createElement("div");
    pager.append(button);
    document.body.append(pager);
    const cleanup = installSwipeClickShield(pager, 12);
    drag(button, 1, -60);
    expect(click(button, { pointerId: 1 })).toBe(true);
    cleanup();
    drag(button, 1, -60);
    expect(click(button, { pointerId: 1 })).toBe(false);
    pager.remove();
});
