import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import HistoryTimeline from "@/components/HistoryTimeline";

/**
 * The server does not know the reader's time zone or date format, so what it
 * renders must not depend on its own.
 */
describe("dates in the history, as the server renders them", () => {
  it("are plain UTC days", () => {
    const html = renderToStaticMarkup(
      createElement(HistoryTimeline, {
        entityType: "asset",
        entries: [
          {
            id: "1",
            action: "UPDATE",
            entity: "asset",
            entityId: "a",
            details: null,
            createdAt: new Date("2026-05-31T23:30:00.000Z"),
            user: null,
          },
        ],
      }),
    );

    expect(html).toContain("2026-05-31");
    expect(html).not.toMatch(/\d{1,2}[./]\d{1,2}[./]\d{4}/);
  });
});
