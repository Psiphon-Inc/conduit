import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { Platform } from "react-native";
import {
    type ReactTestRenderer,
    act,
    create as render,
} from "react-test-renderer";

import { ModalProvider, useModal } from "@/src/components/ModalStore";
import type { GuidedFlowProps } from "@/src/components/guidedFlow";
import {
    HOME_TOUR_FLOW_ID,
    HomeTour,
    homeTourSteps,
} from "@/src/components/onboarding/HomeTour";
import {
    consumeHomeTourReplay,
    requestHomeTourReplay,
} from "@/src/components/onboarding/homeTourReplay";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import {
    acceptPrivacy,
    homeTourAutoStartForSession,
    recordEarlierInstallOnboarding,
    resetOnboardingSessionForTests,
} from "@/src/components/onboarding/onboardingState";
import { useFirstStationOnToast } from "@/src/components/onboarding/useFirstStationOnToast";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";

const mockReplay = jest.fn();
let mockFlowProps: GuidedFlowProps | null = null;
jest.mock("@/src/components/guidedFlow", () => {
    const ReactModule = jest.requireActual("react") as typeof React;
    return {
        GuidedFlow: ReactModule.forwardRef(function MockGuidedFlow(
            props: GuidedFlowProps,
            ref: React.Ref<{ replay: () => void }>,
        ) {
            ReactModule.useImperativeHandle(ref, () => ({
                replay: mockReplay,
            }));
            mockFlowProps = props;
            return null;
        }),
    };
});

const mockShowToast = jest.fn();
jest.mock("@/src/components/ui/Toast", () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));

const t = (key: string) =>
    (translation as Record<string, { string: string }>)[
        key.replace(/\.string$/, "")
    ].string;

// Every tree is unmounted after its test: a mounted HomeTour would answer
// the next test's replay request.
const mounted: ReactTestRenderer[] = [];
function create(element: React.ReactElement): ReactTestRenderer {
    const renderer = render(element);
    mounted.push(renderer);
    return renderer;
}
afterEach(async () => {
    for (const renderer of mounted.splice(0))
        await act(async () => renderer.unmount());
});

beforeAll(() => i18nService.initI18n());
beforeEach(async () => {
    mockReplay.mockClear();
    mockShowToast.mockClear();
    mockFlowProps = null;
    consumeHomeTourReplay();
    resetOnboardingSessionForTests();
    await AsyncStorage.clear();
});

describe("Home tour steps", () => {
    it("are the four steps with the 2026-10-28 copy, in order", () => {
        const steps = homeTourSteps(t, true);
        expect(steps.map((step) => [step.id, step.targetId])).toEqual([
            ["orb", HOME_TOUR_TARGET_IDS.orb],
            ["switch", HOME_TOUR_TARGET_IDS.stationSwitch],
            ["this-device", HOME_TOUR_TARGET_IDS.thisDevice],
            ["nav", HOME_TOUR_TARGET_IDS.nav],
        ]);
        expect(steps.map((step) => [step.title, step.body])).toEqual([
            [
                "This is your station",
                "Turn it on and your phone becomes a station in Psiphon’s network. People who can’t reach the internet freely connect through it. Nothing runs until you switch it on.",
            ],
            [
                "Turn it on here",
                "Your phone is a station only while this is on. Switch it off any time. While people are connected, it uses data and battery.",
            ],
            [
                "Who’s connected",
                "How many people are connecting through your phone right now. Their traffic is encrypted, so Conduit can’t read it, and you don’t see who they are.",
            ],
            [
                "Dashboard and Settings",
                "Dashboard shows what your station has shared over time. Settings has your account, appearance, and more information.",
            ],
        ]);
        expect(steps.map((step) => step.placement)).toEqual([
            "below",
            "below",
            // The whole This Device card, scrolled down to the bottom of
            // the screen: its callout goes above it.
            "above",
            "above",
        ]);
        // Every spotlit control is usable; using it moves the tour on.
        expect(steps.every((step) => step.interactive === true)).toBe(true);
    });

    it("leave out the local-station steps where Home has no local station (native iOS)", () => {
        expect(homeTourSteps(t, false).map((step) => step.id)).toEqual([
            "orb",
            "nav",
        ]);
    });
});

