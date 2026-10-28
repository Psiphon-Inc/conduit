import { Pressable, Text, View } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import {
    DIAGNOSTICS_MINIMUM_PENDING_MS,
    diagnosticsToast,
    useDiagnosticsAction,
} from "@/src/components/settings/DiagnosticsConfirmModal";
import { ToastProvider } from "@/src/components/ui/Toast";
import i18nService from "@/src/i18n/i18n";
import type { DiagnosticsSendResult } from "@/src/inproxy/types";

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));

const button = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function" &&
            node.props.accessibilityRole === "button",
        { deep: false },
    )[0];

const exists = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll((node) => node.props.testID === testID).length > 0;

async function advance(ms: number) {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

function Harness({
    send,
}: {
    readonly send: () => Promise<DiagnosticsSendResult>;
}) {
    const open = useDiagnosticsAction(send);
    return (
        <View>
            <Pressable
                testID="row"
                accessibilityRole="button"
                onPress={() => open(null)}
            />
            <Pressable
                testID="retry-now"
                accessibilityRole="button"
                onPress={() => open(null, { autoStart: true })}
            />
        </View>
    );
}

async function mount(send: () => Promise<DiagnosticsSendResult>) {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <ToastProvider>
                <ModalProvider>
                    <Harness send={send} />
                    <ModalHost />
                </ModalProvider>
            </ToastProvider>,
        );
    });
    if (!renderer) throw new Error("Diagnostics harness did not mount");
    return renderer;
}

async function openConfirm(renderer: ReactTestRenderer) {
    await act(async () => button(renderer, "row").props.onPress());
    await advance(150);
    await advance(500);
}

/** User copy (2.6) for both success results, exact text. */
const BEING_SENT = "Diagnostic is being sent, thanks for helping us improve!";

function deferred<T>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

test.each([
    ["sent", "DIAGNOSTICS_BEING_SENT_I18N.string", false, "success"],
    ["queued", "DIAGNOSTICS_BEING_SENT_I18N.string", false, "success"],
    ["failed", "DIAGNOSTICS_FAILED_I18N.string", true, "error"],
    ["unavailable", "DIAGNOSTICS_UNAVAILABLE_I18N.string", false, "error"],
] as const)(
    "%s result toasts %s (retry %s, %s tone)",
    (result, messageKey, retry, tone) => {
        expect(diagnosticsToast(result)).toEqual({ messageKey, retry, tone });
    },
);

test("Cancel closes the confirm without sending", async () => {
    const send = jest.fn(async (): Promise<DiagnosticsSendResult> => "sent");
    const renderer = await mount(send);
    await openConfirm(renderer);
    expect(texts(renderer)).toEqual(
        expect.arrayContaining([
            "Send diagnostic info?",
            "This sends technical logs from this device to Psiphon to help fix problems. It doesn’t include what people do online.",
        ]),
    );
    await act(async () =>
        button(renderer, "diagnostics-cancel").props.onPress(),
    );
    await advance(400);
    expect(exists(renderer, "diagnostics-dialog")).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(exists(renderer, "toast-message")).toBe(false);
});

test("Send stays loading until the real result, blocks duplicates, then toasts sent", async () => {
    const upload = deferred<DiagnosticsSendResult>();
    const send = jest.fn(() => upload.promise);
    const renderer = await mount(send);
    await openConfirm(renderer);
    await act(async () => button(renderer, "diagnostics-send").props.onPress());
    await act(async () => button(renderer, "diagnostics-send").props.onPress());
    expect(send).toHaveBeenCalledTimes(1);
    expect(exists(renderer, "diagnostics-cancel")).toBe(false);
    expect(
        button(renderer, "diagnostics-send").props.accessibilityState,
    ).toEqual({ disabled: true, busy: true });
    // No success-on-tap timer: still sending long after the minimum.
    await advance(10_000);
    expect(exists(renderer, "diagnostics-dialog")).toBe(true);
    expect(exists(renderer, "toast-message")).toBe(false);
    await act(async () => upload.resolve("sent"));
    await advance(400);
    expect(exists(renderer, "diagnostics-dialog")).toBe(false);
    expect(texts(renderer)).toContain(BEING_SENT);
});

test("loading lasts at least 400ms even for an instant result", async () => {
    const renderer = await mount(async () => "queued");
    await openConfirm(renderer);
    await act(async () => button(renderer, "diagnostics-send").props.onPress());
    await advance(DIAGNOSTICS_MINIMUM_PENDING_MS - 50);
    expect(exists(renderer, "diagnostics-dialog")).toBe(true);
    await advance(50);
    await advance(400);
    expect(exists(renderer, "diagnostics-dialog")).toBe(false);
    expect(texts(renderer)).toContain(BEING_SENT);
});

test("failure toasts with Try again, which reopens the confirm already sending", async () => {
    const results: DiagnosticsSendResult[] = ["failed", "sent"];
    const send = jest.fn(async () => results.shift() ?? "failed");
    const renderer = await mount(send);
    await openConfirm(renderer);
    await act(async () => button(renderer, "diagnostics-send").props.onPress());
    await advance(DIAGNOSTICS_MINIMUM_PENDING_MS);
    await advance(400);
    expect(texts(renderer)).toContain("Couldn’t send diagnostic info");
    const retry = renderer.root.findAll(
        (node) =>
            node.props.accessibilityLabel === "Try again" &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];
    await act(async () => retry.props.onPress());
    await advance(150);
    await advance(500);
    expect(send).toHaveBeenCalledTimes(2);
    await advance(DIAGNOSTICS_MINIMUM_PENDING_MS);
    await advance(400);
    expect(texts(renderer)).toContain(BEING_SENT);
});

test("the result toast waits for the close morph, so an immediate Try again opens", async () => {
    const results: DiagnosticsSendResult[] = ["failed", "sent"];
    const send = jest.fn(async () => results.shift() ?? "failed");
    const renderer = await mount(send);
    await openConfirm(renderer);
    await act(async () => button(renderer, "diagnostics-send").props.onPress());
    await advance(DIAGNOSTICS_MINIMUM_PENDING_MS);
    // Closing: the modal is still registered, so no toast (and no action) yet.
    expect(exists(renderer, "diagnostics-dialog")).toBe(true);
    expect(exists(renderer, "toast-message")).toBe(false);
    await advance(300);
    expect(exists(renderer, "diagnostics-dialog")).toBe(false);
    expect(exists(renderer, "toast-error-glyph")).toBe(true);
    expect(exists(renderer, "toast-success-glyph")).toBe(false);
    const retry = renderer.root.findAll(
        (node) =>
            node.props.accessibilityLabel === "Try again" &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];
    // Pressed in the same frame the toast appeared.
    await act(async () => retry.props.onPress());
    await advance(150);
    expect(exists(renderer, "diagnostics-dialog")).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
});

test("a retry requested while a confirm is still open runs once it is dismissed", async () => {
    const send = jest.fn(async (): Promise<DiagnosticsSendResult> => "sent");
    const renderer = await mount(send);
    await openConfirm(renderer);
    await act(async () => button(renderer, "retry-now").props.onPress());
    expect(send).not.toHaveBeenCalled();
    await act(async () =>
        button(renderer, "diagnostics-cancel").props.onPress(),
    );
    await advance(300);
    await advance(500);
    expect(exists(renderer, "diagnostics-dialog")).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    await advance(DIAGNOSTICS_MINIMUM_PENDING_MS);
    await advance(400);
    expect(texts(renderer)).toContain(BEING_SENT);
    expect(exists(renderer, "toast-success-glyph")).toBe(true);
});
