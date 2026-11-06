import React from "react";
import {
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
} from "react-native";

import { STATION_CARD_HEIGHT_MS } from "@/src/components/home/StationCard";
import {
    type HomeOrbFocusTarget,
    type HomeStationCardId,
} from "@/src/components/home/orb/homeOrbSemantics";
import { useReducedMotionPreference } from "@/src/hooks";

/** How long a focused PERSONAL tile stays outlined. */
export const STATION_CARD_EMPHASIS_MS = 2400;
const SCROLL_MARGIN = 12;

type MeasureInWindowCallback = (
    x: number,
    y: number,
    width: number,
    height: number,
) => void;

interface Measurable {
    measureInWindow: (callback: MeasureInWindowCallback) => void;
}

interface Box {
    readonly y: number;
    readonly height: number;
}

/**
 * Smallest scroll offset change that shows the whole card (its top wins when
 * it is taller than the visible area), like `scrollIntoView({block: "nearest"})`.
 * `visibleHeight` excludes the Home cards/nav floating over the scroll view.
 */
export function resolveCardScrollOffset({
    cardTop,
    cardHeight,
    scrollY,
    visibleHeight,
}: {
    readonly cardTop: number;
    readonly cardHeight: number;
    readonly scrollY: number;
    readonly visibleHeight: number;
}): number {
    let target = scrollY;
    const cardBottom = cardTop + cardHeight;
    if (cardBottom + SCROLL_MARGIN > scrollY + visibleHeight)
        target = cardBottom + SCROLL_MARGIN - visibleHeight;
    if (cardTop - SCROLL_MARGIN < target) target = cardTop - SCROLL_MARGIN;
    return Math.max(0, target);
}

/**
 * Scroll offset that puts the card's bottom `SCROLL_MARGIN` above the bottom
 * of the visible area (its top wins when it is taller than that area), as
 * far as offset 0 allows: the Home tour's This Device step, whose callout
 * goes above the card. The scroll view clamps offsets past its end.
 */
export function resolveCardEndScrollOffset({
    cardTop,
    cardHeight,
    visibleHeight,
}: {
    readonly cardTop: number;
    readonly cardHeight: number;
    readonly visibleHeight: number;
}): number {
    const bottomAligned = cardTop + cardHeight + SCROLL_MARGIN - visibleHeight;
    return Math.max(0, Math.min(bottomAligned, cardTop - SCROLL_MARGIN));
}

/**
 * Orb tap → station card focus: opens the card through the single-open card
 * state (closing the others), outlines an emphasised tile for a moment and,
 * once the 250 ms disclosure has settled, scrolls Home just enough to show it.
 */
