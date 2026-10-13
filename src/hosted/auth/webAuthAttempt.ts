import { HOSTED_SIGN_IN_CANCELLED_MESSAGE } from "@/src/hosted/auth/messages";
import { HostedAuthServiceError } from "@/src/hosted/auth/types";

type AuthPopup = Pick<Window, "closed" | "close" | "focus"> & {
    location: { href: string };
};
type PopupBrowser = {
    open: (
        url?: string | URL,
        target?: string,
        features?: string,
    ) => AuthPopup | null;
};

/** Owns one reserved web popup; cancellation is observed even before OAuth startup finishes. */
export class HostedWebAuthAttempt {
    private cancelled = false;
    private callbackCompleted = false;
    private readonly cancellation: Promise<never>;
    private rejectCancellation: (error: HostedAuthServiceError) => void =
        () => {};
    private readonly interval: ReturnType<typeof setInterval>;
    private session: Promise<unknown> | undefined;

    /** The caller reserves the popup in a user gesture and must await dispose in finally. */
    constructor(
        private readonly popup: AuthPopup,
        private readonly browser: PopupBrowser,
        private readonly signal?: AbortSignal,
    ) {
        this.cancellation = new Promise((_, reject) => {
            this.rejectCancellation = reject;
        });
        // Cancellation can precede the first wait; always consume its rejection.
        void this.cancellation.catch(() => {});
        this.interval = setInterval(() => {
            if (!this.callbackCompleted && popup.closed) this.cancel();
        }, 100);
        signal?.addEventListener("abort", this.cancel);
        if (signal?.aborted) this.cancel();
    }

    /** Rejects late startup/results without leaving their rejections unobserved. */
    async wait<T>(operation: Promise<T>): Promise<T> {
        const result = await Promise.race([operation, this.cancellation]);
        this.checkCancelled();
        return result;
    }

    /** Uses Expo's synchronous popup seam; never leaves a global patch across an await. */
    async openSession<T extends { type: string }>(
        url: string,
        open: () => Promise<T>,
    ): Promise<T> {
        this.checkCancelled();
        const originalOpen = this.browser.open;
        this.browser.open = () => {
            this.checkCancelled();
            this.popup.location.href = url;
            this.popup.focus();
            return this.popup;
        };
        let session: Promise<T>;
        try {
            session = open().then((result) => {
                // Expo closes the popup before resolving success. Closure after
                // this point must not cancel session activation/token retrieval.
                this.callbackCompleted = true;
                return result;
            });
            this.session = session;
        } finally {
            this.browser.open = originalOpen;
        }
        return this.wait(session);
    }

    /** Closes the owned popup and lets Expo release its listeners before another attempt starts. */
    async dispose(): Promise<void> {
        clearInterval(this.interval);
        this.signal?.removeEventListener("abort", this.cancel);
        this.popup.close();
        await this.session?.catch(() => {});
    }

    private checkCancelled(): void {
        if (!this.callbackCompleted && this.popup.closed) this.cancel();
        if (this.cancelled) throw this.cancellationError();
    }

    private readonly cancel = (): void => {
        if (this.cancelled) return;
        this.cancelled = true;
        this.popup.close();
        this.rejectCancellation(this.cancellationError());
    };

    private cancellationError(): HostedAuthServiceError {
        return new HostedAuthServiceError({
            code: "cancelled",
            message: "Hosted web sign-in was cancelled",
            userMessage: HOSTED_SIGN_IN_CANCELLED_MESSAGE,
        });
    }
}
