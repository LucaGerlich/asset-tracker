// @vitest-environment happy-dom
import { createElement, type ReactNode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canRequest: () => false }),
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1" } } }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/app/assets/[id]/ui/AssetDetailActions", () => ({
  default: () => null,
}));
vi.mock("@/components/ReportProblemButton", () => ({ default: () => null }));
vi.mock("@/components/RequestItemDialog", () => ({ default: () => null }));

// A native select in place of the Radix one, which happy-dom cannot open.
vi.mock("@/components/ui/select", () => ({
  Select: ({
    onValueChange,
    children,
  }: {
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) =>
    createElement(
      "select",
      {
        "aria-label": "User",
        onChange: (e: { target: { value: string } }) =>
          onValueChange(e.target.value),
      },
      createElement("option", { value: "" }),
      children,
    ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => children,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) =>
    createElement("option", { value }, children),
}));

import AssetDetailHeader from "@/app/assets/[id]/ui/AssetDetailHeader";
import AssetCheckoutHistory from "@/app/assets/[id]/ui/AssetCheckoutHistory";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const statuses = [
  { statustypeid: "s-1", statustypename: "Available" },
  { statustypeid: "s-2", statustypename: "Retired" },
];

const header = (statustypeid: string) =>
  createElement(AssetDetailHeader, {
    asset: { assetid: "a-1", assetname: "Laptop", statustypeid },
    statuses,
    users: [],
    userAssets: [],
    isAdmin: false,
    canEdit: false,
    canCreate: false,
  });

describe("asset page after a change", () => {
  it("shows the new status next to the title", () => {
    const { rerender } = render(header("s-1"));
    expect(screen.getByText("Available")).toBeDefined();

    rerender(header("s-2"));

    expect(screen.getByText("Retired")).toBeDefined();
    expect(screen.queryByText("Available")).toBeNull();
  });

  it("reloads the page data after a check-out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json([])),
    );
    render(
      createElement(AssetCheckoutHistory, {
        assetId: "a-1",
        assetName: "Laptop",
        users: [{ userid: "user-2", firstname: "Ada", lastname: "Byron" }],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /check out/i }));
    fireEvent.change(screen.getByLabelText("User"), {
      target: { value: "user-2" },
    });
    const buttons = screen.getAllByRole("button", { name: /check ?out/i });
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("reloads the page data after a check-in", async () => {
    const open = {
      id: "c-1",
      status: "checked_out",
      checkoutDate: "2020-01-01",
      expectedReturn: null,
      checkedOutToUser: { firstname: "Ada", lastname: "Byron" },
      checkedOutByUser: { firstname: "Ada", lastname: "Byron" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json([open])),
    );
    render(
      createElement(AssetCheckoutHistory, {
        assetId: "a-1",
        assetName: "Laptop",
        users: [],
      }),
    );

    fireEvent.click(await screen.findByRole("button", { name: /check ?in/i }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("reloads the check-out history when the holder changes", async () => {
    const row = (firstname: string) => ({
      id: firstname,
      status: "checked_out",
      checkoutDate: "2020-01-01",
      expectedReturn: null,
      checkedOutToUser: { firstname, lastname: "Byron" },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json([row("Ada")]))
      .mockResolvedValueOnce(Response.json([row("Grace")]));
    vi.stubGlobal("fetch", fetchMock);
    const history = (holderId: string) =>
      createElement(AssetCheckoutHistory, {
        assetId: "a-1",
        assetName: "Laptop",
        users: [],
        holderId,
      });

    const { rerender } = render(history("user-2"));
    expect(await screen.findByText("Ada Byron")).toBeDefined();

    rerender(history("user-3"));

    expect(await screen.findByText("Grace Byron")).toBeDefined();
  });
});
