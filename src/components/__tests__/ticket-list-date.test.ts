import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TicketList } from "@/app/user/tickets/ui/TicketList";

/** The server knows neither the reader's time zone nor their locale. */
describe("ticket list rendered on the server", () => {
  it("shows the plain UTC day", () => {
    const html = renderToStaticMarkup(
      createElement(TicketList, {
        onTicketClick: () => {},
        tickets: [
          {
            id: "1",
            title: "T",
            status: "new",
            priority: "low",
            createdAt: "2026-05-31T23:00:00.000Z",
            comments: [],
          } as never,
        ],
      }),
    );

    expect(html).toContain(">2026-05-31</time>");
  });
});
