/** @jest-environment jsdom */
import {
    installNavigationFocusClearance,
    revealFocusAboveNavigation,
} from "@/src/layout/navigationFocusClearance";

/** jsdom has no layout: give elements fixed viewport boxes. */
function box(element: Element, top: number, height: number) {
    element.getBoundingClientRect = () =>
        ({
            top,
            bottom: top + height,
            left: 0,
            right: 390,
            width: 390,
            height,
            x: 0,
            y: top,
        }) as DOMRect;
}

/** Root scroll owner 0–844 whose content pads the 80px nav band. */
function scrollOwner(band = 80) {
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    Object.defineProperty(scroller, "scrollHeight", { value: 2000 });
    Object.defineProperty(scroller, "clientHeight", { value: 844 });
    box(scroller, 0, 844);
    const content = document.createElement("div");
    content.style.paddingBottom = `${band}px`;
    const control = document.createElement("button");
    content.appendChild(control);
    scroller.appendChild(content);
    document.body.appendChild(scroller);
    return { scroller, content, control };
}

beforeEach(() => {
    document.body.innerHTML = "";
    Object.defineProperty(window, "innerHeight", {
        value: 844,
        configurable: true,
    });
});

test("a control focused beneath the nav band scrolls up to clear it", () => {
    const { scroller, control } = scrollOwner();
    // Browser focus scrolling leaves it at the owner's edge (790–844).
    box(control, 790, 54);
    revealFocusAboveNavigation(control);
    // Bottom 844 must end at 844 − 80 = 764.
    expect(scroller.scrollTop).toBe(80);
});

test("controls above the band, in modals, or without a padded owner never scroll", () => {
    const { scroller, control } = scrollOwner();
    box(control, 700, 54);
    revealFocusAboveNavigation(control);
    expect(scroller.scrollTop).toBe(0);

    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    scroller.firstElementChild?.appendChild(modal);
    const inModal = document.createElement("button");
    modal.appendChild(inModal);
    box(inModal, 800, 40);
    revealFocusAboveNavigation(inModal);
    expect(scroller.scrollTop).toBe(0);

    const unpadded = scrollOwner(0);
    box(unpadded.control, 800, 40);
    revealFocusAboveNavigation(unpadded.control);
    expect(unpadded.scroller.scrollTop).toBe(0);
});

test("a tall control keeps its top inside the owner", () => {
    const { scroller, control } = scrollOwner();
    box(control, 100, 800);
    revealFocusAboveNavigation(control);
    expect(scroller.scrollTop).toBe(100);
});

test("the installed listener reveals on focus and uninstalls", () => {
    const { scroller, control } = scrollOwner();
    box(control, 790, 54);
    const uninstall = installNavigationFocusClearance(document);
    control.focus();
    expect(scroller.scrollTop).toBe(80);
    control.blur();
    scroller.scrollTop = 0;
    uninstall();
    control.focus();
    expect(scroller.scrollTop).toBe(0);
});
