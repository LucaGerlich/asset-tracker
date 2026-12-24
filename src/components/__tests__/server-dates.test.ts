import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));

import AuditCampaignsTable from "@/app/audits/ui/AuditCampaignsTable";
import { TicketCard } from "@/app/admin/tickets/ui/TicketCard";
import ReservationsCalendarClient from "@/app/reservations/ReservationsCalendarClient";

/**
 * The server does not know the reader's time zone or date format, so what it
 * renders must not depend on its own.
 */
const localFormat = /\d{1,2}[./]\d{1,2}[./]\d{4}/;

describe("dates as the server renders them", () => {
  it("audit campaigns show the due day as stored", () => {
    const html = renderToStaticMarkup(
      createElement(AuditCampaignsTable, {
        canCreate: false,
        canDelete: false,
        campaigns: [
          {
            id: "1",
            name: "Yearly",
            status: "active",
            scopeType: "all",
            dueDate: "2026-05-31T00:00:00.000Z",
            _count: { entries: 0 },
            creator: { firstname: "A", lastname: "B" },
          },
        ] as never,
      }),
    );

    expect(html).toContain("2026-05-31");
    expect(html).not.toMatch(localFormat);
  });

  it("ticket cards show the plain UTC day", () => {
    const html = renderToStaticMarkup(
      createElement(TicketCard, {
        onClick: () => {},
        ticket: {
          id: "1",
          title: "Broken",
          description: null,
          priority: "low",
          status: "new",
          createdAt: "2026-05-31T23:30:00.000Z",
          creator: { firstname: "A", lastname: "B" },
          assignee: null,
          _count: { comments: 0 },
        } as never,
      }),
    );

    expect(html).toContain("2026-05-31");
    expect(html).not.toMatch(localFormat);
  });

  // Month, today and the day of each booking all depend on the reader.
  it("the booking calendar is left to the browser", () => {
    const html = renderToStaticMarkup(
      createElement(ReservationsCalendarClient, { reservations: [] }),
    );

    expect(html).not.toContain("Previous month");
  });
});
