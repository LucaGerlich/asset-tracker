import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
    userId: "admin-uuid-001",
  }),
  scopeToOrganization: vi.fn((where: Record<string, unknown>) => ({
    ...where,
    organizationId: "org-uuid-001",
  })),
}));
vi.mock("@/lib/tenant-limits", () => ({
  checkAssetLimit: vi
    .fn()
    .mockResolvedValue({ allowed: true, current: 5, max: 100 }),
  checkUserLimit: vi.fn().mockResolvedValue({ allowed: true, max: -1 }),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  toRecord: vi.fn(() => ({})),
  AUDIT_ACTIONS: { CREATE: "create", UPDATE: "update" },
  AUDIT_ENTITIES: { ASSET: "asset" },
}));
vi.mock("@/lib/org-references", () => ({
  assetReferences: vi.fn(() => ({})),
  findForeignReference: vi.fn().mockResolvedValue(null),
  foreignReferenceError: vi.fn(),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn().mockResolvedValue("hashed-password") },
}));
vi.mock("@/lib/logger");

import { POST as addAsset } from "@/app/api/asset/addAsset/route";
import { POST as createAsset, PUT as updateAsset } from "@/app/api/asset/route";
import { POST as importCsv } from "@/app/api/import/route";
import prisma from "@/lib/prisma";
import { requirePermission } from "@/lib/api-auth";

const mockPrisma = vi.mocked(prisma, true);
const DUPLICATE = "An asset with this tag or serial number already exists";
const body = {
  assetname: "Laptop",
  assettag: "TAG-001",
  serialnumber: "SN-001",
};

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePermission).mockResolvedValue({
    id: "admin-uuid-001",
    isAdmin: true,
    organizationId: "org-uuid-001",
  } as never);
  mockPrisma.asset.create.mockResolvedValue({
    assetid: "a1",
    ...body,
    organizationId: "org-uuid-001",
  } as never);
  mockPrisma.user.findUnique.mockResolvedValue({
    organizationId: "org-uuid-001",
  } as never);
  mockPrisma.importJob.create.mockResolvedValue({ id: "job-1" } as never);
  mockPrisma.importJob.update.mockImplementation((async (args: {
    data: Record<string, unknown>;
  }) => ({ id: "job-1", ...args.data })) as never);
});

describe("asset tag and serial are unique per organization", () => {
  it("addAsset accepts a tag that another organization may already use", async () => {
    const res = await addAsset(
      createMockRequest("/api/asset/addAsset", { method: "POST", body }),
    );

    expect(res.status).toBe(201);
    // No cross-organization lookup: the database constraint is the only check.
    expect(mockPrisma.asset.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.asset.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.asset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        assettag: "TAG-001",
        organizationId: "org-uuid-001",
      }),
    });
  });

  it("addAsset answers a duplicate in the same organization with 409", async () => {
    mockPrisma.asset.create.mockRejectedValue(uniqueViolation());

    const res = await addAsset(
      createMockRequest("/api/asset/addAsset", { method: "POST", body }),
    );
    const parsed = await parseResponse<{ error: string }>(res);

    expect(parsed.status).toBe(409);
    expect(parsed.body.error).toBe(DUPLICATE);
  });

  it("POST /api/asset answers a duplicate with 409", async () => {
    mockPrisma.asset.create.mockRejectedValue(uniqueViolation());

    const res = await createAsset(
      createMockRequest("/api/asset", { method: "POST", body }),
    );
    const parsed = await parseResponse<{ error: string }>(res);

    expect(parsed.status).toBe(409);
    expect(parsed.body.error).toBe(DUPLICATE);
  });

  it("PUT /api/asset answers a duplicate with 409", async () => {
    const assetid = "550e8400-e29b-41d4-a716-446655440000";
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetid,
      assettag: "OLD",
      serialnumber: "OLD-SN",
      organizationId: "org-uuid-001",
    } as never);
    mockPrisma.asset.update.mockRejectedValue(uniqueViolation());

    const res = await updateAsset(
      createMockRequest("/api/asset", {
        method: "PUT",
        body: { assetid, assettag: "TAKEN" },
      }),
    );
    const parsed = await parseResponse<{ error: string }>(res);

    expect(parsed.status).toBe(409);
    expect(parsed.body.error).toBe(DUPLICATE);
  });

  it("import reports a duplicate asset row with the same message", async () => {
    mockPrisma.asset.create.mockRejectedValue(uniqueViolation());
    const form = new FormData();
    form.set(
      "file",
      new File(
        ["assetname,assettag,serialnumber\nLaptop,TAG-001,SN-001"],
        "assets.csv",
        { type: "text/csv" },
      ),
    );
    form.set("entityType", "asset");

    const res = await importCsv(
      new NextRequest("http://localhost:3000/api/import", {
        method: "POST",
        body: form,
      }),
    );
    const job = (await res.json()) as {
      errors: { row: number; error: string }[];
    };

    expect(job.errors).toEqual([{ row: 2, error: DUPLICATE }]);
  });
});
