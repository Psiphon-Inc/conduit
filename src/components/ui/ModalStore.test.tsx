import React from "react";
import {
    AccessibilityInfo,
    BackHandler,
    Modal,
    Platform,
    Text,
} from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { MorphModalPanel } from "@/src/components/home/MorphModalPanel";
import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary";

type ModalApi = ReturnType<typeof useModal>;

const platform = Platform.OS;
function setPlatform(value: typeof Platform.OS) {
    Object.defineProperty(Platform, "OS", { value, configurable: true });
}

afterEach(() => {
    setPlatform(platform);
    jest.restoreAllMocks();
    jest.useRealTimers();
});

async function mountStore(): Promise<{
    renderer: ReactTestRenderer;
    modal: () => ModalApi;
    visible: () => string[];
    dispose: () => Promise<void>;
}> {
    let api: ModalApi | undefined;
    function Probe() {
        api = useModal();
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <ModalProvider>
                <Probe />
                <ModalHost />
            </ModalProvider>,
        );
    });
    if (!renderer || !api) throw new Error("ModalStore test did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        modal: () => {
            if (!api) throw new Error("useModal unavailable");
            return api;
        },
        // The interactive (top) entry; entries under it stay mounted but are
        // hidden from assistive technology and ignore touches.
        visible: () =>
            mounted.root
                .findAllByType(Text)
                .filter((node) => {
                    for (let at = node.parent; at; at = at.parent)
                        if (at.props.accessibilityElementsHidden === true)
                            return false;
                    return true;
                })
                .map((node) => String(node.props.children)),
        dispose: async () => act(async () => mounted.unmount()),
    };
}

test("a dismissible modal above a pending one closes back to it; only completion releases the pending entry", async () => {
    const store = await mountStore();
    try {
        await act(async () =>
            store
                .modal()
                .openModal(<Text>Pending</Text>, { dismissible: false }),
        );
        await act(async () => store.modal().pushModal(<Text>Info</Text>));
        expect(store.visible()).toEqual(["Info"]);

        // Ordinary close (e.g. the info modal's scrim) must not clear the
        // pending destructive entry underneath it.
        await act(async () => store.modal().closeModal());
        expect(store.visible()).toEqual(["Pending"]);
        expect(store.modal().isOpen).toBe(true);
        await act(async () => {
            store.modal().closeModal();
            store.modal().popModal();
        });
        expect(store.visible()).toEqual(["Pending"]);

        // Replacing is guarded too: a new modal stacks above the pending one.
        await act(async () =>
            store.modal().openModal(<Text>Replacement</Text>),
        );
        expect(store.visible()).toEqual(["Replacement"]);
        await act(async () => store.modal().closeModal());
        expect(store.visible()).toEqual(["Pending"]);

        await act(async () => store.modal().completeModal());
        expect(store.modal().isOpen).toBe(false);

        // Without a pending entry, closeModal still clears the whole stack.
        await act(async () => {
            store.modal().openModal(<Text>First</Text>);
            store.modal().pushModal(<Text>Second</Text>);
        });
        await act(async () => store.modal().closeModal());
        expect(store.modal().isOpen).toBe(false);
    } finally {
        await store.dispose();
    }
});

function Panel({
    dismissible,
    onDismissed,
}: {
    readonly dismissible: boolean;
    readonly onDismissed: () => void;
}) {
    return (
        <MorphModalPanel
            dismissible={dismissible}
            onDismissed={onDismissed}
            accessibilityLabel="Panel"
            testID="panel"
        >
            {() => <Text>Panel body</Text>}
        </MorphModalPanel>
    );
}

test.each([true, false])(
    "Android Back is routed by the host to the top entry without next-tick ordering (dismissible=%s)",
    async (dismissible) => {
        jest.useFakeTimers();
        setPlatform("android");
        const handlers: (() => boolean | null | undefined)[] = [];
        jest.spyOn(BackHandler, "addEventListener").mockImplementation(
            (_event, handler) => {
                handlers.push(() =>
                    handler({ type: "hardwareBackPress", timeStamp: 0 }),
                );
                return { remove: () => {} };
            },
        );
        const store = await mountStore();
        try {
            await act(async () =>
                store
                    .modal()
                    .openModal(
                        <Panel
                            dismissible={dismissible}
                            onDismissed={store.modal().completeModal}
                        />,
                        { dismissible },
                    ),
            );
            // Exactly one registration (the host's), available immediately:
            // no timers have run and the panel registers no BackHandler itself.
            expect(handlers).toHaveLength(1);
            await act(async () => {
                expect(handlers[0]()).toBe(true);
            });
            await act(async () => jest.advanceTimersByTime(500));
            expect(store.modal().isOpen).toBe(!dismissible);
        } finally {
            await store.dispose();
        }
    },
);

