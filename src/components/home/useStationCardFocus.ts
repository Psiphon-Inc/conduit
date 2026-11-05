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

    const scrollToCard = (
        id: HomeStationCardId,
        align: "nearest" | "start" = "nearest",
    ) => {
        const box = cards.current.get(id);
        if (!box || viewportHeight.current <= 0) return;
        const cardTop = containerY.current + box.y;
        const target =
            align === "start"
                ? Math.max(0, cardTop - SCROLL_MARGIN)
                : resolveCardScrollOffset({
                      cardTop,
                      cardHeight: box.height,
                      scrollY: scrollY.current,
                      visibleHeight: viewportHeight.current - obscured.current,
                  });
        if (Math.abs(target - scrollY.current) < 1) return;
        scrollRef.current?.scrollTo({ y: target, animated: !reducedMotion });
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
        setEmphasis(null);
    }, []);

    const focus = (target: HomeOrbFocusTarget) => {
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
         * Scrolls the card's top to the top of the feed (as far as the
         * content allows), without opening or emphasising it: the Home
         * tour's This Device step, whose callout then goes below it.
         */
        reveal: (card: HomeStationCardId) => scrollToCard(card, "start"),
        /** `emphasis` for the given card while it is outlined, else null. */
        emphasisFor: (card: HomeStationCardId) =>
            emphasis?.card === card ? emphasis.emphasis : null,
        onCardLayout: (id: HomeStationCardId) => (event: LayoutChangeEvent) => {
            const { y, height } = event.nativeEvent.layout;
            cards.current.set(id, { y, height });
            const waiting = pending.current;
            if (waiting?.card !== id || !waiting.settled) return;
            if (Date.now() > waiting.until) pending.current = null;
            else scrollToCard(id);
        },
        onCardsLayout: (event: LayoutChangeEvent) => {
            containerY.current = event.nativeEvent.layout.y;
        },
        onScrollViewLayout: (event: LayoutChangeEvent) => {
            viewportHeight.current = event.nativeEvent.layout.height;
        },
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            scrollY.current = event.nativeEvent.contentOffset.y;
        },
    };
}
