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
  useRouter: () => ({ refresh }),
}));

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
        "aria-label": "New Status",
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

import AssetLifecycle from "@/app/assets/[id]/ui/AssetLifecycle";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const props = {
  assetId: "asset-1",
  currentStatus: "Available",
  isAssigned: false,
  statuses: [{ statustypeid: "status-9", statustypename: "Retired" }],
  canEdit: true,
};

describe("asset status dialog", () => {
  it("sends the comment with the status change and leaves the notes alone", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(AssetLifecycle, props));

    fireEvent.click(screen.getByRole("button", { name: "Update Status" }));
    fireEvent.change(screen.getByLabelText("New Status"), {
      target: { value: "status-9" },
    });
    fireEvent.change(screen.getByLabelText("Comment (optional)"), {
      target: { value: "sent to recycling" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update Status" }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/asset/updateStatus");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({
      assetId: "asset-1",
      statusTypeId: "status-9",
      comment: "sent to recycling",
    });
  });

  it("offers no status change without the right to edit", () => {
    render(createElement(AssetLifecycle, { ...props, canEdit: false }));

    expect(screen.queryByRole("button", { name: "Update Status" })).toBeNull();
  });
});
