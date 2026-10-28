/**
 * Web keyboard-focus clearance (F3). The floating nav (and Home's pinned
 * cards) overlay the bottom of a root scroll owner, which pads its content
 * by exactly that obscured band (`useNavigationScrollPadding`, Home's card
 * padding). Browsers scroll a newly focused control only to the scroll
 * owner's own edge, i.e. beneath the overlay. This scrolls the nearest
 * vertical scroll owner so the control ends at least that band above the
 * owner's bottom edge (`scroll-padding-bottom` behaviour, without every
 * scroll owner having to style its container). Modals cover the nav and are
 * skipped. Pure DOM; idempotent, so nested providers may each install it.
 */
export function revealFocusAboveNavigation(element: Element): void {
    if (element.closest('[aria-modal="true"]')) return;
    const scroller = verticalScrollOwner(element);
    const content = scroller?.firstElementChild;
    if (!scroller || !content) return;
    const band =
        Number.parseFloat(getComputedStyle(content).paddingBottom) || 0;
    if (band <= 0) return;
    const owner = scroller.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const visibleBottom =
        Math.min(owner.bottom, window.innerHeight || owner.bottom) - band;
    const overflow = rect.bottom - visibleBottom;
    if (overflow <= 0.5) return;
    // Never push the control's top above the owner's top edge.
    const delta = Math.min(overflow, rect.top - owner.top);
    if (delta > 0) scroller.scrollTop += delta;
}

function verticalScrollOwner(element: Element): HTMLElement | null {
    for (
        let node = element.parentElement;
        node && node !== document.documentElement;
        node = node.parentElement
    ) {
        const { overflowY } = getComputedStyle(node);
        if (
            (overflowY === "auto" || overflowY === "scroll") &&
            node.scrollHeight > node.clientHeight
        )
            return node;
    }
    return null;
}

function focusVisible(element: Element): boolean {
    try {
        return element.matches(":focus-visible");
    } catch {
        return true;
    }
}

/** Installs the focus listener on `doc`; returns the uninstaller. */
export function installNavigationFocusClearance(doc: Document): () => void {
    const onFocusIn = (event: FocusEvent) => {
        const target = event.target;
        if (target instanceof Element && focusVisible(target))
            revealFocusAboveNavigation(target);
    };
    doc.addEventListener("focusin", onFocusIn);
    return () => doc.removeEventListener("focusin", onFocusIn);
}