test("web Escape reaches the top entry through the focus boundary, honouring dismissible and onRequestClose", async () => {
    jest.useFakeTimers();
    const store = await mountStore();
    const escape = () =>
        store.renderer.root.findByType(ModalFocusBoundary).props
            .onRequestClose as () => void;
    try {
        const requested: string[] = [];
        await act(async () =>
            store.modal().openModal(<Text>Info</Text>, {
                onRequestClose: () => requested.push("info"),
            }),
        );
        await act(async () => escape()());
        expect(requested).toEqual(["info"]);

        // A content-registered handler (MorphModalPanel) closes the panel.
        await act(async () =>
            store
                .modal()
                .openModal(
                    <Panel
                        dismissible={true}
                        onDismissed={store.modal().closeModal}
                    />,
                ),
        );
        await act(async () => jest.advanceTimersByTime(500));
        await act(async () => escape()());
        await act(async () => jest.advanceTimersByTime(500));
        expect(store.modal().isOpen).toBe(false);

        // Nondismissible entries ignore Escape even with a handler.
        await act(async () =>
            store.modal().openModal(<Text>Pending</Text>, {
                dismissible: false,
                onRequestClose: () => requested.push("pending"),
            }),
        );
        await act(async () => escape()());
        expect(requested).toEqual(["info"]);
        expect(store.modal().isOpen).toBe(true);
        await act(async () => store.modal().completeModal());
    } finally {
        await store.dispose();
    }
});

test("closed web modal unmounts its portal even when Reduce Motion changes during dismissal", async () => {
    setPlatform("web");
    const listeners: ((enabled: boolean) => void)[] = [];
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(
        false,
    );
    jest.spyOn(AccessibilityInfo, "addEventListener").mockImplementation(((
        _event: string,
        handler: (enabled: boolean) => void,
    ) => {
        listeners.push(handler);
        return { remove: () => {} };
    }) as unknown as typeof AccessibilityInfo.addEventListener);
    const setReducedMotion = (enabled: boolean) =>
        listeners.forEach((listener) => listener(enabled));
    const store = await mountStore();
    try {
        await act(async () => store.modal().openModal(<Text>Info</Text>));
        expect(store.renderer.root.findAllByType(Modal)).toHaveLength(1);
        expect(store.renderer.root.findByType(Modal).props.animationType).toBe(
            "fade",
        );

        // Reduce Motion flips while the modal is being dismissed: no Modal
        // (and so no invisible RN-web portal) may remain to intercept input.
        await act(async () => {
            store.modal().closeModal();
            setReducedMotion(true);
        });
        expect(store.renderer.root.findAllByType(Modal)).toHaveLength(0);
        expect(store.visible()).toEqual([]);

        await act(async () => store.modal().openModal(<Text>Again</Text>));
        expect(store.renderer.root.findByType(Modal).props.animationType).toBe(
            "none",
        );
        await act(async () => {
            setReducedMotion(false);
            store.modal().closeModal();
        });
        expect(store.renderer.root.findAllByType(Modal)).toHaveLength(0);
    } finally {
        await store.dispose();
    }
});

test("a closing panel stops accepting presses until it is gone", async () => {
    jest.useFakeTimers();
    // Web drives the morph on the JS thread, so fake timers pace it.
    setPlatform("web");
    const store = await mountStore();
    try {
        await act(async () =>
            store.modal().openModal(
                <MorphModalPanel
                    onDismissed={store.modal().closeModal}
                    accessibilityLabel="Panel"
                    testID="panel"
                    actions={(close) => (
                        <Text testID="panel-close" onPress={close}>
                            Close
                        </Text>
                    )}
                >
                    {() => <Text>Panel body</Text>}
                </MorphModalPanel>,
            ),
        );
        await act(async () => jest.advanceTimersByTime(500));
        const panel = () =>
            store.renderer.root.find(
                (node) =>
                    node.props.testID === "panel" &&
                    node.props.pointerEvents !== undefined,
            );
        expect(panel().props.pointerEvents).toBe("auto");
        await act(async () =>
            store.renderer.root
                .findByProps({ testID: "panel-close" })
                .props.onPress(),
        );
        await act(async () => jest.advanceTimersByTime(100));
        expect(panel().props.pointerEvents).toBe("none");
        await act(async () => jest.advanceTimersByTime(400));
        expect(store.modal().isOpen).toBe(false);
    } finally {
        await store.dispose();
    }
});