describe("HomeTour", () => {
    it("renders the guided flow with the tour labels and the app persistence", async () => {
        await act(async () => {
            create(<HomeTour enabled includeLocalStation />);
        });
        expect(mockFlowProps).toMatchObject({
            flowId: HOME_TOUR_FLOW_ID,
            skipLabel: "Skip tour",
            continueLabel: "Next",
            doneLabel: "Done",
            enabled: true,
        });
        expect(mockFlowProps?.persistence).toBeDefined();
        expect(mockFlowProps?.counterLabel(1, 4)).toBe("1 of 4");
    });

    it("hands the host's layout reset to the guided flow, for every start", async () => {
        const onWillStart = jest.fn();
        await act(async () => {
            create(
                <HomeTour
                    enabled
                    includeLocalStation
                    onWillStart={onWillStart}
                />,
            );
        });
        expect(mockFlowProps?.onWillStart).toBe(onWillStart);
    });

    it("lab mode persists nothing", async () => {
        await act(async () => {
            create(<HomeTour enabled includeLocalStation mode="lab" />);
        });
        expect(mockFlowProps?.persistence).toBeUndefined();
    });

    it("replays a Settings › Home tour request once Home is ready, then consumes it", async () => {
        const tree = (enabled: boolean) => (
            <HomeTour enabled={enabled} includeLocalStation />
        );
        let renderer: ReturnType<typeof create> | null = null;
        await act(async () => {
            renderer = create(tree(false));
        });
        await act(async () => requestHomeTourReplay());
        expect(mockReplay).not.toHaveBeenCalled();

        await act(async () => renderer!.update(tree(true)));
        expect(mockReplay).toHaveBeenCalledTimes(1);

        // Consumed: refocusing Home doesn't replay again.
        await act(async () => renderer!.update(tree(false)));
        await act(async () => renderer!.update(tree(true)));
        expect(mockReplay).toHaveBeenCalledTimes(1);
    });

    it("waits while an app modal is open, and a modal opening mid-tour ends the run", async () => {
        let modal: ReturnType<typeof useModal> | null = null;
        function ModalHandle() {
            modal = useModal();
            return null;
        }
        await act(async () => {
            create(
                <ModalProvider>
                    <ModalHandle />
                    <HomeTour enabled includeLocalStation />
                </ModalProvider>,
            );
        });
        expect(mockFlowProps?.enabled).toBe(true);

        await act(async () => modal!.openModal(<></>));
        expect(mockFlowProps?.enabled).toBe(false);
        // A replay request waits for the modal too.
        await act(async () => requestHomeTourReplay());
        expect(mockReplay).not.toHaveBeenCalled();

        await act(async () => modal!.closeModal());
        expect(mockFlowProps?.enabled).toBe(true);
        expect(mockReplay).toHaveBeenCalledTimes(1);
    });

    it("lab mode ignores app modals", async () => {
        let modal: ReturnType<typeof useModal> | null = null;
        function ModalHandle() {
            modal = useModal();
            return null;
        }
        await act(async () => {
            create(
                <ModalProvider>
                    <ModalHandle />
                    <HomeTour enabled includeLocalStation mode="lab" />
                </ModalProvider>,
            );
        });
        await act(async () => modal!.openModal(<></>));
        expect(mockFlowProps?.enabled).toBe(true);
    });

    it("an earlier install's first launch of this version starts the tour once", async () => {
        const platform = Platform.OS;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        try {
            await AsyncStorage.setItem("hasOnboarded", "true");
            await recordEarlierInstallOnboarding();
            await act(async () => {
                create(<HomeTour enabled includeLocalStation />);
            });
            expect(await mockFlowProps!.persistence!.isComplete()).toBe(false);
            // Skip/Done store the same completion as after the first launch.
            await mockFlowProps!.persistence!.markComplete();
            expect(await AsyncStorage.getItem("conduit/home-tour:v1")).toBe(
                "complete",
            );
        } finally {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        }
    });

    it("an earlier install: a Home tour replay after its automatic tour replays without touching the counts", async () => {
        const platform = Platform.OS;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        try {
            await AsyncStorage.setItem("hasOnboarded", "true");
            await recordEarlierInstallOnboarding();
            let modal: ReturnType<typeof useModal> | null = null;
            function ModalHandle() {
                modal = useModal();
                return null;
            }
            await act(async () => {
                create(
                    <ModalProvider>
                        <ModalHandle />
                        <HomeTour enabled includeLocalStation />
                    </ModalProvider>,
                );
            });
            // The automatic start, then Skip.
            expect(await mockFlowProps!.persistence!.isComplete()).toBe(false);
            await act(async () => mockFlowProps!.onActiveChange!(true));
            await mockFlowProps!.persistence!.markComplete();
            await act(async () => mockFlowProps!.onActiveChange!(false));
            const record = await AsyncStorage.getItem("conduit/onboarding:v1");

            // Settings › Home tour goes Home: it waits for an open modal,
            // then replays the tour without claiming another start.
            await act(async () => modal!.openModal(<></>));
            await act(async () => requestHomeTourReplay());
            expect(mockReplay).not.toHaveBeenCalled();
            await act(async () => modal!.closeModal());
            expect(mockReplay).toHaveBeenCalledTimes(1);
            expect(await AsyncStorage.getItem("conduit/onboarding:v1")).toBe(
                record,
            );
            expect(JSON.parse(record!).tourAutoStarts).toBe(1);
            expect(await homeTourAutoStartForSession()).toBe(false);
        } finally {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        }
    });

    it("a finished or stood-down run uses up the session's automatic start", async () => {
        const platform = Platform.OS;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        try {
            await acceptPrivacy();
            await act(async () => {
                create(<HomeTour enabled includeLocalStation />);
            });
            expect(await mockFlowProps!.persistence!.isComplete()).toBe(false);
            await act(async () => mockFlowProps!.onActiveChange!(true));
            await act(async () => mockFlowProps!.onActiveChange!(false));
            expect(await homeTourAutoStartForSession()).toBe(false);
        } finally {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        }
    });
});

