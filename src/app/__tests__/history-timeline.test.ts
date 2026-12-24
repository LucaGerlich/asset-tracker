// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import HistoryTimeline from "@/components/HistoryTimeline";

afterEach(cleanup);

const show = (details: Record<string, unknown>) =>
  render(
    createElement(HistoryTimeline, {
      entityType: "user",
      entries: [
        {
          id: "log-1",
          action: "CREATE",
          entity: "ticket",
          entityId: "t-1",
          details: JSON.stringify(details),
          createdAt: "2026-12-01T10:00:00.000Z",
          user: null,
        },
      ],
    }),
  );

describe("a ticket in the history", () => {
  it("says that a comment was added", () => {
    show({ title: "Printer", commentId: "c-1" });

    expect(screen.getByText("Commented on ticket")).toBeTruthy();
    expect(screen.queryByText("ticket created")).toBeNull();
  });

  it("says that the ticket was created", () => {
    show({ title: "Printer" });

    expect(screen.getByText("ticket created")).toBeTruthy();
  });
});

describe("a date field in the history", () => {
  it.each([
    ["purchasedate", "2026-01-31T00:00:00.000Z"],
    ["Checked on (custom field)", "2026-01-31"],
  ])("shows the calendar day of %s, not the stored text", (field, stored) => {
    show({ changes: { [field]: { from: null, to: stored } } });

    const day = new Date("2026-01-31").toLocaleDateString(undefined, {
      timeZone: "UTC",
    });
    expect(screen.getByText(day)).toBeTruthy();
    expect(screen.queryByText(stored)).toBeNull();
  });

  it("shows a moment with its time in the reader's time zone", () => {
    const stored = "2027-02-10T09:00:00.000Z";
    show({ startDate: stored });

    expect(screen.getByText(new Date(stored).toLocaleString())).toBeTruthy();
  });
});
