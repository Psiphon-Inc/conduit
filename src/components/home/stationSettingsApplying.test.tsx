import { createRef } from "react";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    STATION_SETTINGS_APPLY_DIM_DELAY_MS,
    ThisDeviceSettings,
    useStationSettingsModel,
} from "@/src/components/home/StationSettings";
import i18nService from "@/src/i18n/i18n";
import { InproxyRuntimeSettings } from "@/src/inproxy/runtimeSettings";
import { RuntimeSettingsContext } from "@/src/inproxy/runtimeSettingsReact";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";

let mockPairingReady = true;
jest.mock("@/src/inproxy/context", () => ({
    useInproxyContext: () => ({
        inproxyParameters: jest
            .requireActual("@/src/inproxy/utils")
            .getDefaultInproxyParameters(),
        isPersonalPairingReady: mockPairingReady,
    }),
}));

beforeAll(() => i18nService.initI18n());
afterEach(() => {
    mockPairingReady = true;
    jest.useRealTimers();
});

const SLIDERS = [
    "home-public-peers",
    "home-personal-peers",
    "home-speed-per-peer",
] as const;

/** A stopped station whose apply finishes when `finish()` is called. */
function makeOwner() {
    let finish: (() => void) | undefined;
    const owner = new InproxyRuntimeSettings(getDefaultInproxyParameters(), {
        async select(_next, guard) {
            const permission = guard.check();
            if (permission !== "current") return permission;
            guard.persisted();
            guard.dispatching();
            await new Promise<void>((resolve) => (finish = resolve));
            return "dispatched";
        },
    });
    owner.replaceBaseline(getDefaultInproxyParameters(), { persisted: true });
    owner.observe("STOPPED", null);
    return { owner, finish: () => finish?.() };
}

function Probe() {
    const model = useStationSettingsModel();
    return (
        <ThisDeviceSettings controls={model.controls} scrollRef={createRef()} />
    );
}

async function mount(owner: InproxyRuntimeSettings) {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <RuntimeSettingsContext.Provider value={owner}>
                <Probe />
            </RuntimeSettingsContext.Provider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

const slider = (renderer: ReactTestRenderer, id: string) =>
    renderer.root.find(
        (node) =>
            node.props.testID === id &&
            node.props.accessibilityRole === "adjustable",
    );
const trackOpacity = (renderer: ReactTestRenderer, id: string) => {
    const track = renderer.root.find(
        (node) =>
            node.props.testID === `${id}-track` &&
            typeof node.type === "string",
    );
    return ([track.props.style].flat(Infinity) as { opacity?: number }[])
        .map((style) => style?.opacity)
        .find((opacity) => opacity !== undefined);
};
const state = (renderer: ReactTestRenderer) =>
    SLIDERS.map((id) => ({
        blocked: slider(renderer, id).props.accessibilityState.disabled,
        opacity: trackOpacity(renderer, id),
    }));

test("a quick apply blocks input but never dims the sliders, and keeps the released value", async () => {
    jest.useFakeTimers();
    const { owner, finish } = makeOwner();
    const renderer = await mount(owner);
    try {
        const released = owner.getSnapshot().desired.maxClients + 3;
        const nows: number[] = [];
        const opacities = new Set<number | undefined>();
        const sample = () => {
            nows.push(
                slider(renderer, "home-public-peers").props.accessibilityValue
                    .now,
            );
            for (const entry of state(renderer)) opacities.add(entry.opacity);
        };
        await act(async () => {
            owner.stage({ maxClients: released });
            owner.release();
        });
        expect(owner.getSnapshot().phase).toBe("applying");
        sample();
        expect(state(renderer).every((entry) => entry.blocked)).toBe(true);
        await act(async () => {
            jest.advanceTimersByTime(STATION_SETTINGS_APPLY_DIM_DELAY_MS - 50);
        });
        sample();
        await act(async () => finish());
        expect(owner.getSnapshot().phase).not.toBe("applying");
        sample();
        await act(async () => {
            jest.advanceTimersByTime(STATION_SETTINGS_APPLY_DIM_DELAY_MS);
        });
        sample();
        expect([...opacities]).toEqual([1]);
        // The released value throughout: never back to the old one.
        expect(nows).toEqual(nows.map(() => released));
        expect(state(renderer).every((entry) => !entry.blocked)).toBe(true);
    } finally {
        await act(async () => renderer.unmount());
        owner.dispose();
    }
});

test("a long apply dims the sliders after the delay, and undims when it ends", async () => {
    jest.useFakeTimers();
    const { owner, finish } = makeOwner();
    const renderer = await mount(owner);
    try {
        const released = owner.getSnapshot().desired.maxClients + 2;
        await act(async () => {
            owner.stage({ maxClients: released });
            owner.release();
        });
        await act(async () => {
            jest.advanceTimersByTime(STATION_SETTINGS_APPLY_DIM_DELAY_MS - 1);
        });
        expect(state(renderer).map((entry) => entry.opacity)).toEqual([
            1, 1, 1,
        ]);
        await act(async () => {
            jest.advanceTimersByTime(1);
        });
        expect(state(renderer)).toEqual(
            SLIDERS.map(() => ({ blocked: true, opacity: 0.45 })),
        );
        expect(
            slider(renderer, "home-public-peers").props.accessibilityValue.now,
        ).toBe(released);
        await act(async () => finish());
        expect(state(renderer)).toEqual(
            SLIDERS.map(() => ({ blocked: false, opacity: 1 })),
        );
    } finally {
        await act(async () => renderer.unmount());
        owner.dispose();
    }
});

test("genuinely disabled (personal pairing not ready) stays dimmed at once", async () => {
    mockPairingReady = false;
    const { owner } = makeOwner();
    const renderer = await mount(owner);
    try {
        expect(state(renderer)).toEqual(
            SLIDERS.map(() => ({ blocked: true, opacity: 0.45 })),
        );
    } finally {
        await act(async () => renderer.unmount());
        owner.dispose();
    }
});
