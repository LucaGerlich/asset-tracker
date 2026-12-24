// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import SavedFilters from "@/components/SavedFilters";

const view = {
  id: "v1",
  name: "Laptops",
  entity: "asset",
  filters: JSON.stringify({ search: "ThinkPad" }),
  isDefault: true,
  isGlobal: false,
};

async function open(address: string) {
  window.history.replaceState(null, "", address);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => [view] }),
  );
  const onApplyFilter = vi.fn();
  const screen = render(
    createElement(SavedFilters, {
      entity: "asset",
      currentFilters: {},
      onApplyFilter,
    }),
  );
  // The count shows once the views are loaded.
  await waitFor(() => expect(screen.getByText("1")).toBeTruthy());
  return onApplyFilter;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the default saved view", () => {
  it("applies when the page is opened without parameters", async () => {
    expect(await open("/assets")).toHaveBeenCalledWith({ search: "ThinkPad" });
  });

  it("leaves an opened link as it is", async () => {
    expect(await open("/assets?search=HUNT-T1")).not.toHaveBeenCalled();
  });
});
