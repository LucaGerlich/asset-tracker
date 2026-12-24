import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue(null),
  scopeToOrganization: vi.fn().mockReturnValue({}),
}));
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
vi.mock("@/lib/email-ownership", () => ({
  assertEmailAssignable: vi.fn(async (email: string) => email),
}));
vi.mock("@/lib/licence-key-duplicate", () => ({
  licenceKeyExists: vi.fn().mockResolvedValue(false),
}));
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn().mockResolvedValue("hashed-password") },
}));

import { GET as exportCsv } from "@/app/api/export/route";
import { POST as importCsv } from "@/app/api/import/route";
import { decodeCsv, parseCsv } from "@/lib/csv";
import { matchColumns, type ImportEntity } from "@/lib/import-fields";
import { openLicenceKey, sealLicenceKey } from "@/lib/licence-key";
import { hasEffectivePermission } from "@/lib/api-auth";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const REF = "11111111-1111-4111-8111-111111111111";
const day = new Date("2025-02-01T00:00:00.000Z");
const price = new Prisma.Decimal("1299.50");
const awkward = 'Monitor 27" Büro, "Pro"';

/** Export the entity and import the file the way the import page does. */
async function roundTrip(exported: string, entity: ImportEntity) {
  const response = await exportCsv(
    new NextRequest(`http://localhost:3000/api/export?entity=${exported}`),
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  const { headers } = parseCsv(decodeCsv(bytes));
  const form = new FormData();
  form.set("file", new File([bytes], "export.csv", { type: "text/csv" }));
  form.set("entityType", entity);
  form.set("columnMapping", JSON.stringify(matchColumns(entity, headers)));
  const references =
    entity === "accessory"
      ? {
          manufacturerid: REF,
          supplierid: REF,
          statustypeid: REF,
          locationid: REF,
          modelid: REF,
          accessoriecategorytypeid: REF,
        }
      : entity === "consumable"
        ? {
            manufacturerid: REF,
            supplierid: REF,
            consumablecategorytypeid: REF,
          }
        : entity === "licence"
          ? {
              manufacturerid: REF,
              supplierid: REF,
              licencecategorytypeid: REF,
            }
          : {};
  form.set("defaults", JSON.stringify(references));
  const res = await importCsv(
    new NextRequest("http://localhost:3000/api/import", {
      method: "POST",
      body: form,
    }),
  );
  const job = (await res.json()) as { errors: unknown };
  expect(job.errors).toBeNull();
}

const firstCreated = (mock: { mock: { calls: unknown[][] } }) =>
  (mock.mock.calls[0][0] as { data: Record<string, unknown> }).data;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  vi.mocked(hasEffectivePermission).mockResolvedValue(true);
  mockPrisma.user.findUnique.mockResolvedValue({
    organizationId: "org-uuid-001",
  } as never);
  mockPrisma.importJob.create.mockResolvedValue({ id: "job-1" } as never);
  mockPrisma.importJob.update.mockImplementation((async (args: {
    data: Record<string, unknown>;
  }) => ({ id: "job-1", ...args.data })) as never);
  for (const model of [
    "manufacturer",
    "supplier",
    "statusType",
    "location",
    "model",
    "accessorieCategoryType",
    "consumableCategoryType",
    "licenceCategoryType",
  ] as const) {
    mockPrisma[model].findMany.mockResolvedValue([{}] as never);
  }
  mockPrisma.user.create.mockResolvedValue({ userid: "u2" } as never);
  mockPrisma.accounts.create.mockResolvedValue({} as never);
});

describe("an export can be imported again", () => {
  it("keeps the columns of assets", async () => {
    const asset = {
      assetname: awkward,
      assettag: "=T-1",
      serialnumber: "-S1",
      specs: "16 GB; 512 GB",
      notes: "line1\nline2",
      purchaseprice: price,
      purchasedate: day,
      mobile: true,
      requestable: false,
    };
    mockPrisma.asset.findMany.mockResolvedValueOnce([asset] as never);

    await roundTrip("assets", "asset");

    expect(firstCreated(mockPrisma.asset.create)).toMatchObject({
      ...asset,
      purchaseprice: 1299.5,
    });
  });

  it("keeps empty values of assets empty", async () => {
    const asset = {
      assetname: "A",
      assettag: "T",
      serialnumber: "S",
      specs: null,
      notes: null,
      purchaseprice: null,
      purchasedate: null,
      mobile: null,
      requestable: null,
    };
    mockPrisma.asset.findMany.mockResolvedValueOnce([asset] as never);

    await roundTrip("assets", "asset");

    expect(firstCreated(mockPrisma.asset.create)).toMatchObject(asset);
  });

  it("keeps the columns of accessories", async () => {
    const accessory = {
      accessoriename: awkward,
      accessorietag: "ACC-1",
      purchaseprice: price,
      purchasedate: day,
      requestable: true,
    };
    mockPrisma.accessories.findMany.mockResolvedValueOnce([accessory] as never);

    await roundTrip("accessories", "accessory");

    expect(firstCreated(mockPrisma.accessories.create)).toMatchObject({
      ...accessory,
      purchaseprice: 1299.5,
    });
  });

  it("keeps the columns of consumables", async () => {
    const consumable = {
      consumablename: awkward,
      quantity: 12,
      minQuantity: 7,
      purchaseprice: price,
      purchasedate: day,
    };
    mockPrisma.consumable.findMany.mockResolvedValueOnce([consumable] as never);

    await roundTrip("consumables", "consumable");

    expect(firstCreated(mockPrisma.consumable.create)).toMatchObject({
      ...consumable,
      purchaseprice: 1299.5,
    });
  });

  it("keeps the columns of licences", async () => {
    const licence = {
      licensedtoemail: "ada@example.test",
      purchaseprice: price,
      purchasedate: day,
      expirationdate: day,
      notes: awkward,
      requestable: true,
    };
    mockPrisma.licence.findMany.mockResolvedValueOnce([
      { ...licence, licencekey: sealLicenceKey("AB-12").licencekey },
    ] as never);

    await roundTrip("licences", "licence");

    const data = firstCreated(mockPrisma.licence.create);
    expect(data).toMatchObject({ ...licence, purchaseprice: 1299.5 });
    expect(openLicenceKey(data.licencekey as string)).toBe("AB-12");
  });

  it("keeps the columns of users", async () => {
    const user = {
      username: "ada",
      firstname: "Ada",
      lastname: "Lovelace-Büro",
      email: "ada@example.test",
      isadmin: true,
      canrequest: false,
    };
    mockPrisma.user.findMany.mockResolvedValueOnce([user] as never);

    await roundTrip("users", "user");

    expect(firstCreated(mockPrisma.user.create)).toMatchObject(user);
  });

  it("keeps a user whose username is their email address", async () => {
    const user = {
      username: "Grace@Example.test",
      firstname: "Grace",
      lastname: "Hopper",
      email: "grace@example.test",
      isadmin: false,
      canrequest: true,
    };
    mockPrisma.user.findMany.mockResolvedValueOnce([user] as never);

    await roundTrip("users", "user");

    expect(firstCreated(mockPrisma.user.create)).toMatchObject(user);
  });
});
