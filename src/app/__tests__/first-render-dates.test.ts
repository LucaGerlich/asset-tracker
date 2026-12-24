import { globSync, readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TicketList } from "@/app/user/tickets/ui/TicketList";
import UsersSettingsTab from "@/app/admin/settings/ui/UsersSettingsTab";
import ManufacturersTable from "@/ui/manufacturers/ManufacturersTable";
import SuppliersTable from "@/ui/suppliers/SuppliersTable";
import LicencesTable from "@/ui/licences/LicencesTable";
import ConsumablesTable from "@/ui/consumables/ConsumablesTable";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/ConfirmDialog", () => ({
  useConfirm: () => vi.fn(),
  ConfirmDialog: () => null,
}));

/**
 * The server knows neither the reader's locale nor their time zone. It renders
 * the plain day, which the browser replaces once the page is interactive.
 */
const day = "2026-03-09";
const at = new Date(`${day}T12:00:00.000Z`);

const lists: [string, () => ReactElement][] = [
  [
    "tickets",
    () =>
      createElement(TicketList, {
        tickets: [
          {
            id: "t1",
            title: "Printer",
            status: "open",
            priority: "low",
            createdAt: at.toISOString(),
            comments: [],
          },
        ] as never,
        onTicketClick: () => {},
      }),
  ],
  [
    "users",
    () =>
      createElement(UsersSettingsTab, {
        users: [
          {
            userid: "u1",
            username: "jd",
            firstname: "J",
            lastname: "D",
            email: null,
            isadmin: false,
            canrequest: false,
            creation_date: at,
          },
        ],
      }),
  ],
  [
    "manufacturers",
    () =>
      createElement(ManufacturersTable, {
        items: [
          { manufacturerid: "m1", manufacturername: "M", creation_date: at },
        ],
        columns: [],
      } as never),
  ],
  [
    "suppliers",
    () =>
      createElement(SuppliersTable, {
        items: [{ supplierid: "s1", suppliername: "S", creation_date: at }],
        columns: [],
      } as never),
  ],
  [
    "licences",
    () =>
      createElement(LicencesTable, {
        data: [{ licenceid: "l1", expirationdate: at.toISOString() }],
        items: [{ licenceid: "l1", expirationdate: at.toISOString() }],
        manufacturers: [],
        suppliers: [],
        categories: [],
        users: [],
        columns: [],
      } as never),
  ],
  [
    "consumables",
    () =>
      createElement(ConsumablesTable, {
        items: [{ consumableid: "c1", consumablename: "C", purchasedate: at }],
        manufacturers: [],
        suppliers: [],
        categories: [],
        columns: [],
      } as never),
  ],
];

describe("dates in the first render", () => {
  it.each(lists)("%s: the server renders the plain day", (_name, list) => {
    expect(renderToString(list())).toContain(`>${day}</time>`);
  });
});

// A server component keeps what it rendered: the server's locale and time zone.
it("no server component formats a date itself", () => {
  const files = globSync("src/{app,components,ui}/**/*.tsx").filter((file) => {
    const source = readFileSync(file, "utf8");
    return (
      !/^["']use client["']/m.test(source) &&
      /new Date\([^)]*\)\s*\.toLocale\w*String\(/.test(source)
    );
  });
  expect(files).toEqual([]);
});
