import { HostedWebAuthAttempt } from "@/src/hosted/auth/webAuthAttempt";

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}

function browserHarness() {
    const popup = {
        closed: false,
        location: { href: "about:blank" },
        focus() {},
        close() {
            this.closed = true;
        },
    };
    const opened: string[] = [];
    const browser = {
        open(url?: string | URL) {
            opened.push(String(url));
            return popup;
        },
    };
    return { popup, browser, opened };
}

describe("web auth attempt ownership", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("cancels during delayed startup and consumes late rejection without reopening", async () => {
        const { popup, browser, opened } = browserHarness();
        const attempt = new HostedWebAuthAttempt(popup, browser);
        const startup = deferred<string>();
        const result = attempt.wait(startup.promise);
        const cancelled = expect(result).rejects.toMatchObject({
            code: "cancelled",
        });
        popup.close();
        jest.advanceTimersByTime(250);
        await cancelled;
        startup.reject(new Error("late network failure"));
        await expect(
            attempt.openSession("https://login.example", () =>
                Promise.resolve({ type: "cancel" }),
            ),
        ).rejects.toMatchObject({ code: "cancelled" });
        await attempt.dispose();
        expect(opened).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
    });

    it("hands off synchronously, restores window.open while pending, and completes normally", async () => {
        const { popup, browser, opened } = browserHarness();
        const originalOpen = browser.open;
        const attempt = new HostedWebAuthAttempt(popup, browser);
        const callback = deferred<{ type: "success"; url: string }>();
        const result = attempt.openSession("https://login.example", () => {
            expect(browser.open("https://login.example")).toBe(popup);
            return callback.promise;
        });
        expect(browser.open).toBe(originalOpen);
        expect(popup.location.href).toBe("https://login.example");
        expect(opened).toEqual([]);
        popup.close(); // Expo closes before resolving its successful callback.
        callback.resolve({
            type: "success",
            url: "https://app.example/callback",
        });
        await expect(result).resolves.toMatchObject({ type: "success" });
        await attempt.wait(Promise.resolve("broker token"));
        await attempt.dispose();
        expect(jest.getTimerCount()).toBe(0);
    });

    it("aborts owned work and awaits browser cleanup before disposing; retry is independent", async () => {
        const { popup, browser } = browserHarness();
        const controller = new AbortController();
        const attempt = new HostedWebAuthAttempt(
            popup,
            browser,
            controller.signal,
        );
        const callback = deferred<{ type: "dismiss" }>();
        const result = attempt.openSession(
            "https://login.example",
            () => callback.promise,
        );
        const cancelled = expect(result).rejects.toMatchObject({
            code: "cancelled",
        });
        controller.abort();
        await cancelled;
        expect(popup.closed).toBe(true);
        let disposed = false;
        const cleanup = attempt.dispose().then(() => {
            disposed = true;
        });
        await Promise.resolve();
        expect(disposed).toBe(false);
        callback.resolve({ type: "dismiss" });
        await cleanup;
        const next = browserHarness();
        const retry = new HostedWebAuthAttempt(next.popup, next.browser);
        await expect(retry.wait(Promise.resolve("new token"))).resolves.toBe(
            "new token",
        );
        await retry.dispose();
        expect(jest.getTimerCount()).toBe(0);
    });
});
