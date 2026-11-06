import { act, create } from "react-test-renderer";

import { useRyveAction } from "@/src/components/nav/useRyveAction";

const mockHandoff = jest.fn((_options: unknown) => ({
    onOpenRyve: mockOpen,
}));
const mockOpen = jest.fn();
const mockSource = { getSnapshot: jest.fn(), subscribe: jest.fn() };
const mockClaimStatus = { getSnapshot: jest.fn(), subscribe: jest.fn() };
const mockRouter = {
    push: jest.fn(),
    replace: jest.fn(),
    dismissAll: jest.fn(),
    dismissTo: jest.fn(),
};
let mockPath = "/";
let mockRoot: unknown = {
    routes: [{ name: "(app)", state: { routes: [{ name: "index" }] } }],
};
jest.mock("expo-router", () => ({
    useRouter: () => mockRouter,
    usePathname: () => mockPath,
    useRootNavigationState: () => mockRoot,
}));
jest.mock("@/src/components/ryve/useRyveHandoff", () => ({
    useRyveHandoff: (options: unknown) => mockHandoff(options),
}));
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({
        hostedRyveClaimsSource: mockSource,
        ryveClaimStatus: mockClaimStatus,
    }),
}));

beforeEach(() => {
    mockHandoff.mockClear();
    for (const fn of Object.values(mockRouter)) fn.mockClear();
});

async function probe() {
    let action: ReturnType<typeof useRyveAction> | undefined;
    function Probe() {
        action = useRyveAction();
        return null;
    }
    await act(async () => {
        create(<Probe />);
    });
    return action;
}

type HandoffOptions = { openSettings?: () => void };
const lastOptions = () =>
    mockHandoff.mock.calls.at(-1)?.[0] as HandoffOptions | undefined;

test("OAT and Settings › Rewards share the one handoff owner with the provider's live hosted claims and claim status", async () => {
    mockPath = "/";
    const action = await probe();
    // Platform, system linking and the claim bundle gate are the owner's
    // defaults (behaviour: ryve/useRyveHandoff.test, claimed identity set:
    // ryve/ryveIdentity.acceptance.test).
    expect(mockHandoff).toHaveBeenCalledWith({
        hostedClaims: mockSource,
        claimStatus: mockClaimStatus,
        openSettings: expect.any(Function),
    });
    expect(action?.onOpenRyve).toBe(mockOpen);
});

test("the claimed state's Settings link switches to the Settings tab like the navigation", async () => {
    mockPath = "/";
    await probe();
    lastOptions()?.openSettings?.();
    expect(mockRouter.push).toHaveBeenCalledWith("/(app)/settings");

    mockRouter.push.mockClear();
    mockPath = "/hosted-dashboard";
    mockRoot = {
        routes: [
            {
                name: "(app)",
                state: {
                    routes: [{ name: "index" }, { name: "hosted-dashboard" }],
                },
            },
        ],
    };
    await probe();
    lastOptions()?.openSettings?.();
    expect(mockRouter.dismissAll).toHaveBeenCalled();
    expect(mockRouter.push).toHaveBeenCalledWith("/(app)/settings");
});

test("on the Settings tab the claimed state offers no Settings link", async () => {
    mockPath = "/settings";
    await probe();
    expect(lastOptions()?.openSettings).toBeUndefined();
});
