import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { useSingleOpenStationCard } from "@/src/components/home/StationCard";
import {
    STATION_CARD_EMPHASIS_MS,
    resolveCardEndScrollOffset,
    resolveCardScrollOffset,
    useStationCardFocus,
} from "@/src/components/home/useStationCardFocus";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("resolveCardScrollOffset", () => {
    test("a fully visible card does not scroll", () => {
        expect(
            resolveCardScrollOffset({
                cardTop: 300,
                cardHeight: 200,
                scrollY: 0,
                visibleHeight: 600,
            }),
        ).toBe(0);
    });

    test("a card below the fold scrolls just enough to show its bottom", () => {
        expect(
            resolveCardScrollOffset({
                cardTop: 400,
                cardHeight: 300,
                scrollY: 0,
                visibleHeight: 600,
            }),
        ).toBe(112);
    });

    test("a card taller than the visible area aligns its top", () => {
        expect(
            resolveCardScrollOffset({
                cardTop: 400,
                cardHeight: 900,
                scrollY: 0,
                visibleHeight: 600,
            }),
        ).toBe(388);
    });

    test("a card above the viewport scrolls back up to it", () => {
        expect(
            resolveCardScrollOffset({
                cardTop: 260,
                cardHeight: 80,
                scrollY: 500,
                visibleHeight: 600,
            }),
        ).toBe(248);
    });
});

describe("resolveCardEndScrollOffset (Home tour step 3)", () => {
    test("puts the card's bottom 12px above the visible area's bottom", () => {
        // 320×568 web lab: the card at 442…714 in a 504px scroll view.
        expect(
            resolveCardEndScrollOffset({
                cardTop: 442,
                cardHeight: 272,
                visibleHeight: 504,
            }),
        ).toBe(222);
    });

    test("stays at the top when the card already ends higher up", () => {
        expect(
            resolveCardEndScrollOffset({
                cardTop: 442,
                cardHeight: 272,
                visibleHeight: 780,
            }),
        ).toBe(0);
    });

    test("a card taller than the visible area aligns its top", () => {
        expect(
            resolveCardEndScrollOffset({
                cardTop: 400,
                cardHeight: 900,
                visibleHeight: 600,
            }),
        ).toBe(388);
    });
});

const layout = (y: number, height: number) =>
    ({ nativeEvent: { layout: { x: 0, y, width: 300, height } } }) as never;
const scroll = (y: number) =>
    ({ nativeEvent: { contentOffset: { x: 0, y } } }) as never;

test("orb focus opens the card, closes the others, emphasises briefly and scrolls it into view", async () => {
    const scrollTo = jest.fn();
    let cards: ReturnType<typeof useSingleOpenStationCard> | undefined;
    let focus: ReturnType<typeof useStationCardFocus> | undefined;
    function Probe() {
        cards = useSingleOpenStationCard(["this-device", "cloud"]);
        focus = useStationCardFocus({
            open: cards.open,
            scrollRef: { current: { scrollTo } },
            obscuredBottom: 200,
        });
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Probe />);
    });
    expect(cards?.openId).toBe("this-device");
    focus?.onScrollViewLayout(layout(0, 800));
    focus?.onCardsLayout(layout(260, 600));
    focus?.onCardLayout("this-device")(layout(0, 70));
    focus?.onCardLayout("cloud")(layout(82, 300));
    focus?.onScroll(scroll(0));

    await act(async () =>
        focus?.focus({ card: "cloud", emphasis: "personal" }),
    );
    expect(cards?.openId).toBe("cloud");
    expect(focus?.emphasisFor("cloud")).toBe("personal");
    expect(focus?.emphasisFor("this-device")).toBeNull();
    await act(async () => jest.advanceTimersByTime(400));
    // Cloud spans 342…642 in content; 600 visible above the Home cards.
    expect(scrollTo).toHaveBeenCalledWith({ y: 54, animated: true });
    await act(async () => jest.advanceTimersByTime(STATION_CARD_EMPHASIS_MS));
    expect(focus?.emphasisFor("cloud")).toBeNull();

    // Focusing an already open card keeps it open (no toggle).
    await act(async () => focus?.focus({ card: "cloud", emphasis: null }));
    expect(cards?.openId).toBe("cloud");
    await act(async () => renderer?.unmount());
});

test("reveal (Home tour step 3) scrolls the card down to just above the safe area's bottom, ignoring the nav", async () => {
    const scrollTo = jest.fn();
    let focus: ReturnType<typeof useStationCardFocus> | undefined;
    function Probe() {
        const cards = useSingleOpenStationCard(["this-device"]);
        focus = useStationCardFocus({
            open: cards.open,
            scrollRef: { current: { scrollTo } },
            obscuredBottom: 200,
        });
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Probe />);
    });
    focus?.onScrollViewLayout(layout(0, 800));
    focus?.onCardsLayout(layout(260, 600));
    focus?.onCardLayout("this-device")(layout(0, 600));
    focus?.onScroll(scroll(0));
    // The card spans 260…860 in content; 800 - 34 visible.
    await act(async () => focus?.reveal("this-device", 34));
    expect(scrollTo).toHaveBeenCalledWith({ y: 106, animated: true });
    await act(async () => renderer?.unmount());
});
