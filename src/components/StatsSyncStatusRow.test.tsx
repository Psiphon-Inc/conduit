import { StyleSheet, Text, View } from "react-native";
import { act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS, type AppSkinId } from "@/src/appearance/appSkins";
import {
    STATS_SYNC_ROW_TEST_ID,
    StatsSyncStatusRow,
} from "@/src/components/StatsSyncStatusRow";
import i18nService from "@/src/i18n/i18n";

let mockReducedMotion = false;
jest.mock("@/src/hooks", () => ({
    ...jest.requireActual("@/src/hooks"),
    useReducedMotionPreference: () => mockReducedMotion,
}));
const mockWithRepeat = jest.fn();
jest.mock("react-native-reanimated", () => {
    const actual = jest.requireActual("react-native-reanimated");
    return {
        __esModule: true,
        ...actual,
        default: actual.default,
        withRepeat: (...args: unknown[]) => {
            mockWithRepeat(...args);
            return actual.withRepeat(...args);
        },
    };
});

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    mockReducedMotion = false;
    mockWithRepeat.mockClear();
});

async function render(skinId: AppSkinId, isSyncing: boolean) {
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(
            <AppSkinPreview skinId={skinId}>
                <StatsSyncStatusRow
                    updatedAt="2026-10-27T13:28:00Z"
                    isSyncing={isSyncing}
                />
            </AppSkinPreview>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

// On the light skin's open sky no opaque text colour reaches APCA Lc 75, so
// the row carries the Home card glass behind the Home secondary text (;
// `visual/verify-home.mjs` measures the lab row on the composited sky).
test.each<AppSkinId>(["current", "classic-dark"])(
    "the sync row puts solid Home secondary text on the Home card glass (%s)",
    async (skinId) => {
        const skin = APP_SKINS[skinId];
        const renderer = await render(skinId, true);
        const row = StyleSheet.flatten(
            renderer.root.findAll(
                (node) =>
                    node.type === View &&
                    node.props.testID === STATS_SYNC_ROW_TEST_ID,
            )[0].props.style,
        );
        expect(row.backgroundColor).toBe(skin.home.cardSurface);
        const texts = renderer.root.findAllByType(Text);
        expect(texts.map((node) => node.props.testID)).toEqual([
            `${STATS_SYNC_ROW_TEST_ID}-updated`,
            `${STATS_SYNC_ROW_TEST_ID}-syncing`,
        ]);
        for (const text of texts) {
            const style = StyleSheet.flatten(text.props.style);
            expect(style.color).toBe(skin.home.secondaryText);
            expect(style.opacity).toBeUndefined();
        }
        await act(async () => renderer.unmount());
    },
);

test("only the dot pulses while syncing; Reduce Motion keeps it still; idle has no dot", async () => {
    const dot = (renderer: ReturnType<typeof create>) =>
        renderer.root.findAll(
            (node) =>
                node.props.testID === `${STATS_SYNC_ROW_TEST_ID}-dot` &&
                typeof node.type !== "string",
        );

    const syncing = await render("current", true);
    expect(dot(syncing).length).toBeGreaterThan(0);
    expect(mockWithRepeat).toHaveBeenCalledTimes(1);
    await act(async () => syncing.unmount());

    mockWithRepeat.mockClear();
    mockReducedMotion = true;
    const reduced = await render("current", true);
    expect(dot(reduced).length).toBeGreaterThan(0);
    expect(mockWithRepeat).not.toHaveBeenCalled();
    await act(async () => reduced.unmount());

    const idle = await render("current", false);
    expect(dot(idle)).toHaveLength(0);
    expect(
        idle.root
            .findAllByType(Text)
            .map((node) => node.props.testID as string),
    ).toEqual([`${STATS_SYNC_ROW_TEST_ID}-updated`]);
    await act(async () => idle.unmount());
});
