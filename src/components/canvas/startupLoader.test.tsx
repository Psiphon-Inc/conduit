/*
 * Startup loader route (`src/app/index.tsx`) with `PsiphonConduitLoading`.
 * Lives outside `src/app` because Expo Router treats every file there as a
 * route.
 *
 * Each test reloads the module registry: the route remembers, per JS process,
 * that the loader already ran (warm re-entry must not replay it).
 */
import type { ReactTestRenderer } from "react-test-renderer";

const mockReplace = jest.fn();
const mockSignIn = jest.fn();
const mockApplyMigrations = jest.fn();
let mockReducedMotion = false;
let mockE2EReducedMotion = false;

jest.mock("expo-router", () => ({
    useRouter: () => ({ replace: mockReplace }),
    useRootNavigationState: () => ({ key: "root" }),
}));

jest.mock("expo-image", () => {
    const { createElement } = require("react");
    return {
        Image: (props: Record<string, unknown>) =>
            createElement("ExpoImage", props),
    };
});

jest.mock("react-native-reanimated", () => ({
    __esModule: true,
    ...jest.requireActual("react-native-reanimated"),
    useReducedMotion: () => mockReducedMotion,
}));

jest.mock("@/src/auth/context", () => ({
    useAuthContext: () => ({ signIn: mockSignIn }),
}));

jest.mock("@/src/migrations", () => ({
    applyMigrations: () => mockApplyMigrations(),
}));

jest.mock("@/src/common/e2e", () => ({
    isE2E: () => mockE2EReducedMotion,
    isE2EReducedMotion: () => mockE2EReducedMotion,
}));

jest.mock("@/src/appearance/AppAppearance", () => ({
    useAppAppearance: () => ({ skin: { text: "#111111" } }),
}));

jest.mock("@/src/components/SkyBox", () => ({ SkyBox: () => null }));

jest.mock("@/src/components/SafeAreaView", () => ({
    SafeAreaView: ({ children }: { children: unknown }) => children,
}));

type Harness = {
    renderer: ReactTestRenderer;
    act: (callback: () => unknown) => Promise<void>;
    remount: () => Promise<ReactTestRenderer>;
};

const mounted: ReactTestRenderer[] = [];

async function mountLoader({
    onboarded = true,
}: { onboarded?: boolean } = {}): Promise<Harness> {
    const { createElement } = require("react") as typeof import("react");
    const { act, create } =
        require("react-test-renderer") as typeof import("react-test-renderer");
    // jestSetup maps the package to its CommonJS mock (no `default`).
    const AsyncStorage =
        require("@react-native-async-storage/async-storage") as {
            setItem: (key: string, value: string) => Promise<void>;
        };
    const { ASYNCSTORAGE_HAS_ONBOARDED_KEY } =
        require("@/src/constants") as typeof import("@/src/constants");
    const Index = require("@/src/app/index").default as React.ComponentType;

    if (onboarded) {
        await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "1");
    }

    const run = async (callback: () => unknown) => {
        await act(async () => {
            await callback();
        });
    };
    const render = async () => {
        let renderer: ReactTestRenderer | undefined;
        await run(() => {
            renderer = create(createElement(Index));
        });
        if (!renderer) throw new Error("loader did not mount");
        mounted.push(renderer);
        return renderer;
    };

    return { renderer: await render(), act: run, remount: render };
}

function images(renderer: ReactTestRenderer) {
    return renderer.root.findAll(
        (node) => (node.type as unknown) === "ExpoImage",
    );
}

function image(renderer: ReactTestRenderer, testID: string) {
    const found = images(renderer).find((node) => node.props.testID === testID);
    if (!found) throw new Error(`no image ${testID}`);
    return found;
}

function hasImage(renderer: ReactTestRenderer, testID: string): boolean {
    return images(renderer).some((node) => node.props.testID === testID);
}

