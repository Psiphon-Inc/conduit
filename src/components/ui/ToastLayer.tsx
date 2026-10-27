import { type ReactNode } from "react";

/** Android uses the root overlay; native system modals are outside this shell's target scope. */
export function ToastLayer({ children }: { readonly children: ReactNode }) {
    return children;
}
