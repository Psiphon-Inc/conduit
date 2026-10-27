import Svg, { Path } from "react-native-svg";

/**
 * Account line icons from the Figma Account frames (`1427:9534`, `1427:9263`):
 * back `1181:53`, Conduit Cloud, sign in/out and delete (20px frames on a
 * 24px well) and the row chevron. Path data and stroke widths are the Figma
 * exports; only the colour is supplied by the skin (opaque, so the chevron's
 * 80% stroke opacity becomes the skin's secondary text colour).
 */
export type AccountIconName =
    | "back"
    | "cloud"
    | "sign-in"
    | "sign-out"
    | "delete"
    | "chevron";

const ICONS: Record<
    AccountIconName,
    {
        readonly viewBox: number;
        readonly strokeWidth: number;
        readonly paths: readonly string[];
    }
> = {
    back: {
        viewBox: 24,
        strokeWidth: 1.75,
        paths: ["M15 5L8 12L15 19"],
    },
    cloud: {
        viewBox: 20,
        strokeWidth: 1.5,
        paths: [
            "M14.5833 15.8333H7.5C6.41822 15.8331 5.35783 15.532 4.43731 14.9637C3.5168 14.3955 2.77243 13.5825 2.28739 12.6155C1.80235 11.6486 1.59575 10.5658 1.69066 9.48818C1.78558 8.41058 2.17827 7.38059 2.82487 6.51332C3.47147 5.64605 4.3465 4.97566 5.35217 4.57707C6.35784 4.17848 7.45454 4.06739 8.51971 4.25622C9.58488 4.44504 10.5766 4.92634 11.3839 5.64634C12.1913 6.36633 12.7826 7.29665 13.0917 8.33333H14.5833C15.5779 8.33333 16.5317 8.72842 17.235 9.43168C17.9382 10.1349 18.3333 11.0888 18.3333 12.0833C18.3333 13.0779 17.9382 14.0317 17.235 14.735C16.5317 15.4382 15.5779 15.8333 14.5833 15.8333Z",
        ],
    },
    "sign-in": {
        viewBox: 20,
        strokeWidth: 1.5,
        paths: [
            "M12.5 2.5H15.8333C16.2754 2.5 16.6993 2.67559 17.0118 2.98816C17.3244 3.30072 17.5 3.72464 17.5 4.16667V15.8333C17.5 16.2754 17.3244 16.6993 17.0118 17.0118C16.6993 17.3244 16.2754 17.5 15.8333 17.5H12.5",
            "M8.33398 14.1668L12.5007 10.0002L8.33398 5.8335",
            "M12.5 10H2.5",
        ],
    },
    "sign-out": {
        viewBox: 20,
        strokeWidth: 1.5,
        paths: [
            "M7.5 17.5H4.16667C3.72464 17.5 3.30072 17.3244 2.98816 17.0118C2.67559 16.6993 2.5 16.2754 2.5 15.8333V4.16667C2.5 3.72464 2.67559 3.30072 2.98816 2.98816C3.30072 2.67559 3.72464 2.5 4.16667 2.5H7.5",
            "M13.334 14.1666L17.5007 9.99992L13.334 5.83325",
            "M17.5 10H7.5",
        ],
    },
    delete: {
        viewBox: 20,
        strokeWidth: 1.5,
        paths: [
            "M2.5 5H17.5",
            "M15.8327 5V16.6667C15.8327 17.5 14.9993 18.3333 14.166 18.3333H5.83268C4.99935 18.3333 4.16602 17.5 4.16602 16.6667V5",
            "M6.66602 5.00008V3.33341C6.66602 2.50008 7.49935 1.66675 8.33268 1.66675H11.666C12.4993 1.66675 13.3327 2.50008 13.3327 3.33341V5.00008",
            "M8.33398 9.16675V14.1667",
            "M11.666 9.16675V14.1667",
        ],
    },
    chevron: {
        viewBox: 14.6336,
        strokeWidth: 1.8292,
        paths: ["M5.48758 10.9751L9.14598 7.31666L5.48758 3.65825"],
    },
};

export function AccountIcon({
    name,
    size,
    color,
}: {
    readonly name: AccountIconName;
    readonly size: number;
    readonly color: string;
}) {
    const icon = ICONS[name];
    return (
        <Svg
            width={size}
            height={size}
            viewBox={`0 0 ${icon.viewBox} ${icon.viewBox}`}
            fill="none"
            accessible={false}
            aria-hidden
        >
            {icon.paths.map((d) => (
                <Path
                    key={d}
                    d={d}
                    stroke={color}
                    strokeWidth={icon.strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            ))}
        </Svg>
    );
}