function opacityOf(style: unknown): number | undefined {
    const flat = ([] as unknown[]).concat(style).flat(Infinity) as {
        opacity?: number;
    }[];
    return flat.reduce<number | undefined>(
        (value, entry) =>
            entry && typeof entry.opacity === "number" ? entry.opacity : value,
        undefined,
    );
}

async function advance(harness: Harness, ms: number) {
    await harness.act(() => {
        jest.advanceTimersByTime(ms);
    });
}

async function loadImage(harness: Harness, testID: string) {
    await harness.act(() => {
        image(harness.renderer, testID).props.onLoad();
    });
}

beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    mockReplace.mockReset();
    mockReducedMotion = false;
    mockE2EReducedMotion = false;
    const { CURRENT_STORAGE_VERSION } =
        require("@/src/constants") as typeof import("@/src/constants");
    mockApplyMigrations.mockReset().mockResolvedValue(CURRENT_STORAGE_VERSION);
    mockSignIn.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
    const { act } =
        require("react-test-renderer") as typeof import("react-test-renderer");
    for (const renderer of mounted.splice(0)) {
        act(() => renderer.unmount());
    }
    jest.useRealTimers();
});

// Each test resets modules and re-requires the startup route, so the first one
// pays the cold import; allow for that on a loaded machine.
jest.setTimeout(20_000);

