import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "create" },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));

import { POST as importCsv } from "@/app/api/import/route";
import { invalidateCacheByPrefix } from "@/lib/cache";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const REF = "11111111-1111-4111-8111-111111111111";

function importFile(
  entityType: string,
  content: string | Uint8Array<ArrayBuffer>,
  {
    mapping,
    defaults,
  }: {
    mapping?: Record<string, number>;
    defaults?: Record<string, string>;
  } = {},
) {
  const form = new FormData();
  form.set("file", new File([content], "rows.csv", { type: "text/csv" }));
  form.set("entityType", entityType);
  if (mapping) form.set("columnMapping", JSON.stringify(mapping));
  if (defaults) form.set("defaults", JSON.stringify(defaults));
  return importCsv(
    new NextRequest("http://localhost:3000/api/import", {
      method: "POST",
      body: form,
    }),
  );
}

const created = (mock: { mock: { calls: unknown[][] } }) =>
  mock.mock.calls.map((call) => (call[0] as { data: unknown }).data);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue({
    organizationId: "org-uuid-001",
  } as never);
  mockPrisma.importJob.create.mockResolvedValue({ id: "job-1" } as never);
  mockPrisma.importJob.update.mockImplementation((async (args: {
    data: Record<string, unknown>;
  }) => ({ id: "job-1", ...args.data })) as never);
  mockPrisma.asset.create.mockResolvedValue({} as never);
  mockPrisma.consumable.create.mockResolvedValue({} as never);
  mockPrisma.manufacturer.findMany.mockResolvedValue([{}] as never);
  mockPrisma.supplier.findMany.mockResolvedValue([{}] as never);
  mockPrisma.consumableCategoryType.findMany.mockResolvedValue([{}] as never);
});

const assetHeader =
  "assetname;assettag;serialnumber;purchaseprice;purchasedate;mobile\n";

describe("POST /api/import German values", () => {
  it("stores German prices, dates and yes/no values", async () => {
    const res = await importFile(
      "asset",
      assetHeader +
        "A;T1;S1;1.299,99;01.02.2025;ja\n" +
        "B;T2;S2;12,50 €;31.12.2025;nein\n",
    );

    expect(res.status).toBe(201);
    expect(created(mockPrisma.asset.create)).toMatchObject([
      { purchaseprice: 1299.99, purchasedate: day("2025-02-01"), mobile: true },
      { purchaseprice: 12.5, purchasedate: day("2025-12-31"), mobile: false },
    ]);
  });

  it.each([
    ["price", "A;T1;S1;1.299;;\n", /Purchase Price[\s\S]*row 2[\s\S]*"1\.299"/],
    [
      "date",
      "A;T1;S1;;03/04/2025;\n",
      /purchasedate[\s\S]*row 2[\s\S]*"03\/04\/2025"/,
    ],
  ])(
    "refuses the file for an ambiguous %s and names it",
    async (_label, row, message) => {
      const res = await importFile("asset", assetHeader + row);
      const body = (await res.json()) as { error: string };

      expect(res.status).toBe(400);
      expect(body.error).toMatch(message);
      expect(mockPrisma.asset.create).not.toHaveBeenCalled();
      expect(mockPrisma.importJob.create).not.toHaveBeenCalled();
    },
  );

  it("imports the good rows and names row and field of the others", async () => {
    const res = await importFile(
      "asset",
      assetHeader +
        "A;T1;S1;abc;31.02.2025;vielleicht\n;T2;S2;;;\nC;T3;S3;;;\n",
    );
    const job = (await res.json()) as {
      successCount: number;
      errorCount: number;
      errors: { row: number; error: string }[];
    };

    expect(job.successCount).toBe(1);
    expect(job.errorCount).toBe(2);
    expect(job.errors[0].row).toBe(2);
    expect(job.errors[0].error).toMatch(
      /Purchase Price: "abc"[\s\S]*Purchase Date: "31\.02\.2025"[\s\S]*Mobile: "vielleicht"/,
    );
    expect(job.errors[1]).toEqual({
      row: 3,
      error: "Asset Name is required.",
    });
  });

  it("keeps quotes, line breaks and Windows-1252 umlauts", async () => {
    const file = Buffer.from(
      'assetname,assettag,serialnumber,notes\n"Monitor 27"" Büro",T1,S1,"line1\nline2"\n',
      "latin1",
    );

    await importFile("asset", new Uint8Array(file));

    expect(created(mockPrisma.asset.create)).toMatchObject([
      { assetname: 'Monitor 27" Büro', notes: "line1\nline2" },
    ]);
  });

  it.each([
    ["with a column mapping", { consumablename: 0, minQuantity: 2 }],
    ["by header", undefined],
  ])("keeps the minimum quantity %s", async (_label, mapping) => {
    await importFile(
      "consumable",
      "consumablename,quantity,minQuantity\nToner,10,7\n",
      {
        mapping,
        defaults: {
          manufacturerid: REF,
          supplierid: REF,
          consumablecategorytypeid: REF,
        },
      },
    );

    expect(created(mockPrisma.consumable.create)).toMatchObject([
      { minQuantity: 7 },
    ]);
  });
});

describe("POST /api/import references", () => {
  const consumable = "consumablename\nToner\n";

  it("assigns nothing the user did not choose", async () => {
    const res = await importFile("consumable", consumable);
    const body = (await res.json()) as { error: string };

    expect(res.status).toBe(400);
    expect(body.error).toBe(
      "Choose a default manufacturer, supplier and category: the file has no column for them.",
    );
    expect(mockPrisma.consumable.create).not.toHaveBeenCalled();
    expect(mockPrisma.manufacturer.findFirst).not.toHaveBeenCalled();
  });

  it("refuses a default from another organization", async () => {
    mockPrisma.supplier.findMany.mockResolvedValue([]);

    const res = await importFile("consumable", consumable, {
      defaults: {
        manufacturerid: REF,
        supplierid: REF,
        consumablecategorytypeid: REF,
      },
    });

    expect(res.status).toBe(400);
    expect(mockPrisma.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          supplierid: { in: [REF] },
          organizationId: "org-uuid-001",
        },
      }),
    );
    expect(mockPrisma.consumable.create).not.toHaveBeenCalled();
  });

  it.each([
    ["not an id", { supplierid: "x" }],
    ["an unknown key", { organizationId: REF }],
    ["a filter object", { supplierid: { not: "" } as unknown as string }],
  ])("refuses defaults that are %s", async (_label, defaults) => {
    const res = await importFile("consumable", consumable, { defaults });
    const body = (await res.json()) as { error: unknown };

    expect(res.status).toBe(400);
    expect(typeof body.error).toBe("string");
  });
});

describe("POST /api/import caches", () => {
  it("clears the asset caches after an import", async () => {
    await importFile("asset", "assetname,assettag,serialnumber\nA,T,S\n");

    expect(
      vi.mocked(invalidateCacheByPrefix).mock.calls.map(([prefix]) => prefix),
    ).toEqual(["assets_all", "asset_count", "asset_status_distribution"]);
  });
});
