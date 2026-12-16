import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BackHandler, Platform, StyleSheet, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { APP_SKINS } from "@/src/appearance/appSkins";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import { MorphModalPanel } from "@/src/components/home/MorphModalPanel";
import { ToastProvider } from "@/src/components/ui/Toast";
import { QUERYKEY_CONDUIT_NAME } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";

jest.mock("expo-clipboard", () => ({
    setStringAsync: jest.fn(async () => true),
}));
jest.mock("@/src/sound", () => ({ playSound: jest.fn() }));

const Clipboard = jest.requireMock("expo-clipboard") as {
    setStringAsync: jest.Mock;
};

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));

const control = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
    )[0];

async function mountWithProviders(children: React.ReactNode) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Dave’s Conduit");
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <ToastProvider>
                    <ModalProvider>
                        {children}
                        <ModalHost />
                    </ModalProvider>
                </ToastProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return {
        renderer,
        async dispose() {
            await act(async () => renderer?.unmount());
            client.clear();
        },
    };
}

test("pairing Copy writes the link and toasts; null identity disables Copy and Share", async () => {
    const id = "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g";
    const h = await mountWithProviders(
        <PersonalPairingShareModal personalCompartmentId={id} />,
    );
    try {
        expect(control(h.renderer, "pairing-modal-copy")?.props.disabled).toBe(
            false,
        );
        await act(async () =>
            control(h.renderer, "pairing-modal-copy")?.props.onPress(),
        );
        await act(async () => jest.advanceTimersByTime(10));
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
            expect.stringMatching(/^psiphon:\/\/pair\//),
        );
        expect(texts(h.renderer)).toContain(
            translation.PAIRING_LINK_COPIED_I18N.string,
        );
    } finally {
        await h.dispose();
    }
    const unavailable = await mountWithProviders(
        <PersonalPairingShareModal personalCompartmentId={null} />,
    );
    try {
        expect(
            control(unavailable.renderer, "pairing-modal-copy")?.props.disabled,
        ).toBe(true);
        expect(
            control(unavailable.renderer, "pairing-modal-share")?.props
                .disabled,
        ).toBe(true);
        expect(texts(unavailable.renderer)).toContain(
            translation.PERSONAL_PAIRING_NOT_READY_I18N.string,
        );
        // There is no Reset link here (the Personal Pairing page owns reset).
        expect(
            unavailable.renderer.root.findAll((node) =>
                String(node.props.testID ?? "").includes("reset"),
            ),
        ).toHaveLength(0);
    } finally {
        await unavailable.dispose();
    }
});

function Panel({
    dismissible,
    onDismissed,
}: {
    dismissible: boolean;
    onDismissed: () => void;
}) {
    return (
        <MorphModalPanel
            dismissible={dismissible}
            onDismissed={onDismissed}
            accessibilityLabel="Panel"
            testID="panel"
            actions={(close) => (
                <Text testID="panel-close" onPress={close}>
                    Close
                </Text>
            )}
        >
            {() => <Text>Body</Text>}
        </MorphModalPanel>
    );
}

test.each([true, false])(
    "MorphModalPanel dismissible=%s: scrim, Android back and Escape",
    async (dismissible) => {
        const platform = Platform.OS;
        const backHandlers: (() => boolean)[] = [];
        const back = jest
            .spyOn(BackHandler, "addEventListener")
            .mockImplementation((_event, handler) => {
                backHandlers.push(handler as () => boolean);
                return { remove: () => {} };
            });
        const keyHandlers: ((event: { key: string }) => void)[] = [];
        const globals = globalThis as unknown as {
            addEventListener?: unknown;
            removeEventListener?: unknown;
        };
        const originalAdd = globals.addEventListener;
        const originalRemove = globals.removeEventListener;
        try {
            for (const source of ["scrim", "back", "escape"] as const) {
                Object.defineProperty(Platform, "OS", {
                    configurable: true,
                    value: source === "escape" ? "web" : "android",
                });
                globals.addEventListener = (
                    _type: string,
                    handler: (event: { key: string }) => void,
                ) => keyHandlers.push(handler);
                globals.removeEventListener = () => {};
                const dismissed: string[] = [];
                let renderer: ReactTestRenderer | undefined;
                await act(async () => {
                    renderer = create(
                        <Panel
                            dismissible={dismissible}
                            onDismissed={() => dismissed.push(source)}
                        />,
                    );
                });
                await act(async () => jest.advanceTimersByTime(500));
                await act(async () => {
                    if (source === "scrim")
                        control(renderer!, "panel-scrim")?.props.onPress();
                    if (source === "back")
                        expect(backHandlers.at(-1)?.()).toBe(true);
                    if (source === "escape")
                        keyHandlers.at(-1)?.({ key: "Escape" });
                });
                await act(async () => jest.advanceTimersByTime(500));
                expect(dismissed).toEqual(dismissible ? [source] : []);
                // Explicit close (Cancel/X/actions) always works.
                await act(async () => {
                    renderer!.root
                        .findByProps({ testID: "panel-close" })
                        .props.onPress();
                });
                await act(async () => jest.advanceTimersByTime(500));
                expect(dismissed).toEqual([source]);
                await act(async () => renderer?.unmount());
            }
        } finally {
            back.mockRestore();
            globals.addEventListener = originalAdd;
            globals.removeEventListener = originalRemove;
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        }
    },
);

/**
 * Effective vertical touch target of the pressable carrying `testID` (the
 * one with a style, not a wrapper component): minHeight plus vertical hitSlop.
 */
