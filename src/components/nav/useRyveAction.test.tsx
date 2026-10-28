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
    useConduitActions: () => ({ hostedRyveClaim: mockClaim }),
}));

test("OAT and Settings › Rewards share the one handoff owner with the account's hosted claim", async () => {
    let action: ReturnType<typeof useRyveAction> | undefined;
    function Probe() {
        action = useRyveAction();
        return null;
    }
    await act(async () => {
        create(<Probe />);
    });
    // Platform, system linking and the persisted first-use flag are the
    // owner's defaults (behaviour: ryve/useRyveHandoff.test, :
    // ryve/ryveIdentity.g7.test).
    expect(mockHandoff).toHaveBeenCalledWith({ hostedClaim: mockClaim });
    expect(action?.onOpenRyve).toBe(mockOpen);
});
