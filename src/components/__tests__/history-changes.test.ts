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