function verticalTarget(renderer: ReactTestRenderer, testID: string): number {
    const node = renderer.root.findAll(
        (candidate) =>
            candidate.props.testID === testID &&
            typeof candidate.props.onPress === "function" &&
            candidate.props.style != null &&
            typeof candidate.props.style !== "function",
    )[0];
    expect(node).toBeDefined();
    const style = StyleSheet.flatten(node.props.style) as {
        minHeight?: number;
        height?: number;
    };
    const slop = node.props.hitSlop;
    const slopY =
        typeof slop === "number"
            ? 2 * slop
            : (slop?.top ?? 0) + (slop?.bottom ?? 0);
    return Math.max(style.minHeight ?? 0, style.height ?? 0) + slopY;
}

test("pairing modal Copy and Share have 48 dp targets, and Copy keeps the modal open", async () => {
    let modal: ReturnType<typeof useModal> | undefined;
    function Probe() {
        modal = useModal();
        return null;
    }
    const h = await mountWithProviders(<Probe />);
    try {
        await act(async () =>
            modal?.openModal(
                <PersonalPairingShareModal personalCompartmentId="jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g" />,
            ),
        );
        for (const id of ["pairing-modal-copy", "pairing-modal-share"]) {
            expect(verticalTarget(h.renderer, id)).toBeGreaterThanOrEqual(48);
        }

        await act(async () =>
            control(h.renderer, "pairing-modal-copy")?.props.onPress(),
        );
        // Past the 350 ms close morph: Copy must not have started a close.
        await act(async () => jest.advanceTimersByTime(500));
        expect(texts(h.renderer)).toContain(
            translation.PAIRING_LINK_COPIED_I18N.string,
        );
        expect(modal?.isOpen).toBe(true);
        expect(control(h.renderer, "pairing-modal-copy")).toBeDefined();
    } finally {
        await h.dispose();
    }
});

test("useModal stays usable after a pairing modal closes", async () => {
    let modal: ReturnType<typeof useModal> | undefined;
    function Probe() {
        modal = useModal();
        return null;
    }
    const h = await mountWithProviders(<Probe />);
    try {
        await act(async () =>
            modal?.openModal(
                <PersonalPairingShareModal personalCompartmentId={null} />,
            ),
        );
        expect(modal?.isOpen).toBe(true);
        await act(async () =>
            control(h.renderer, "pairing-modal-close")?.props.onPress(),
        );
        await act(async () => jest.advanceTimersByTime(500));
        expect(modal?.isOpen).toBe(false);
    } finally {
        await h.dispose();
    }
});

test("PersonalPairingShareModal shows the link-changed notice and acknowledges once a link is ready", async () => {
    let modal: ReturnType<typeof useModal> | undefined;
    function Probe() {
        modal = useModal();
        return null;
    }
    const onAcknowledge = jest.fn();
    const h = await mountWithProviders(<Probe />);
    try {
        // While ID is null (applying), closing must not clear the notice.
        await act(async () =>
            modal?.openModal(
                <PersonalPairingShareModal
                    personalCompartmentId={null}
                    linkChanged
                    onAcknowledgeLinkChanged={onAcknowledge}
                />,
            ),
        );
        expect(texts(h.renderer)).toContain(
            translation.PAIRING_PAGE_RESET_NOTICE_I18N.string,
        );
        const noticeNode = h.renderer.root.findAll(
            (node) =>
                node.type === Text &&
                node.props.testID === "pairing-modal-reset-notice",
        )[0];
        expect(
            StyleSheet.flatten(noticeNode?.parent?.props.style),
        ).toMatchObject({
            borderLeftWidth: 3,
            borderLeftColor: APP_SKINS.current.home.noticeBadge,
        });
        await act(async () =>
            control(h.renderer, "pairing-modal-close")?.props.onPress(),
        );
        await act(async () => jest.advanceTimersByTime(500));
        expect(onAcknowledge).not.toHaveBeenCalled();

        // Once the replacement ID is ready, copying acknowledges the notice.
        const syntheticId = `${"C".repeat(42)}A`;
        await act(async () =>
            modal?.openModal(
                <PersonalPairingShareModal
                    personalCompartmentId={syntheticId}
                    linkChanged
                    onAcknowledgeLinkChanged={onAcknowledge}
                />,
            ),
        );
        expect(texts(h.renderer)).toContain(
            translation.PAIRING_PAGE_RESET_NOTICE_I18N.string,
        );
        await act(async () =>
            control(h.renderer, "pairing-modal-copy")?.props.onPress(),
        );
        expect(onAcknowledge).toHaveBeenCalledTimes(1);
        await act(async () =>
            control(h.renderer, "pairing-modal-close")?.props.onPress(),
        );
        await act(async () => jest.advanceTimersByTime(500));
        expect(onAcknowledge).toHaveBeenCalledTimes(1);

        // Dismissing directly when a replacement ID is ready also acknowledges once.
        const onDismissAcknowledge = jest.fn();
        await act(async () =>
            modal?.openModal(
                <PersonalPairingShareModal
                    personalCompartmentId={syntheticId}
                    linkChanged
                    onAcknowledgeLinkChanged={onDismissAcknowledge}
                />,
            ),
        );
        await act(async () =>
            control(h.renderer, "pairing-modal-close")?.props.onPress(),
        );
        await act(async () => jest.advanceTimersByTime(500));
        expect(onDismissAcknowledge).toHaveBeenCalledTimes(1);
    } finally {
        await h.dispose();
    }
});