export function useStationCardFocus({
    open,
    scrollRef,
    obscuredBottom,
}: {
    readonly open: (id: HomeStationCardId) => void;
    readonly scrollRef: React.RefObject<{
        scrollTo: (options: { y: number; animated?: boolean }) => void;
        /** The scroll view's frame on screen (`reveal` follows the card). */
        measureInWindow?: (callback: MeasureInWindowCallback) => void;
    } | null>;
    /** Height of the floating Home cards/nav region over the scroll view. */
    readonly obscuredBottom: number;
}) {
    const reducedMotion = useReducedMotionPreference();
    const cards = React.useRef(new Map<string, Box>());
    const containerY = React.useRef(0);
    const scrollY = React.useRef(0);
    const viewportHeight = React.useRef(0);
    const obscured = React.useRef(obscuredBottom);
    obscured.current = obscuredBottom;
    const [emphasis, setEmphasis] = React.useState<HomeOrbFocusTarget | null>(
        null,
    );
    const timers = React.useRef<ReturnType<typeof setTimeout>[]>([]);
    React.useEffect(
        () => () => timers.current.forEach((timer) => clearTimeout(timer)),
        [],
    );
    const later = (run: () => void, ms: number) => {
        const timer = setTimeout(() => {
            timers.current = timers.current.filter((each) => each !== timer);
            run();
        }, ms);
        timers.current.push(timer);
    };

    const scrollTo = (target: number) => {
        if (Math.abs(target - scrollY.current) < 1) return;
        scrollRef.current?.scrollTo({ y: target, animated: !reducedMotion });
    };

    const scrollToCard = (id: HomeStationCardId) => {
        const box = cards.current.get(id);
        if (!box || viewportHeight.current <= 0) return;
        scrollTo(
            resolveCardScrollOffset({
                cardTop: containerY.current + box.y,
                cardHeight: box.height,
                scrollY: scrollY.current,
                visibleHeight: viewportHeight.current - obscured.current,
            }),
        );
    };

    // The Home tour's This Device step: the revealed card stays at the
    // bottom of the screen while the step shows, even when something above
    // it in the feed appears or grows (the Personal Pairing card once the
    // station runs). Its position is measured on screen each time: on web a
    // layout event only reports a change of size, so a card pushed down
    // keeps its old offset in `cards`.
    const revealing = React.useRef<{
        card: HomeStationCardId;
        bottomInset: number;
    } | null>(null);
    const cardViews = React.useRef(new Map<string, Measurable | null>());
    const cardRefs = React.useRef(
        new Map<string, (view: Measurable | null) => void>(),
    );
    const followReveal = () => {
        const current = revealing.current;
        if (!current || viewportHeight.current <= 0) return;
        const scrollTarget = (cardTop: number, cardHeight: number) =>
            resolveCardEndScrollOffset({
                cardTop,
                cardHeight,
                visibleHeight: viewportHeight.current - current.bottomInset,
            });
        const view = cardViews.current.get(current.card);
        const scrollView = scrollRef.current;
        if (!view || !scrollView?.measureInWindow) {
            const box = cards.current.get(current.card);
            if (box)
                scrollTo(scrollTarget(containerY.current + box.y, box.height));
            return;
        }
        scrollView.measureInWindow((_x, scrollViewTop) => {
            view.measureInWindow((_cardX, cardY, _width, cardHeight) => {
                if (revealing.current !== current || !(cardHeight > 0)) return;
                const cardTop = scrollY.current + cardY - scrollViewTop;
                scrollTo(scrollTarget(cardTop, cardHeight));
            });
        });
    };

    // After the disclosure settles, late layout passes of the focused card
    // (content measured after mount) re-run the scroll for a short window.
    const pending = React.useRef<{
        card: HomeStationCardId;
        settled: boolean;
        until: number;
    } | null>(null);

    const cancel = React.useCallback(() => {
        timers.current.forEach((timer) => clearTimeout(timer));
        timers.current = [];
        pending.current = null;
        revealing.current = null;
        setEmphasis(null);
    }, []);
    const endReveal = React.useCallback(() => {
        revealing.current = null;
    }, []);

    const focus = (target: HomeOrbFocusTarget) => {
        revealing.current = null;
        open(target.card);
        timers.current.forEach((timer) => clearTimeout(timer));
        timers.current = [];
        setEmphasis(target.emphasis ? target : null);
        if (target.emphasis)
            later(() => setEmphasis(null), STATION_CARD_EMPHASIS_MS);
        const settleMs = reducedMotion ? 50 : STATION_CARD_HEIGHT_MS + 50;
        pending.current = {
            card: target.card,
            settled: false,
            until: Date.now() + settleMs + 1000,
        };
        later(() => {
            if (pending.current?.card === target.card)
                pending.current = { ...pending.current, settled: true };
            scrollToCard(target.card);
        }, settleMs);
    };

    return {
        focus,
        /**
         * Drops a focus still in progress: its pending scroll and its
         * outline. Stable across renders.
         */
        cancel,
        /**
         * Scrolls the card's bottom down to the bottom of the scroll view,
         * just above `bottomInset` (the safe area's; the floating nav
         * doesn't count, it is hidden then), as far as the content allows,
         * without opening or emphasising it, and keeps it there through
         * later layout changes until `endReveal()`: the Home tour's This
         * Device step, whose callout goes above the card.
         */
        reveal: (card: HomeStationCardId, bottomInset: number) => {
            revealing.current = { card, bottomInset };
            followReveal();
        },
        /** Stops following the revealed card. Stable across renders. */
        endReveal,
        /**
         * The card's view (the one `onCardLayout` is on), measured on
         * screen while `reveal` follows it. Stable per card.
         */
        cardRef: (id: HomeStationCardId) => {
            let ref = cardRefs.current.get(id);
            if (!ref) {
                ref = (view: Measurable | null) => {
                    cardViews.current.set(id, view);
                };
                cardRefs.current.set(id, ref);
            }
            return ref;
        },
        /** `emphasis` for the given card while it is outlined, else null. */
        emphasisFor: (card: HomeStationCardId) =>
            emphasis?.card === card ? emphasis.emphasis : null,
        onCardLayout: (id: HomeStationCardId) => (event: LayoutChangeEvent) => {
            const { y, height } = event.nativeEvent.layout;
            cards.current.set(id, { y, height });
            if (revealing.current) followReveal();
            const waiting = pending.current;
            if (waiting?.card !== id || !waiting.settled) return;
            if (Date.now() > waiting.until) pending.current = null;
            else scrollToCard(id);
        },
        onCardsLayout: (event: LayoutChangeEvent) => {
            containerY.current = event.nativeEvent.layout.y;
            if (revealing.current) followReveal();
        },
        onScrollViewLayout: (event: LayoutChangeEvent) => {
            viewportHeight.current = event.nativeEvent.layout.height;
        },
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            scrollY.current = event.nativeEvent.contentOffset.y;
        },
    };
}
