import { act, create } from "react-test-renderer";

import { useRyveAction } from "@/src/components/nav/useRyveAction";

const mockHandoff = jest.fn((_options: unknown) => ({
    onOpenRyve: mockOpen,
}));
const mockOpen = jest.fn();
const mockClaim = { version: 1, key: "a".repeat(86) };
jest.mock("@/src/components/ryve/useRyveHandoff", () => ({
    useRyveHandoff: (options: unknown) => mockHandoff(options),
}));
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({ hostedRyveClaims: [mockClaim] }),
}));

test("OAT and Settings › Rewards share the one handoff owner with the snapshot's hosted claims", async () => {
    let action: ReturnType<typeof useRyveAction> | undefined;
    function Probe() {
        action = useRyveAction();
        return null;
    }
    await act(async () => {
        create(<Probe />);
    });
    // Platform, system linking, the persisted first-use flag and the claim
    // bundle gate are the owner's defaults (behaviour: ryve/useRyveHandoff.test, :
    // ryve/ryveIdentity.g7.test).
    expect(mockHandoff).toHaveBeenCalledWith({ hostedClaims: [mockClaim] });
    expect(action?.onOpenRyve).toBe(mockOpen);
});
