import { StyleSheet, Text, View } from "react-native";
import { act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS, type AppSkinId } from "@/src/appearance/appSkins";
import {
    STATS_SYNC_ROW_TEST_ID,
    StatsSyncStatusRow,
} from "@/src/components/StatsSyncStatusRow";
import { CloudCard } from "@/src/components/home/CloudCard";
import { resolveCloudCapacity } from "@/src/components/home/homeStationModel";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";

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

// The row is a caption inside the Cloud card: the card's own surface sits
// behind it, so it paints no glass of its own and uses the card caption pair
// (`visual/verify-home.mjs` measures it inside the lab Cloud card).
test.each<AppSkinId>(["current", "classic-dark"])(
    "the sync row is a solid Home secondary-text caption with no glass of its own (%s)",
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
        expect(row.backgroundColor).toBeUndefined();
        const texts = renderer.root.findAllByType(Text);
        expect(texts.map((node) => node.props.testID)).toEqual([
            `${STATS_SYNC_ROW_TEST_ID}-updated`,
            `${STATS_SYNC_ROW_TEST_ID}-syncing`,
        ]);
        for (const text of texts) {
            const style = StyleSheet.flatten(text.props.style);
            expect(style.color).toBe(skin.home.secondaryText);
            expect(style.fontFamily).toBe("JuraMedium");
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

async function renderCloudCard({
    expanded,
    sync,
}: {
    expanded: boolean;
    sync: { updatedAt: string | null; isSyncing: boolean } | null;
}) {
    // Reduce Motion: the disclosure and the dot settle at once (no
    // animation frames left running after the test).
    mockReducedMotion = true;
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(
            <AppSkinPreview skinId="current">
                <CloudCard
                    expanded={expanded}
                    onToggle={() => {}}
                    capacity={resolveCloudCapacity({
                        publicConnected: 52,
                        personalConnected: 35,
                    })}
                    metricsPending={false}
                    sync={sync}
                />
            </AppSkinPreview>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

const hostIds = (renderer: ReturnType<typeof create>) =>
    renderer.root
        .findAll(
            (node) =>
                typeof node.type === "string" &&
                typeof node.props.testID === "string",
        )
        .map((node) => node.props.testID as string);

test("the expanded Cloud card ends with the sync caption, after the counts and the fixed-limit note", async () => {
    const renderer = await renderCloudCard({
        expanded: true,
        sync: { updatedAt: "2026-10-27T13:28:00Z", isSyncing: true },
    });
    const ids = hostIds(renderer);
    const body = renderer.root.find(
        (node) =>
            typeof node.type === "string" &&
            node.props.testID === "home-card-cloud-body",
    );
    expect(
        body.findAll(
            (node) =>
                typeof node.type === "string" &&
                node.props.testID === STATS_SYNC_ROW_TEST_ID,
        ),
    ).toHaveLength(1);
    // Reading order: PUBLIC, PERSONAL, then the caption (last in the card).
    const at = (id: string) => ids.indexOf(id);
    expect(at("home-cloud-public")).toBeGreaterThanOrEqual(0);
    expect(at("home-cloud-personal")).toBeGreaterThan(at("home-cloud-public"));
    expect(at(STATS_SYNC_ROW_TEST_ID)).toBeGreaterThan(
        at("home-cloud-personal"),
    );
    const texts = renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));
    expect(texts.at(-2)).toMatch(/^Updated /);
    expect(texts.at(-1)).toBe(translation.SYNCING_I18N.string);
    expect(texts.findIndex((text) => /99/.test(text))).toBeLessThan(
        texts.length - 2,
    );
    await act(async () => renderer.unmount());
});

test("no sync caption when the Cloud card is collapsed or Cloud stats never loaded", async () => {
    for (const props of [
        {
            expanded: false,
            sync: { updatedAt: "2026-10-27T13:28:00Z", isSyncing: false },
        },
        { expanded: true, sync: null },
    ]) {
        const renderer = await renderCloudCard(props);
        expect(hostIds(renderer)).not.toContain(STATS_SYNC_ROW_TEST_ID);
        await act(async () => renderer.unmount());
    }
});
