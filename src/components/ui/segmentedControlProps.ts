/** Controlled radio group; option IDs are stable within this group, labels are localized by callers. */
export interface SegmentedControlProps<Value extends string> {
    readonly label: string;
    readonly options: ReadonlyArray<{
        readonly value: Value;
        readonly label: string;
        readonly disabled?: boolean;
        /** Stable automation ID for this option (native testID / web data-testid). */
        readonly testID?: string;
    }>;
    readonly value: Value;
    readonly onChange: (value: Value) => void;
    readonly disabled?: boolean;
    /**
     * Connected glass track height (Figma `1492:8748`): `default` 40 for
     * full-width selectors, `small` 32 for header placement. Both keep a
     * ≥44px accessible hit target.
     */
    readonly size?: SegmentedControlSize;
    readonly testID?: string;
}

export type SegmentedControlSize = "default" | "small";

/** Geometry shared by the native and web implementations. */
export const SEGMENTED_CONTROL_GEOMETRY: Readonly<
    Record<
        SegmentedControlSize,
        {
            readonly height: number;
            readonly radius: number;
            readonly thumbRadius: number;
            readonly fontSize: number;
        }
    >
> = {
    default: { height: 40, radius: 12, thumbRadius: 9, fontSize: 15 },
    small: { height: 32, radius: 10, thumbRadius: 7, fontSize: 13 },
};

export const SEGMENTED_CONTROL_PADDING = 3;
export const SEGMENTED_CONTROL_BORDER = 1;
export const SEGMENTED_CONTROL_SLIDE_MS = 200;
export const SEGMENTED_CONTROL_MIN_HIT = 44;

/** Vertical hit-slop that grows the visual track to the minimum target. */
export function segmentedControlHitSlop(size: SegmentedControlSize): number {
    const { height } = SEGMENTED_CONTROL_GEOMETRY[size];
    const inner =
        height - 2 * (SEGMENTED_CONTROL_PADDING + SEGMENTED_CONTROL_BORDER);
    return Math.max(0, Math.ceil((SEGMENTED_CONTROL_MIN_HIT - inner) / 2));
}
