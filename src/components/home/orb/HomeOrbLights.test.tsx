import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import { HomeOrbs } from "@/src/components/home/orb/HomeOrbs";
import { resolveHomeOrbs } from "@/src/components/home/orb/homeOrbSemantics";
import i18nService from "@/src/i18n/i18n";

// The light clock is one Reanimated frame callback per scene; record what
// the scene asks of it.
const mockSetActive = jest.fn();
const mockFrameCallbacks: unknown[] = [];
jest.mock("react-native-reanimated", () => {
    const actual = jest.requireActual("react-native-reanimated");
    return {
        __esModule: true,
        ...actual,
        default: actual.default,
        useFrameCallback: (callback: unknown) => {
            mockFrameCallbacks.push(callback);
            return mockFrameClock;
        },
    };
});
const mockFrameClock = {
    setActive: (active: boolean) => mockSetActive(active),
    isActive: false,
    callbackId: 1,
};

let mockReducedMotion = false;
jest.mock("@/src/hooks", () => ({
    ...jest.requireActual("@/src/hooks"),
    useReducedMotionPreference: () => mockReducedMotion,
    useAppIsActive: () => true,
}));

beforeAll(() => i18nService.initI18n());

const ENV_KEYS = [
    "EXPO_PUBLIC_E2E",
    "EXPO_PUBLIC_E2E_REDUCED_MOTION",
    "EXPO_PUBLIC_PERF",
] as const;
const savedEnv = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
);

afterEach(() => {
    mockSetActive.mockClear();
    mockFrameCallbacks.length = 0;
    mockReducedMotion = false;
    for (const key of ENV_KEYS) {
        if (savedEnv[key] === undefined) delete process.env[key];
        else process.env[key] = savedEnv[key];
    }
});

const storage = {
    getItem: async () => "current",
    setItem: async () => {},
};

function liveScene(client: QueryClient, frozen: boolean) {
    return (
        <QueryClientProvider client={client}>
            <AppAppearanceProvider storage={storage}>
                <HomeOrbs
                    orbs={resolveHomeOrbs({
                        thisDevice: {
                            live: true,
                            publicConnected: 4,
                            personalConnected: 1,
                        },
                        cloud: null,
                    })}
                    width={360}
                    frozen={frozen}
                    layer="scene"
                    onFocusStation={() => {}}
                />
            </AppAppearanceProvider>
        </QueryClientProvider>
    );
}

async function mountLive({ frozen = false } = {}) {
    const client = new QueryClient();
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(liveScene(client, frozen));
    });
    if (!renderer) throw new Error("did not mount");
    return { renderer, client };
}

function lightCount(renderer: ReactTestRenderer): number {
    return new Set(
        renderer.root
            .findAll(
                (node) =>
                    typeof node.props.testID === "string" &&
                    /-light-\d+$/.test(node.props.testID),
            )
            .map((node) => node.props.testID),
    ).size;
}

const clockStarted = () =>
    mockSetActive.mock.calls.some(([active]) => active === true);

test("lights fly: the light clock runs while Home shows them", async () => {
    const { renderer } = await mountLive();
    expect(lightCount(renderer)).toBe(5 + 1);
    expect(clockStarted()).toBe(true);
    await act(async () => renderer.unmount());
});

test("Reduce Motion (as 2.5): the same lights stay, static — the clock never runs", async () => {
    mockReducedMotion = true;
    const { renderer } = await mountLive();
    expect(lightCount(renderer)).toBe(5 + 1);
    expect(clockStarted()).toBe(false);
    await act(async () => renderer.unmount());
});

test("the Android mock E2E reduced-motion flag also stills the lights, except in perf builds", async () => {
    process.env.EXPO_PUBLIC_E2E = "1";
    process.env.EXPO_PUBLIC_E2E_REDUCED_MOTION = "1";
    const { renderer: still } = await mountLive();
    expect(lightCount(still)).toBe(5 + 1);
    expect(clockStarted()).toBe(false);
    await act(async () => still.unmount());

    mockSetActive.mockClear();
    process.env.EXPO_PUBLIC_PERF = "1";
    const { renderer: perf } = await mountLive();
    expect(clockStarted()).toBe(true);
    await act(async () => perf.unmount());
});

test("lab stills pin the clock (deterministic screenshots)", async () => {
    const { renderer } = await mountLive({ frozen: true });
    expect(lightCount(renderer)).toBe(5 + 1);
    expect(clockStarted()).toBe(false);
    await act(async () => renderer.unmount());
});

test("the frame callback keeps its identity across re-renders (no re-registration)", async () => {
    const { renderer, client } = await mountLive();
    const first = mockFrameCallbacks.length;
    expect(first).toBeGreaterThan(0);
    // Home resolves fresh orb objects on every render.
    for (let i = 0; i < 3; i++)
        await act(async () => renderer.update(liveScene(client, false)));
    expect(mockFrameCallbacks.length).toBeGreaterThan(first);
    expect(new Set(mockFrameCallbacks).size).toBe(1);
    await act(async () => renderer.unmount());
});
