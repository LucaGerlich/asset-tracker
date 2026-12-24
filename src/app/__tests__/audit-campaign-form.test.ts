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

const router = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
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

import AuditCampaignForm from "@/app/audits/create/ui/AuditCampaignForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function setup() {
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ id: "c-1" }), { status: 201 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(
    createElement(AuditCampaignForm, {
      locations: [{ locationid: "loc-1", locationname: "Hamburg" }],
      categories: [
        { assetcategorytypeid: "cat-1", assetcategorytypename: "Laptops" },
      ],
    }),
  );
  fireEvent.change(screen.getByLabelText("Campaign Name *"), {
    target: { value: "Q1" },
  });
  return fetchMock;
}

const scope = () => screen.getAllByRole("combobox")[0];
const submit = () =>
  fireEvent.submit(
    screen.getByRole("button", { name: "Create Campaign" }).closest("form")!,
  );
const sentBody = (fetchMock: ReturnType<typeof setup>) => {
  const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return JSON.parse(String(init.body));
};

describe("new audit form", () => {
  it("offers locations by name and sends the chosen one", async () => {
    const fetchMock = setup();
    fireEvent.change(scope(), { target: { value: "location" } });
    fireEvent.change(screen.getAllByRole("combobox")[1], {
      target: { value: "loc-1" },
    });
    screen.getByRole("option", { name: "Hamburg" });
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock)).toMatchObject({
      scopeType: "location",
      scopeId: "loc-1",
    });
  });

  it("forgets the chosen place after switching back to all assets", async () => {
    const fetchMock = setup();
    fireEvent.change(scope(), { target: { value: "location" } });
    fireEvent.change(screen.getAllByRole("combobox")[1], {
      target: { value: "loc-1" },
    });
    fireEvent.change(scope(), { target: { value: "all" } });
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock)).not.toHaveProperty("scopeId");
  });
});