type DismissInput = "escape" | "back" | "scrim";

/**
 * Mounts a MorphModalPanel that does not pass `dismissible` inside an entry
 * opened with `entryOptions`, then dismisses it via `input`.
 */
async function dismissDefaultPanel(
    input: DismissInput,
    entryOptions: { dismissible?: boolean },
    panelProps: { dismissible?: boolean } = {},
): Promise<{ isOpen: boolean; dismissed: number; closeStarted: number }> {
    jest.useFakeTimers();
    const backHandlers: (() => boolean | null | undefined)[] = [];
    if (input === "back") {
        setPlatform("android");
        jest.spyOn(BackHandler, "addEventListener").mockImplementation(
            (_event, handler) => {
                backHandlers.push(() =>
                    handler({ type: "hardwareBackPress", timeStamp: 0 }),
                );
                return { remove: () => {} };
            },
        );
    }
    const store = await mountStore();
    let dismissed = 0;
    let closeStarted = 0;
    try {
        await act(async () =>
            store.modal().openModal(
                <MorphModalPanel
                    {...panelProps}
                    onDismissed={() => {
                        dismissed++;
                        store.modal().completeModal();
                    }}
                    onCloseStart={() => closeStarted++}
                    accessibilityLabel="Delete station"
                    testID="panel"
                >
                    {() => <Text>Deleting…</Text>}
                </MorphModalPanel>,
                entryOptions,
            ),
        );
        await act(async () => jest.advanceTimersByTime(500));
        await act(async () => {
            if (input === "escape")
                (
                    store.renderer.root.findByType(ModalFocusBoundary).props
                        .onRequestClose as () => void
                )();
            else if (input === "back") expect(backHandlers[0]()).toBe(true);
            else
                store.renderer.root
                    .findByProps({ testID: "panel-scrim" })
                    .props.onPress();
        });
        await act(async () => jest.advanceTimersByTime(500));
        return { isOpen: store.modal().isOpen, dismissed, closeStarted };
    } finally {
        await store.dispose();
    }
}

test.each<DismissInput>(["escape", "back", "scrim"])(
    "a pending destructive confirmation (dismissible: false entry, panel default) stays open on %s",
    async (input) => {
        await expect(
            dismissDefaultPanel(input, { dismissible: false }),
        ).resolves.toEqual({ isOpen: true, dismissed: 0, closeStarted: 0 });
    },
);

test.each<DismissInput>(["escape", "back", "scrim"])(
    "an ordinary panel (dismissible entry, panel default) still closes on %s",
    async (input) => {
        await expect(dismissDefaultPanel(input, {})).resolves.toEqual({
            isOpen: false,
            dismissed: 1,
            closeStarted: 1,
        });
    },
);

test.each<DismissInput>(["escape", "back", "scrim"])(
    "an explicit panel `dismissible` overrides a nondismissible entry (%s)",
    async (input) => {
        await expect(
            dismissDefaultPanel(
                input,
                { dismissible: false },
                { dismissible: true },
            ),
        ).resolves.toEqual({ isOpen: false, dismissed: 1, closeStarted: 1 });
    },
);

test("pushModal keeps the entry below mounted (same instance, inert, hidden from a11y); popModal returns to it without a remount", async () => {
    const mounts = jest.fn();
    function Below() {
        React.useEffect(() => {
            mounts();
        }, []);
        return <Text>Below</Text>;
    }
    const store = await mountStore();
    try {
        await act(async () => store.modal().openModal(<Below />));
        expect(mounts).toHaveBeenCalledTimes(1);
        await act(async () => store.modal().pushModal(<Text>Editor</Text>));
        expect(store.visible()).toEqual(["Editor"]);
        const below = store.renderer.root.findByType(Below);
        let layer = below.parent;
        while (layer && layer.props.pointerEvents === undefined)
            layer = layer.parent;
        expect(layer?.props).toMatchObject({
            pointerEvents: "none",
            accessibilityElementsHidden: true,
            importantForAccessibility: "no-hide-descendants",
            "aria-hidden": true,
        });
        await act(async () => store.modal().popModal());
        expect(store.visible()).toEqual(["Below"]);
        expect(store.renderer.root.findByType(Below)).toBe(below);
        expect(mounts).toHaveBeenCalledTimes(1);
    } finally {
        await store.dispose();
    }
});
