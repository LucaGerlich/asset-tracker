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
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast }));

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
        "aria-label": "Person",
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

import KitCheckoutButton from "@/app/kits/[id]/ui/KitCheckoutButton";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function checkOut(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  render(
    createElement(KitCheckoutButton, {
      kitId: "kit-1",
      kitName: "Starter",
      users: [{ userid: "user-2", firstname: "Ada", lastname: "Byron" }],
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Check out" }));
  fireEvent.change(screen.getByLabelText("Person"), {
    target: { value: "user-2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check out kit" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  return fetchMock.mock.calls[0] as unknown as [string, RequestInit];
}

describe("kit check-out dialog", () => {
  it("checks the kit out to the chosen person", async () => {
    const [url, init] = await checkOut(new Response("{}", { status: 201 }));

    expect(url).toBe("/api/kits/kit-1/checkout");
    expect(JSON.parse(String(init.body))).toEqual({ userId: "user-2" });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("shows what is missing and keeps the dialog open", async () => {
    const error = "Nothing was checked out. Missing: 1 of 1 assets in Laptops.";
    await checkOut(new Response(JSON.stringify({ error }), { status: 409 }));

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      error,
    );
    expect(refresh).not.toHaveBeenCalled();
  });
});
