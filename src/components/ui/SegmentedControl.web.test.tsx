/** @jest-environment jsdom */
import { type ReactNode, act } from "react";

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

function setReducedMotion(matches: boolean) {
    window.matchMedia = ((query: string) => ({
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
}

function Pair({ value, size }: { value: "a" | "b"; size?: "small" }) {
    return (
        <SegmentedControl
            testID="station"
            label="Station"
            size={size}
            options={[
                { value: "a", label: "This Device", testID: "station-a" },
                { value: "b", label: "Cloud", testID: "station-b" },
            ]}
            value={value}
            onChange={() => {}}
        />
    );
}

afterEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
});

test("many instances share exactly one stylesheet", async () => {
    setReducedMotion(false);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            <>
                <Pair value="a" />
                <Pair value="b" />
                <Pair value="a" size="small" />
            </>,
        ),
    );
    expect(container.querySelectorAll("style")).toHaveLength(0);
    expect(
        document.querySelectorAll("#conduit-segmented-control-style"),
    ).toHaveLength(1);
    await act(async () => root.unmount());
    const again = createRoot(container);
    await act(async () => again.render(<Pair value="a" />));
    expect(
        document.querySelectorAll("#conduit-segmented-control-style"),
    ).toHaveLength(1);
    await act(async () => again.unmount());
});

test("thumb follows selection with a 200ms slide, none with reduced motion", async () => {
    setReducedMotion(false);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<Pair value="b" />));
    const thumb = () =>
        container.querySelector<HTMLElement>('[data-testid="station-thumb"]')!;
    expect(thumb().style.transform).toBe("translateX(100%)");
    expect(thumb().style.transition).toContain("200ms");
    expect(container.querySelector('[data-testid="station-b"]')?.tagName).toBe(
        "INPUT",
    );
    const group = container.querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(group.style.height).toBe("40px");
    expect(group.style.margin).toBe("2px 0px");
    await act(async () => root.unmount());

    setReducedMotion(true);
    const reduced = createRoot(container);
    await act(async () => reduced.render(<Pair value="a" size="small" />));
    expect(thumb().style.transform).toBe("translateX(0%)");
    expect(thumb().style.transition).toBe("none");
    const smallGroup = container.querySelector<HTMLElement>(
        '[role="radiogroup"]',
    )!;
    expect(smallGroup.style.height).toBe("32px");
    expect(smallGroup.style.margin).toBe("6px 0px");
    await act(async () => reduced.unmount());
});
