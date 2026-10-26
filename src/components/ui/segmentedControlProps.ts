/** Controlled radio group; option IDs are stable within this group, labels are localized by callers. */
export interface SegmentedControlProps<Value extends string> {
    readonly label: string;
    readonly options: ReadonlyArray<{
        readonly value: Value;
        readonly label: string;
        readonly disabled?: boolean;
    }>;
    readonly value: Value;
    readonly onChange: (value: Value) => void;
    readonly disabled?: boolean;
}
