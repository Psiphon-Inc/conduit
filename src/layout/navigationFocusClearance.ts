/**
 * Web keyboard-focus clearance (F3). The floating nav (and Home's pinned
 * cards) overlay the bottom of a root scroll owner, which pads its content
 * by exactly that obscured band (`useNavigationScrollPadding`, Home's card
 * padding). Browsers scroll a newly focused control only to the scroll
 * owner's own edge, i.e. beneath the overlay. This scrolls the nearest
 * vertical scroll owner so the control ends at least that band above the
 * owner's bottom edge (`scroll-padding-bottom` behaviour, without every
 * scroll owner having to style its container). Modals cover the nav and are
 * skipped. Pure DOM; providers retain one shared listener only while a
 * floating nav is mounted (`retainNavigationFocusClearance`).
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

const retained = new Map<
    Document,
    { readonly count: number; readonly release: () => void }
>();

/**
 * Retains the one `focusin` listener on `doc` while any provider with a
 * mounted floating nav needs it: the first retain installs it, further
 * retains only count, and the last release removes it. Returns the release.
 */
export function retainNavigationFocusClearance(doc: Document): () => void {
    const current = retained.get(doc);
    if (current) retained.set(doc, { ...current, count: current.count + 1 });
    else {
        const onFocusIn = (event: FocusEvent) => {
            const target = event.target;
            // Pointer focus is never scrolled; only keyboard-visible focus.
            if (target instanceof Element && focusVisible(target))
                revealFocusAboveNavigation(target);
        };
        doc.addEventListener("focusin", onFocusIn);
        retained.set(doc, {
            count: 1,
            release: () => doc.removeEventListener("focusin", onFocusIn),
        });
    }
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const entry = retained.get(doc);
        if (!entry) return;
        if (entry.count > 1)
            retained.set(doc, { ...entry, count: entry.count - 1 });
        else {
            retained.delete(doc);
            entry.release();
        }
    };
}
