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

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast }));

// A native select in place of the Radix one, which happy-dom cannot open.
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) =>
    createElement(
      "select",
      {
        "aria-label": "Found at",
        value,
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

import AuditScanClient from "@/app/audits/[id]/scan/ui/AuditScanClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const laptop = {
  id: "e-1",
  assetId: "a-1" as string | null,
  status: "unscanned",
  auditedAt: null,
  assetName: "Laptop",
  assetTag: "T-1",
};

function setup(entries = [laptop]) {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  render(
    createElement(AuditScanClient, {
      campaignId: "c-1",
      campaignName: "Q1",
      locations: [{ locationid: "loc-1", locationname: "Hamburg" }],
      entries,
    }),
  );
  return fetchMock;
}

const sent = (fetchMock: ReturnType<typeof setup>) => {
  const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return JSON.parse(String(init.body));
};

describe("marking an item during a scan", () => {
  it("marks it as missing", async () => {
    const fetchMock = setup();
    fireEvent.click(screen.getByRole("button", { name: "Missing: Laptop" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ assetId: "a-1", status: "missing" });
  });

  it("marks it as moved, with the location it was found at", async () => {
    const fetchMock = setup();
    fireEvent.click(screen.getByRole("button", { name: "Moved: Laptop" }));
    fireEvent.change(screen.getByLabelText("Found at"), {
      target: { value: "loc-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Mark as moved" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({
      assetId: "a-1",
      status: "moved",
      locationId: "loc-1",
    });
  });
});

describe("an item whose asset was deleted", () => {
  const deleted = { ...laptop, assetId: null };

  it("says so in its row", () => {
    setup([deleted]);

    expect(screen.getByText("Asset deleted, counts as missing")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Missing:/ })).toBeNull();
  });

  it("says so when its tag is typed in", async () => {
    const fetchMock = setup([deleted]);
    fireEvent.change(screen.getByPlaceholderText("Enter asset tag..."), {
      target: { value: "t-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Mark Found" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "T-1: Asset deleted, counts as missing",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
