/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { QRDisplay, canEncodeQRData } from "@/src/components/QRDisplay";
import { RevealableQR } from "@/src/components/RevealableQR";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

jest.mock("react-native-svg", () => {
    const React = require("react");
    const mock = (name: string) => {
        const Component = (props: Record<string, unknown>) =>
            React.createElement(name, props);
        Component.displayName = name;
        return Component;
    };
    return {
        __esModule: true,
        default: mock("Svg"),
        Rect: mock("Rect"),
        Path: mock("Path"),
    };
});

beforeAll(() => i18nService.initI18n());

const reveal = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) =>
            node.props.accessibilityRole === "button" &&
            typeof node.props.onPress === "function" &&
            node
                .findAllByType(Text)
                .some((text) =>
                    [text.props.children]
                        .flat()
                        .includes(en.REVEAL_QR_I18N.string),
                ),
        { deep: false },
    )[0];

const codes = (renderer: ReactTestRenderer) =>
    renderer.root.findAllByType(QRDisplay);

function mount(element: React.ReactElement) {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(element);
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

test("Ryve default: hidden behind Reveal QR, revealed on press, hidden again by tapping the code", () => {
    const renderer = mount(<RevealableQR data="ryve://claim" size={200} />);
    expect(codes(renderer)).toHaveLength(0);
    act(() => reveal(renderer).props.onPress());
    expect(codes(renderer)).toHaveLength(1);
    expect(codes(renderer)[0].props).toMatchObject({
        data: "ryve://claim",
        size: 200,
    });
    act(() =>
        renderer.root
            .findAll(
                (node) =>
                    typeof node.props.onPress === "function" &&
                    node.findAllByType(QRDisplay).length > 0,
                { deep: false },
            )[0]
            .props.onPress(),
    );
    expect(codes(renderer)).toHaveLength(0);
    expect(reveal(renderer)).toBeDefined();
    act(() => renderer.unmount());
});

test("Reveal QR shows a decorative QR glyph beside the label, in the label colour", () => {
    const renderer = mount(
        <RevealableQR
            data="psiphon://pair/x"
            size={200}
            testID="t-qr"
            appearance={{ controlColor: "#123456", placeholder: "compact" }}
        />,
    );
    const control = reveal(renderer);
    expect(control.props.testID).toBe("t-qr-reveal");
    const icon = control.findAll(
        (node) =>
            node.props.testID === "t-qr-reveal-icon" &&
            node.props.accessible === false,
    )[0];
    // Hidden from assistive technology on every platform.
    expect(icon.props).toMatchObject({
        accessible: false,
        importantForAccessibility: "no-hide-descendants",
        accessibilityElementsHidden: true,
        "aria-hidden": true,
    });
    const svg = icon.findAll((node) => node.props.viewBox === "0 0 24 24")[0];
    expect(svg.props).toMatchObject({ width: 16, height: 16 });
    const strokes = icon
        .findAll((node) => typeof node.props.stroke === "string")
        .map((node) => node.props.stroke);
    expect(strokes.length).toBeGreaterThan(0);
    expect(new Set(strokes)).toEqual(new Set(["#123456"]));
    const label = control
        .findAllByType(Text)
        .map((text) => [text.props.children].flat().join(""));
    expect(label).toEqual([en.REVEAL_QR_I18N.string]);
    // The glyph sits before the label in one centred row.
    const row = control.findAll(
        (node) =>
            node.props.style?.flexDirection === "row" &&
            node.findAllByType(Text).length > 0 &&
            node.findAll((child) => child.props.testID === "t-qr-reveal-icon")
                .length > 0,
    )[0];
    expect(row.props.style).toMatchObject({ alignItems: "center", gap: 8 });
    act(() => renderer.unmount());
});

test("initiallyRevealed opens on the code (Ryve openToQr)", () => {
    const renderer = mount(
        <RevealableQR data="ryve://claim" size={180} initiallyRevealed />,
    );
    expect(codes(renderer)).toHaveLength(1);
    act(() => renderer.unmount());
});

test("disabled keeps the code hidden and the control inert", () => {
    const renderer = mount(
        <RevealableQR
            data="psiphon://pair/x"
            size={200}
            disabled
            initiallyRevealed
            testID="t-qr"
        />,
    );
    expect(codes(renderer)).toHaveLength(0);
    const control = reveal(renderer);
    expect(control.props.testID).toBe("t-qr-reveal");
    expect(control.props.disabled).toBe(true);
    expect(control.props.accessibilityState).toEqual({ disabled: true });
    act(() => control.props.onPress());
    expect(codes(renderer)).toHaveLength(0);
    act(() => renderer.unmount());
});

test("quiet zone shrinks the code inside the same footprint; the label names the code, not its text", () => {
    const renderer = mount(
        <RevealableQR
            data="psiphon://pair/x"
            size={200}
            initiallyRevealed
            testID="t-qr"
            qrAccessibilityLabel="QR code of your pairing link"
            appearance={{ controlColor: "#000", quietZone: 12 }}
        />,
    );
    expect(codes(renderer)[0].props.size).toBe(176);
    const code = renderer.root.find(
        (node) =>
            node.props.testID === "t-qr-code" &&
            typeof node.props.onPress === "function",
    );
    expect(code.props.accessibilityLabel).toBe("QR code of your pairing link");
    expect(code.props.accessibilityRole).toBe("button");
    act(() => renderer.unmount());
});

test("placeholder: Ryve reserves the code's square; compact shows only the control", () => {
    const square = mount(
        <RevealableQR data="ryve://claim" size={200} testID="sq" />,
    );
    expect(
        square.root.find(
            (node) => node.props.testID === "sq" && node.props.style != null,
        ).props.style,
    ).toMatchObject({ width: 200, height: 200, borderWidth: 1 });
    act(() => square.unmount());

    const compact = mount(
        <RevealableQR
            data="psiphon://pair/x"
            size={200}
            testID="c"
            appearance={{ controlColor: "#000", placeholder: "compact" }}
        />,
    );
    const style = compact.root.find(
        (node) => node.props.testID === "c" && node.props.style != null,
    ).props.style;
    expect(style.width).toBeUndefined();
    expect(style.height).toBeUndefined();
    act(() => compact.unmount());
});

test("onRevealedChange reports each visibility change (reveal, hide, disabled), never a hidden mount", () => {
    const changes: boolean[] = [];
    const element = (disabled: boolean) => (
        <RevealableQR
            data="ryve://claim"
            size={200}
            testID="t-qr"
            disabled={disabled}
            onRevealedChange={(revealed) => changes.push(revealed)}
        />
    );
    const renderer = mount(element(false));
    expect(changes).toEqual([]);
    act(() => reveal(renderer).props.onPress());
    expect(changes).toEqual([true]);
    act(() => renderer.update(element(false)));
    expect(changes).toEqual([true]);
    act(() =>
        renderer.root
            .find(
                (node) =>
                    node.props.testID === "t-qr-code" &&
                    typeof node.props.onPress === "function",
            )
            .props.onPress(),
    );
    expect(changes).toEqual([true, false]);
    act(() => reveal(renderer).props.onPress());
    act(() => renderer.update(element(true)));
    expect(changes).toEqual([true, false, true, false]);
    act(() => renderer.unmount());

    const initially: boolean[] = [];
    const open = mount(
        <RevealableQR
            data="ryve://claim"
            size={200}
            initiallyRevealed
            onRevealedChange={(revealed) => initially.push(revealed)}
        />,
    );
    expect(initially).toEqual([true]);
    act(() => open.unmount());
});

test("canEncodeQRData: rejects empty and over-capacity data instead of throwing", () => {
    expect(canEncodeQRData("")).toBe(false);
    expect(canEncodeQRData(`psiphon://pair/${"A".repeat(120)}`)).toBe(true);
    // The generator stops at version 40 (2953 bytes at level L).
    expect(canEncodeQRData("A".repeat(400))).toBe(true);
    expect(canEncodeQRData("A".repeat(2953))).toBe(true);
    expect(canEncodeQRData("A".repeat(2954))).toBe(false);
});
