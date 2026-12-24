import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");

import prisma from "@/lib/prisma";
import { nameReferences } from "@/lib/audit-references";

const mockPrisma = vi.mocked(prisma, true);

const entry = (changes: Record<string, unknown>) => ({
  id: "log-1",
  details: JSON.stringify({ changes }),
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("nameReferences", () => {
  it("shows every reference of an asset by name", async () => {
    mockPrisma.statusType.findMany.mockResolvedValue([
      { statustypeid: "s-1", statustypename: "Available" },
      { statustypeid: "s-2", statustypename: "Retired" },
    ] as never);
    mockPrisma.model.findMany.mockResolvedValue([
      { modelid: "m-1", modelname: "X1" },
    ] as never);
    mockPrisma.location.findMany.mockResolvedValue([
      { locationid: "l-1", locationname: "Berlin" },
    ] as never);
    mockPrisma.supplier.findMany.mockResolvedValue([
      { supplierid: "u-1", suppliername: "Bechtle" },
    ] as never);
    mockPrisma.manufacturer.findMany.mockResolvedValue([
      { manufacturerid: "f-1", manufacturername: "Lenovo" },
    ] as never);
    mockPrisma.assetCategoryType.findMany.mockResolvedValue([
      { assetcategorytypeid: "c-1", assetcategorytypename: "Laptop" },
    ] as never);
    const stored = entry({
      statustypeid: { from: "s-1", to: "s-2" },
      modelid: { from: null, to: "m-1" },
      locationid: { from: "l-1", to: null },
      supplierid: { from: null, to: "u-1" },
      manufacturerid: { from: null, to: "f-1" },
      assetcategorytypeid: { from: "gone", to: "c-1" },
      notes: { from: "a", to: "b" },
    });
    const original = stored.details;

    const [shown] = await nameReferences([stored], "org-1");

    expect(JSON.parse(shown.details!).changes).toEqual({
      status: { from: "Available", to: "Retired" },
      model: { from: null, to: "X1" },
      location: { from: "Berlin", to: null },
      supplier: { from: null, to: "Bechtle" },
      manufacturer: { from: null, to: "Lenovo" },
      category: { from: "Deleted record", to: "Laptop" },
      notes: { from: "a", to: "b" },
    });
    expect(stored.details).toBe(original);
    expect(mockPrisma.location.findMany).toHaveBeenCalledWith({
      where: { locationid: { in: ["l-1"] }, organizationId: "org-1" },
    });
  });

  it("leaves other entries alone and looks nothing up", async () => {
    const entries = [
      { id: "1", details: null },
      { id: "2", details: "not json" },
      entry({ status: { from: "A", to: "B" } }),
    ];

    await expect(nameReferences(entries, "org-1")).resolves.toEqual(entries);
    expect(mockPrisma.statusType.findMany).not.toHaveBeenCalled();
  });
});

describe("nameReferences for the other items", () => {
  it("names what accessories, licences, consumables and components point at", async () => {
    mockPrisma.accessorieCategoryType.findMany.mockResolvedValue([
      {
        accessoriecategorytypeid: "ac-1",
        accessoriecategorytypename: "Dock",
      },
    ] as never);
    mockPrisma.licenceCategoryType.findMany.mockResolvedValue([
      { licencecategorytypeid: "lc-1", licencecategorytypename: "Office" },
    ] as never);
    mockPrisma.consumableCategoryType.findMany.mockResolvedValue([
      {
        consumablecategorytypeid: "cc-1",
        consumablecategorytypename: "Toner",
      },
    ] as never);
    mockPrisma.componentCategory.findMany.mockResolvedValue([
      { id: "co-1", name: "Memory" },
    ] as never);
    mockPrisma.user.findMany.mockResolvedValue([
      { userid: "p-1", firstname: "Ada", lastname: "Lovelace" },
    ] as never);
    mockPrisma.location.findMany.mockResolvedValue([
      { locationid: "l-1", locationname: "Berlin" },
    ] as never);
    mockPrisma.supplier.findMany.mockResolvedValue([
      { supplierid: "u-1", suppliername: "Bechtle" },
    ] as never);
    mockPrisma.manufacturer.findMany.mockResolvedValue([
      { manufacturerid: "f-1", manufacturername: "Lenovo" },
    ] as never);

    const shown = await nameReferences(
      [
        entry({ accessoriecategorytypeid: { from: null, to: "ac-1" } }),
        entry({ licencecategorytypeid: { from: null, to: "lc-1" } }),
        entry({ consumablecategorytypeid: { from: null, to: "cc-1" } }),
        entry({ categoryId: { from: null, to: "co-1" } }),
        entry({
          licenceduserid: { from: null, to: "p-1" },
          locationId: { from: null, to: "l-1" },
          supplierId: { from: null, to: "u-1" },
          manufacturerId: { from: null, to: "f-1" },
        }),
      ],
      "org-1",
    );

    const to = (name: string) => ({ from: null, to: name });
    expect(shown.map((e) => JSON.parse(e.details!).changes)).toEqual([
      { category: to("Dock") },
      { category: to("Office") },
      { category: to("Toner") },
      { category: to("Memory") },
      {
        "assigned user": to("Ada Lovelace"),
        location: to("Berlin"),
        supplier: to("Bechtle"),
        manufacturer: to("Lenovo"),
      },
    ]);
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: { userid: { in: ["p-1"] }, organizationId: "org-1" },
      select: { userid: true, firstname: true, lastname: true },
    });
  });
});
