// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyRequestsWidget } from "@/components/dashboard/DashboardGrid";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (id: string, entityType: string, endDate: string | null) => ({
  id,
  entityType,
  entityName: `Item ${id}`,
  status: "approved",
  endDate,
  createdAt: "2020-01-01T00:00:00.000Z",
});

describe("My Requests widget", () => {
  it("shows a loan past its end date as overdue", async () => {
    const rows = [
      row("late", "asset", "2020-01-02T00:00:00.000Z"),
      row("open", "asset", null),
      row("used", "consumable", "2020-01-02T00:00:00.000Z"),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(rows)),
    );

    render(createElement(MyRequestsWidget));

    expect(await screen.findAllByText("Overdue")).toHaveLength(1);
    expect(screen.getAllByText("Approved")).toHaveLength(2);
  });
});
