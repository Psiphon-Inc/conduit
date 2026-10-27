import React from "react";
import {
    AccessibilityInfo,
    Animated,
    Platform,
    Text,
    View,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Button } from "@/src/components/ui/Button";
import { ToastLayer } from "@/src/components/ui/ToastLayer";
import { ToastLayerContext } from "@/src/components/ui/ToastLayerContext";
import { useReducedMotionPreference } from "@/src/hooks";
import { useNavigationClearance } from "@/src/layout/NavigationClearance";
import { useLayoutMode } from "@/src/layout/appLayout";
import { sharedStyles } from "@/src/styles";

interface ToastAction {
    readonly label: string;
    readonly onPress: () => void;
}
/**
 * `success` (default) confirms a completed action with ✓; `error` reports a
 * failure the spec routes to a toast (e.g. diagnostics), with an alert glyph
 * in the opaque danger token and an assertive announcement.
 */
export type ToastTone = "success" | "error";
interface ToastActions {
    readonly showToast: (
        message: string,
        options?: {
            readonly durationMs?: number;
            readonly action?: ToastAction;
            readonly tone?: ToastTone;
        },
    ) => void;
    readonly dismissToast: () => void;
}
const ToastContext = React.createContext<ToastActions | null>(null);

/** One completed-action message: 4s standard / 6s actionable, 200ms in / 150ms out. */
export function ToastProvider({
    children,
    hostEnabled = true,
}: {
    readonly children: React.ReactNode;
    /** Only the development lab suppresses the app host in favor of isolated preview paint. */
    readonly hostEnabled?: boolean;
}) {
    const { skin } = useAppAppearance();
    const bottom = useNavigationClearance();
    const { contentMaxWidth } = useLayoutMode();
    const reduced = useReducedMotionPreference();
    const progress = React.useRef(new Animated.Value(0)).current;
    const [target, setTarget] = React.useState<HTMLElement | null>(null);
    const register = React.useCallback((element: HTMLElement) => {
        setTarget(element);
        return () =>
            setTarget((current) => (current === element ? null : current));
    }, []);
    const layer = React.useMemo(
        () => ({ target, register }),
        [target, register],
    );
    const [toast, setToast] = React.useState<{
        message: string;
        duration: number;
        sequence: number;
        action?: ToastAction;
        tone: ToastTone;
    } | null>(null);
    const [exiting, setExiting] = React.useState(false);
    const sequence = React.useRef(0);
    const dismissToast = React.useCallback(() => setExiting(true), []);
    const showToast = React.useCallback<ToastActions["showToast"]>(
        (message, options) => {
            const fallback = options?.action ? 6000 : 4000;
            const requested = options?.durationMs ?? fallback;
            const duration = Number.isFinite(requested)
                ? Math.max(2000, Math.min(10000, requested))
                : fallback;
            setExiting(false);
            setToast({
                message,
                duration,
                sequence: ++sequence.current,
                action: options?.action,
                tone: options?.tone ?? "success",
            });
        },
        [],
    );
    React.useEffect(() => {
        if (!toast) return;
        if (Platform.OS !== "web")
            AccessibilityInfo.announceForAccessibility(toast.message);
        progress.setValue(0);
        const animation = Animated.timing(progress, {
            toValue: 1,
            duration: 200,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start();
        const timer = setTimeout(dismissToast, toast.duration);
        return () => {
            clearTimeout(timer);
            animation.stop();
        };
    }, [toast, dismissToast, progress]);
    // Moving between the root host and a modal's layer (web) remounts the
    // toast view; Animated stops a value once its last view detaches, which
    // could freeze a toast shown just as a modal closes at opacity 0. Resume
    // the entrance whenever the host changes under a visible toast.
    const latestToast = React.useRef({ toast, exiting });
    latestToast.current = { toast, exiting };
    React.useEffect(() => {
        if (!latestToast.current.toast || latestToast.current.exiting) return;
        const animation = Animated.timing(progress, {
            toValue: 1,
            duration: 200,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start();
        return () => animation.stop();
    }, [target, progress]);
    React.useEffect(() => {
        if (!exiting || !toast) return;
        const animation = Animated.timing(progress, {
            toValue: 0,
            duration: 150,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start();
        const timer = setTimeout(() => setToast(null), 150);
        return () => {
            animation.stop();
            clearTimeout(timer);
        };
    }, [exiting, toast, progress]);
    const value = React.useMemo(
        () => ({ showToast, dismissToast }),
        [showToast, dismissToast],
    );
    return (
        <ToastContext.Provider value={value}>
            <ToastLayerContext.Provider value={layer}>
                {children}
                {hostEnabled && (
                    <ToastLayer>
                        <View
                            pointerEvents="box-none"
                            accessibilityLiveRegion="polite"
                            role="status"
                            testID="toast-region"
                            style={{
                                position: "absolute",
                                bottom,
                                left: 16,
                                right: 16,
                                alignItems: "center",
                                zIndex: 1001,
                                elevation: 1001,
                            }}
                        >
                            {toast && (
                                <Animated.View
                                    key={toast.sequence}
                                    testID="toast-message"
                                    // Errors interrupt; confirmations wait politely.
                                    role={
                                        toast.tone === "error"
                                            ? "alert"
                                            : undefined
                                    }
                                    accessibilityLiveRegion={
                                        toast.tone === "error"
                                            ? "assertive"
                                            : undefined
                                    }
                                    style={{
                                        opacity: progress,
                                        transform: reduced
                                            ? []
                                            : [
                                                  {
                                                      translateY:
                                                          progress.interpolate({
                                                              inputRange: [
                                                                  0, 1,
                                                              ],
                                                              outputRange: [
                                                                  8, 0,
                                                              ],
                                                          }),
                                                  },
                                              ],
                                        backgroundColor: skin.sharedSurface,
                                        borderColor: skin.subtleBorder,
                                        borderWidth: 0.5,
                                        borderRadius: 24,
                                        paddingVertical: 12,
                                        paddingHorizontal: 16,
                                        maxWidth: contentMaxWidth - 32,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        gap: 10,
                                    }}
                                >
                                    {toast.tone === "error" ? (
                                        <View
                                            testID="toast-error-glyph"
                                            accessible={false}
                                            importantForAccessibility="no-hide-descendants"
                                            style={{
                                                width: 22,
                                                height: 22,
                                                borderRadius: 11,
                                                borderWidth: 2,
                                                borderColor:
                                                    skin.home.errorText,
                                                alignItems: "center",
                                                justifyContent: "center",
                                            }}
                                        >
                                            <Text
                                                accessible={false}
                                                style={{
                                                    color: skin.home.errorText,
                                                    fontFamily: "JuraBold",
                                                    fontSize: 14,
                                                    lineHeight: 16,
                                                }}
                                            >
                                                !
                                            </Text>
                                        </View>
                                    ) : (
                                        <Text
                                            testID="toast-success-glyph"
                                            accessible={false}
                                            style={{
                                                color: skin.text,
                                                fontSize: 20,
                                            }}
                                        >
                                            ✓
                                        </Text>
                                    )}
                                    <Text
                                        style={[
                                            sharedStyles.mediumBodyFont,
                                            { color: skin.text, flexShrink: 1 },
                                        ]}
                                    >
                                        {toast.message}
                                    </Text>
                                    {toast.action && (
                                        <Button
                                            variant="ghost"
                                            label={toast.action.label}
                                            onPress={() => {
                                                dismissToast();
                                                toast.action?.onPress();
                                            }}
                                        />
                                    )}
                                </Animated.View>
                            )}
                        </View>
                    </ToastLayer>
                )}
            </ToastLayerContext.Provider>
        </ToastContext.Provider>
    );
}

/** Root-mounted nonmodal toast; never substitutes for an inline destructive failure. */
export function useToast(): ToastActions {
    const value = React.useContext(ToastContext);
    if (!value) throw new Error("Toast provider is required for useToast");
    return value;
}