describe("first-on toast", () => {
    function Probe(props: { running: boolean; suppressed: boolean }) {
        useFirstStationOnToast(props);
        return null;
    }
    const message =
        "Your station is on. People can now connect through your phone.";

    it("shows once, only after the station is observed running", async () => {
        await acceptPrivacy();
        let renderer: ReturnType<typeof create> | null = null;
        await act(async () => {
            renderer = create(<Probe running={false} suppressed={false} />);
        });
        expect(mockShowToast).not.toHaveBeenCalled();

        await act(async () =>
            renderer!.update(<Probe running suppressed={false} />),
        );
        expect(mockShowToast).toHaveBeenCalledWith(message);

        // Off and on again, or a later launch: not again.
        await act(async () =>
            renderer!.update(<Probe running={false} suppressed={false} />),
        );
        await act(async () =>
            renderer!.update(<Probe running suppressed={false} />),
        );
        await act(async () => renderer!.update(<></>));
        await act(async () => {
            create(<Probe running suppressed={false} />);
        });
        expect(mockShowToast).toHaveBeenCalledTimes(1);
    });

    it("waits while the tour shows", async () => {
        await acceptPrivacy();
        let renderer: ReturnType<typeof create> | null = null;
        await act(async () => {
            renderer = create(<Probe running suppressed />);
        });
        expect(mockShowToast).not.toHaveBeenCalled();
        await act(async () =>
            renderer!.update(<Probe running suppressed={false} />),
        );
        expect(mockShowToast).toHaveBeenCalledTimes(1);
    });

    it("never shows for an install onboarded by an earlier version", async () => {
        await AsyncStorage.setItem("hasOnboarded", "true");
        // Migrated for the Home tour: still no first-on toast.
        await recordEarlierInstallOnboarding();
        await act(async () => {
            create(<Probe running suppressed={false} />);
        });
        expect(mockShowToast).not.toHaveBeenCalled();
    });
});