describe("startup loader", () => {
    it("plays the play-once wordmark and holds it 2000 ms from onLoad before fading to Home", async () => {
        const harness = await mountLoader();
        // Startup work already finished; only the minimum display remains.
        expect(mockSignIn).toHaveBeenCalledTimes(1);
        expect(
            image(harness.renderer, "startup-loader-animation").props.source,
        ).toBeTruthy();

        // The clock has not started until the image is on screen.
        await advance(harness, 2400);
        expect(mockReplace).not.toHaveBeenCalled();

        await loadImage(harness, "startup-loader-animation");
        await advance(harness, 1999);
        expect(mockReplace).not.toHaveBeenCalled();

        // 2000 ms reached: 300 ms fade, then the route replaces.
        await advance(harness, 1);
        await advance(harness, 299);
        expect(mockReplace).not.toHaveBeenCalled();
        await advance(harness, 1);
        expect(mockReplace).toHaveBeenCalledTimes(1);
        expect(mockReplace).toHaveBeenCalledWith("/(app)");
    });

    it("routes a first run to onboarding", async () => {
        const harness = await mountLoader({ onboarded: false });
        await loadImage(harness, "startup-loader-animation");
        await advance(harness, 2000);
        await advance(harness, 300);
        expect(mockReplace).toHaveBeenCalledWith("/(app)/onboarding");
    });

    it("holds the final frame, never replaying, while slow startup finishes", async () => {
        let finishSignIn: () => void = () => {};
        mockSignIn.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    finishSignIn = resolve;
                }),
        );
        const harness = await mountLoader();
        await loadImage(harness, "startup-loader-animation");

        // Mid-hold the play-once GIF is swapped for the identical final frame.
        await advance(harness, 1899);
        expect(hasImage(harness.renderer, "startup-loader-animation")).toBe(
            true,
        );
        await advance(harness, 1);
        expect(hasImage(harness.renderer, "startup-loader-animation")).toBe(
            false,
        );
        expect(
            opacityOf(
                image(harness.renderer, "startup-loader-final-frame").props
                    .style,
            ),
        ).toBe(1);

        await advance(harness, 10_000);
        expect(mockReplace).not.toHaveBeenCalled();
        expect(hasImage(harness.renderer, "startup-loader-animation")).toBe(
            false,
        );

        await harness.act(() => finishSignIn());
        await advance(harness, 300);
        expect(mockReplace).toHaveBeenCalledWith("/(app)");
    });

    it("shows a startup error under the held logo and stays put", async () => {
        mockSignIn.mockResolvedValue(new Error("sign in exploded"));
        const consoleError = jest
            .spyOn(console, "error")
            .mockImplementation(() => {});
        const harness = await mountLoader();
        await loadImage(harness, "startup-loader-animation");
        await advance(harness, 5000);

        const error = harness.renderer.root.findByProps({
            testID: "startup-error",
        });
        expect(error.props.children).toContain("sign in exploded");
        expect(hasImage(harness.renderer, "startup-loader-final-frame")).toBe(
            true,
        );
        expect(mockReplace).not.toHaveBeenCalled();
        consoleError.mockRestore();
    });

    it("uses the static final frame and an 800 ms minimum with Reduce Motion", async () => {
        mockReducedMotion = true;
        const harness = await mountLoader();
        expect(hasImage(harness.renderer, "startup-loader-animation")).toBe(
            false,
        );
        expect(
            opacityOf(
                image(harness.renderer, "startup-loader-final-frame").props
                    .style,
            ),
        ).toBe(1);

        await loadImage(harness, "startup-loader-final-frame");
        await advance(harness, 799);
        expect(mockReplace).not.toHaveBeenCalled();
        // No fade-out with Reduce Motion: the route replaces at once.
        await advance(harness, 1);
        expect(mockReplace).toHaveBeenCalledWith("/(app)");
    });

    it("uses the static frame and no minimum in the mock E2E build", async () => {
        mockE2EReducedMotion = true;
        const harness = await mountLoader();
        expect(hasImage(harness.renderer, "startup-loader-animation")).toBe(
            false,
        );
        // Startup finished during mount; no image load or timer needed.
        expect(mockReplace).toHaveBeenCalledWith("/(app)");
    });

    it("still proceeds 2500 ms after mount when the wordmark never loads", async () => {
        const harness = await mountLoader();
        await advance(harness, 2499);
        expect(mockReplace).not.toHaveBeenCalled();
        await advance(harness, 1);
        await advance(harness, 300);
        expect(mockReplace).toHaveBeenCalledWith("/(app)");
    });

    it("does not replay the loader when the route remounts in the same process", async () => {
        const harness = await mountLoader();
        await loadImage(harness, "startup-loader-animation");
        await advance(harness, 2000);
        await advance(harness, 300);
        expect(mockReplace).toHaveBeenCalledTimes(1);

        const again = await harness.remount();
        expect(hasImage(again, "startup-loader-animation")).toBe(false);
        expect(mockReplace).toHaveBeenCalledTimes(2);
    });

    it("sizes the wordmark to the window width minus 52 px each side, capped at the 600 column", async () => {
        const { Dimensions } =
            require("react-native") as typeof import("react-native");
        const width = Dimensions.get("window").width;
        const harness = await mountLoader();
        const box = harness.renderer.root.find(
            (node) =>
                (node.type as unknown) === "View" &&
                typeof node.props.style?.aspectRatio === "number",
        );
        expect(box.props.style.width).toBe(Math.min(width, 600) - 104);
        expect(box.props.style.aspectRatio).toBeCloseTo(678 / 152);
    });

    it("falls back to the final frame at once and starts the minimum clock when the GIF fails to decode", async () => {
        const harness = await mountLoader();
        await advance(harness, 100);
        await harness.act(() => {
            image(harness.renderer, "startup-loader-animation").props.onError({
                error: "decode failed",
            });
        });
        expect(hasImage(harness.renderer, "startup-loader-animation")).toBe(
            false,
        );
        expect(
            opacityOf(
                image(harness.renderer, "startup-loader-final-frame").props
                    .style,
            ),
        ).toBe(1);

        // The 2000 ms minimum runs from the error, not the 2500 ms
        // no-onLoad fallback from mount.
        await advance(harness, 1999);
        expect(mockReplace).not.toHaveBeenCalled();
        await advance(harness, 1);
        await advance(harness, 300);
        expect(mockReplace).toHaveBeenCalledWith("/(app)");
    });
});
