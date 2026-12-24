import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import HistoryTimeline from "@/components/HistoryTimeline";

/** Older entries list only the names of the changed fields. */
describe("history entry with a list of changed field names", () => {
  it("shows no from/to block", () => {
    const html = renderToStaticMarkup(
      createElement(HistoryTimeline, {
        entityType: "component",
        entries: [
          {
            id: "1",
            action: "UPDATE",
            entity: "component",
            entityId: "c",
            details: JSON.stringify({
              name: "RAM",
              changes: ["name", "categoryId"],
            }),
            createdAt: new Date("2026-05-31T10:00:00.000Z"),
            user: null,
          },
        ],
      }),
    );

    expect(html).not.toContain("&rarr;");
    expect(html).not.toContain("→");
    expect(html).not.toContain("categoryId");
  });
});

describe("history entry without an author", () => {
  const render = (details: object) =>
    renderToStaticMarkup(
      createElement(HistoryTimeline, {
        entityType: "asset",
        entries: [
          {
            id: "1",
            action: "UPDATE",
            entity: "asset",
            entityId: "a",
            details: JSON.stringify(details),
            createdAt: new Date("2026-05-31T10:00:00.000Z"),
            user: null,
          },
        ],
      }),
    );

  it("says that the system made it", () => {
    expect(render({})).toContain("by the system");
  });

  it("names the automation rule that made it", () => {
    const html = render({
      automationRule: "Send to repair",
      changes: { status: { from: "Available", to: "In repair" } },
    });

    expect(html).toContain("by the automation rule Send to repair");
    expect(html).toContain("In repair");
  });
});
