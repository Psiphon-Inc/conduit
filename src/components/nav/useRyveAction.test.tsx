import { act, create } from "react-test-renderer";

import { useRyveAction } from "@/src/components/nav/useRyveAction";

const mockHandoff = jest.fn((_options: unknown) => ({
    onOpenRyve: mockOpen,
}));
const mockOpen = jest.fn();
const mockSource = { getSnapshot: jest.fn(), subscribe: jest.fn() };
jest.mock("@/src/components/ryve/useRyveHandoff", () => ({
    useRyveHandoff: (options: unknown) => mockHandoff(options),
}));
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({ hostedRyveClaimsSource: mockSource }),
}));

test("OAT and Settings › Rewards share the one handoff owner with the provider's live hosted claims", async () => {
    let action: ReturnType<typeof useRyveAction> | undefined;
    function Probe() {
        action = useRyveAction();
        return null;
    }
    await act(async () => {
        create(<Probe />);
    });
    // Platform, system linking and the claim bundle gate are the owner's
    // defaults (behaviour: ryve/useRyveHandoff.test, claimed identity set:
    // ryve/ryveIdentity.acceptance.test).
    expect(mockHandoff).toHaveBeenCalledWith({ hostedClaims: mockSource });
    expect(action?.onOpenRyve).toBe(mockOpen);
});
