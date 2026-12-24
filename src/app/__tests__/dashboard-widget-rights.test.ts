// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DashboardGrid from "@/components/dashboard/DashboardGrid";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saved = ["assetsByStatus", "recentActivity"].map((widgetType, i) => ({
  id: `w${i}`,
  widgetType,
  position: i,
  visible: true,
  config: null,
}));

function stubFetch() {
  const fetch = vi.fn(async (url: string) =>
    Response.json(url === "/api/dashboard/widgets" ? saved : { data: [] }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("dashboard widgets and rights", () => {
  it("leaves out recent activity without the right to view audit logs", async () => {
    const fetch = stubFetch();

    render(
      createElement(DashboardGrid, {
        isAdmin: false,
        permissions: ["asset:view"],
        statusData: [{ name: "Active", value: 3 }],
      }),
    );

    expect(await screen.findByText("Assets by Status")).toBeTruthy();
    expect(screen.queryByText("Recent Activity")).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/api/dashboard/widgets",
    ]);
  });

  it("shows the status distribution in its widget", async () => {
    stubFetch();

    render(
      createElement(DashboardGrid, {
        statusData: [{ name: "Active", value: 3 }],
      }),
    );

    expect(await screen.findByText("Active: 3")).toBeTruthy();
    expect(screen.queryByText(/see chart above/)).toBeNull();
  });

  it("leaves out the status widget without the right to view assets", async () => {
    stubFetch();

    render(createElement(DashboardGrid, { isAdmin: false, permissions: [] }));

    expect(await screen.findByText("Custom Widgets")).toBeTruthy();
    expect(screen.queryByText("Assets by Status")).toBeNull();
  });
});
