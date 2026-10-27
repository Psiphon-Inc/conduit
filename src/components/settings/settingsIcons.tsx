import Svg, { Circle, Path, Rect } from "react-native-svg";

/**
 * Settings line icons (Figma Settings `1406:20860`: Account, Appearance,
 * Sound effects, Personal Pairing, Rewards, More Info, Send Diagnostic,
 * Privacy Policy, Terms of Use; row chevron). The Figma icon wells are the
 * Lucide set drawn in a 20px frame inside a 24px well; these are the same
 * Lucide geometries on a 24 viewBox rendered at 20px, so the 1.8 stroke
 * draws 1.5px like the Account icons. Station name (no Figma icon yet) uses
 * Lucide `tag`. Colour comes from opaque skin tokens (the Figma 80% chevron
 * becomes the secondary text token), never opacity.
 */
export type SettingsIconName =
    | "station-name"
    | "account"
    | "appearance"
    | "sound"
    | "personal-pairing"
    | "rewards"
    | "more-info"
    | "send"
    | "privacy"
    | "terms";

const STROKE = {
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
};

function Glyph({
    name,
    color,
}: {
    readonly name: SettingsIconName;
    readonly color: string;
}) {
    const stroke = { ...STROKE, stroke: color };
    switch (name) {
        case "station-name":
            return (
                <>
                    <Path
                        {...stroke}
                        d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"
                    />
                    <Circle
                        {...stroke}
                        cx={7.5}
                        cy={7.5}
                        r={0.5}
                        fill={color}
                    />
                </>
            );
        case "account":
            return (
                <>
                    <Path
                        {...stroke}
                        d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"
                    />
                    <Circle {...stroke} cx={12} cy={7} r={4} />
                </>
            );
        case "appearance":
            return (
                <>
                    <Path
                        {...stroke}
                        d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"
                    />
                    {[
                        [13.5, 6.5],
                        [17.5, 10.5],
                        [6.5, 12.5],
                        [8.5, 7.5],
                    ].map(([cx, cy]) => (
                        <Circle
                            key={`${cx}-${cy}`}
                            {...stroke}
                            cx={cx}
                            cy={cy}
                            r={0.5}
                            fill={color}
                        />
                    ))}
                </>
            );
        case "sound":
            return (
                <>
                    <Path
                        {...stroke}
                        d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"
                    />
                    <Path {...stroke} d="M16 9a5 5 0 0 1 0 6" />
                    <Path {...stroke} d="M19.364 18.364a9 9 0 0 0 0-12.728" />
                </>
            );
        case "personal-pairing":
            return (
                <>
                    <Rect
                        {...stroke}
                        x={5}
                        y={2}
                        width={14}
                        height={20}
                        rx={2}
                    />
                    <Path {...stroke} d="M12 18h.01" />
                </>
            );
        case "rewards":
            return (
                <>
                    <Rect
                        {...stroke}
                        x={3}
                        y={8}
                        width={18}
                        height={4}
                        rx={1}
                    />
                    <Path {...stroke} d="M12 8v13" />
                    <Path
                        {...stroke}
                        d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"
                    />
                    <Path
                        {...stroke}
                        d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"
                    />
                </>
            );
        case "more-info":
            return (
                <>
                    <Circle {...stroke} cx={12} cy={12} r={10} />
                    <Path
                        {...stroke}
                        d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"
                    />
                    <Path {...stroke} d="M12 17h.01" />
                </>
            );
        case "send":
            return (
                <>
                    <Path
                        {...stroke}
                        d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"
                    />
                    <Path {...stroke} d="m21.854 2.147-10.94 10.939" />
                </>
            );
        case "privacy":
            return (
                <Path
                    {...stroke}
                    d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
                />
            );
        case "terms":
            return (
                <>
                    <Path
                        {...stroke}
                        d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"
                    />
                    <Path {...stroke} d="M14 2v4a2 2 0 0 0 2 2h4" />
                    <Path {...stroke} d="M10 9H8" />
                    <Path {...stroke} d="M16 13H8" />
                    <Path {...stroke} d="M16 17H8" />
                </>
            );
    }
}

/** One 20px Settings icon centred in its 24px well. */
export function SettingsIcon({
    name,
    color,
}: {
    readonly name: SettingsIconName;
    readonly color: string;
}) {
    return (
        <Svg width={20} height={20} viewBox="0 0 24 24" aria-hidden>
            <Glyph name={name} color={color} />
        </Svg>
    );
}

/** Row chevron (Figma chevron well, 14.63px at 1:1). */
export function SettingsChevron({ color }: { readonly color: string }) {
    return (
        <Svg
            width={14.6336}
            height={14.6336}
            viewBox="0 0 14.6336 14.6336"
            fill="none"
            aria-hidden
        >
            <Path
                d="M5.48758 10.9751L9.14598 7.31666L5.48758 3.65825"
                stroke={color}
                strokeWidth={1.8292}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}
