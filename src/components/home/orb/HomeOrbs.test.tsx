import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import { HomeOrbs } from "@/src/components/home/orb/HomeOrbs";
import {
    type HomeOrbFocusTarget,
    resolveHomeOrbs,
} from "@/src/components/home/orb/homeOrbSemantics";
import i18nService from "@/src/i18n/i18n";

beforeAll(() => i18nService.initI18n());

const storage = {
    getItem: async () => "current",
    setItem: async () => {},
};

async function mount(
    orbs: ReturnType<typeof resolveHomeOrbs>,
    onFocusStation: (target: HomeOrbFocusTarget) => void,
    layer?: "both" | "scene" | "targets",
    onTurnOn?: () => void,
) {
    const client = new QueryClient();
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <AppAppearanceProvider storage={storage}>
                    <HomeOrbs
                        orbs={orbs}
                        width={360}
                        frozen
                        layer={layer}
                        onFocusStation={onFocusStation}
                        onTurnOn={onTurnOn}
                    />
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

const buttons = (renderer: ReactTestRenderer) => {
    const seen = new Set<string>();
    return renderer.root
        .findAll(
            (node) =>
                node.props.accessibilityRole === "button" &&
                typeof node.props.onPress === "function",
        )
        .filter((node) => {
            if (seen.has(node.props.testID)) return false;
            seen.add(node.props.testID);
            return true;
        })
        .map((node) => ({
            testID: node.props.testID as string,
            role: node.props.accessibilityRole as string,
            label: node.props.accessibilityLabel as string,
            press: node.props.onPress as () => void,
        }));
};

test("each station orb is a labelled button that focuses its card, never a toggle or modal", async () => {
    const focused: HomeOrbFocusTarget[] = [];
    const renderer = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: 2,
                personalConnected: 1,
            },
            cloud: { live: true, publicConnected: 5, personalConnected: 4 },
        }),
        (target) => focused.push(target),
    );
    const found = buttons(renderer);
    expect(found.map((button) => button.testID)).toEqual([
        "orb-primary",
        "home-orb-left",
        "home-orb-pool",
    ]);
    expect(found.every((button) => button.role === "button")).toBe(true);
    expect(found[0].label).toBe(
        "This Device station, live, 3 connected. Shows its card.",
    );
    expect(found[1].label).toBe(
        "Cloud station, live, 9 connected. Shows its card.",
    );
    // Cloud carries more personal peers (4 vs 1), so the pool shows Cloud.
    expect(found[2].label).toBe(
        "Personal sharing, live, 5 personal connected. Shows the Cloud card.",
    );
    await act(async () => found.forEach((button) => button.press()));
    expect(focused).toEqual([
        { card: "this-device", emphasis: null },
        { card: "cloud", emphasis: null },
        { card: "cloud", emphasis: "personal" },
    ]);
    // No “Tap to Turn On” hint is rendered anywhere.
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Tap to Turn On");
    await act(async () => renderer.unmount());
});

test("off station orbs announce off; peer marks only render for connected peers", async () => {
    const renderer = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: false,
                publicConnected: 0,
                personalConnected: 0,
            },
            cloud: null,
        }),
        () => {},
    );
    const found = buttons(renderer);
    expect(found.map((button) => button.testID)).toEqual([
        "orb-primary",
        "home-orb-pool",
    ]);
    expect(found[0].label).toBe(
        "This Device station, off, 0 connected. Shows its card.",
    );
    expect(
        renderer.root.findAll(
            (node) =>
                typeof node.props.testID === "string" &&
                node.props.testID.endsWith("-marks"),
        ),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
});

test("decorative orbs (no station on this platform) are not buttons", async () => {
    const renderer = await mount(
        resolveHomeOrbs({ thisDevice: null, cloud: null }),
        () => {},
    );
    expect(buttons(renderer)).toHaveLength(0);
    expect(
        renderer.root.findAll(
            (node) =>
                node.props.testID === "orb-primary" &&
                node.props.accessible === false,
        ).length,
    ).toBeGreaterThan(0);
    await act(async () => renderer.unmount());
});

test("the scene layer only paints (no buttons); the targets layer holds the labelled orb buttons", async () => {
    const orbs = resolveHomeOrbs({
        thisDevice: { live: true, publicConnected: 2, personalConnected: 1 },
        cloud: null,
    });
    const scene = await mount(orbs, () => {}, "scene");
    expect(buttons(scene)).toHaveLength(0);
    const sceneStage = scene.root.findAll(
        (node) =>
            node.props.testID === "home-orbs" && typeof node.type === "string",
    )[0];
    expect(sceneStage.props.pointerEvents).toBe("none");
    expect(
        scene.root.findAll((node) => node.props.testID === "orb-primary"),
    ).toHaveLength(0);
    await act(async () => scene.unmount());

    const focused: HomeOrbFocusTarget[] = [];
    const targets = await mount(
        orbs,
        (target) => focused.push(target),
        "targets",
    );
    const found = buttons(targets);
    expect(found.map((button) => button.testID)).toEqual([
        "orb-primary",
        "home-orb-pool",
    ]);
    // Targets carry no orb paint (the fixed scene draws it).
    expect(
        targets.root.findAll(
            (node) =>
                node.props.testID === "home-orbs" ||
                (typeof node.props.testID === "string" &&
                    node.props.testID.endsWith("-marks")),
        ),
    ).toHaveLength(0);
    await act(async () => found[0].press());
    expect(focused).toEqual([{ card: "this-device", emphasis: null }]);
    await act(async () => targets.unmount());
});

test("while This Device is off the main orb turns the station on; live it focuses its card", async () => {
    const focused: HomeOrbFocusTarget[] = [];
    const turnOn = jest.fn();
    const off = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: false,
                publicConnected: 0,
                personalConnected: 0,
            },
            cloud: null,
        }),
        (target) => focused.push(target),
        undefined,
        turnOn,
    );
    const [primary, pool] = buttons(off);
    expect(primary.testID).toBe("orb-primary");
    expect(primary.label).toBe("This Device station, off. Tap to turn on.");
    await act(async () => primary.press());
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(focused).toEqual([]);
    // The pool orb keeps focusing This Device's card.
    await act(async () => pool.press());
    expect(focused).toEqual([{ card: "this-device", emphasis: "personal" }]);
    await act(async () => off.unmount());

    const live = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: 1,
                personalConnected: 0,
            },
            cloud: null,
        }),
        (target) => focused.push(target),
        undefined,
        turnOn,
    );
    await act(async () => buttons(live)[0].press());
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(focused.at(-1)).toEqual({ card: "this-device", emphasis: null });
    await act(async () => live.unmount());
});
