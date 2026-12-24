import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
    userId: "admin-uuid-001",
  }),
  scopeToOrganization: (where: object) => where,
}));

import { PUT as putAsset } from "@/app/api/asset/route";
import { PUT as updateStatus } from "@/app/api/asset/updateStatus/route";
import prisma from "@/lib/prisma";
import { createAuditLogWithDiff } from "@/lib/audit-log";

const mockPrisma = vi.mocked(prisma, true);
const ASSET_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AVAILABLE = "11111111-1111-4111-8111-111111111111";
const RETIRED = "22222222-2222-4222-8222-222222222222";

const put = async (
  handler: typeof putAsset | typeof updateStatus,
  body: Record<string, unknown>,
) =>
  parseResponse<{ error?: string; fields?: Record<string, string[]> }>(
    await handler(
      createMockRequest("/api/asset", { method: "PUT", body }) as never,
    ),
  );

/** A workflow that only allows Available -> (nothing that is Retired). */
function givenWorkflow(allowed: boolean) {
  mockPrisma.status_transitions.count.mockResolvedValue(1);
  mockPrisma.status_transitions.findFirst.mockResolvedValue(
    allowed ? ({ id: "t" } as never) : null,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  const asset = { assetid: ASSET_ID, statustypeid: AVAILABLE };
  mockPrisma.asset.findFirst.mockResolvedValue(asset as never);
  mockPrisma.asset.findUnique.mockResolvedValue(asset as never);
  mockPrisma.asset.update.mockResolvedValue(asset as never);
  mockPrisma.statusType.findMany.mockResolvedValue([
    { statustypeid: RETIRED },
  ] as never);
  mockPrisma.statusType.findFirst.mockResolvedValue({
    statustypeid: RETIRED,
  } as never);
});

describe("PUT /api/asset and the status workflow", () => {
  it("refuses a status change the workflow does not allow", async () => {
    givenWorkflow(false);
    const { status, body } = await put(putAsset, {
      assetid: ASSET_ID,
      statustypeid: RETIRED,
    });
    expect(status).toBe(400);
    expect(body.error).toBe("This status transition is not allowed");
    expect(mockPrisma.asset.update).not.toHaveBeenCalled();
  });

  it("checks the status it reads while holding the asset", async () => {
    givenWorkflow(true);

    await put(putAsset, { assetid: ASSET_ID, statustypeid: RETIRED });

    const [locked] = mockPrisma.$queryRaw.mock.invocationCallOrder;
    expect(locked).toBeLessThan(
      mockPrisma.asset.findUnique.mock.invocationCallOrder[0],
    );
    expect(
      mockPrisma.asset.findUnique.mock.invocationCallOrder[0],
    ).toBeLessThan(mockPrisma.asset.update.mock.invocationCallOrder[0]);
  });

  it("does not let an empty status sidestep the workflow", async () => {
    givenWorkflow(false);
    const { status } = await put(putAsset, {
      assetid: ASSET_ID,
      statustypeid: null,
    });
    expect(status).toBe(400);
  });

  it("saves an edit that keeps the current status", async () => {
    givenWorkflow(false);
    const { status } = await put(putAsset, {
      assetid: ASSET_ID,
      assetname: "Dock",
      statustypeid: AVAILABLE,
    });
    expect(status).toBe(200);
  });

  it("saves an allowed status change", async () => {
    givenWorkflow(true);
    const { status } = await put(putAsset, {
      assetid: ASSET_ID,
      statustypeid: RETIRED,
    });
    expect(status).toBe(200);
  });
});

describe("PUT /api/asset/updateStatus with a comment", () => {
  beforeEach(() => {
    mockPrisma.status_transitions.count.mockResolvedValue(0);
    mockPrisma.statusType.findMany.mockResolvedValue([
      { statustypeid: AVAILABLE, statustypename: "Available" },
      { statustypeid: RETIRED, statustypename: "Retired" },
    ] as never);
  });

  it("holds the asset before it reads the status", async () => {
    await put(updateStatus, { assetId: ASSET_ID, statusTypeId: RETIRED });

    expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.asset.findUnique.mock.invocationCallOrder[0],
    );
  });

  it("records the comment in the history and leaves the notes alone", async () => {
    const { status } = await put(updateStatus, {
      assetId: ASSET_ID,
      statusTypeId: RETIRED,
      comment: "  sent to recycling ",
    });
    expect(status).toBe(200);
    expect(mockPrisma.asset.update).toHaveBeenCalledWith({
      where: { assetid: ASSET_ID, organizationId: "org-uuid-001" },
      data: { statustypeid: RETIRED, change_date: expect.any(Date) },
    });
    expect(createAuditLogWithDiff).toHaveBeenCalledWith({
      userId: "admin-uuid-001",
      action: "UPDATE",
      entity: "asset",
      entityId: ASSET_ID,
      before: { status: "Available" },
      after: { status: "Retired" },
      details: expect.objectContaining({ comment: "sent to recycling" }),
    });
  });

  it("refuses a comment that is not a short text", async () => {
    for (const comment of [42, "x".repeat(1001)]) {
      const { status, body } = await put(updateStatus, {
        assetId: ASSET_ID,
        statusTypeId: RETIRED,
        comment,
      });
      expect(status).toBe(400);
      expect(body.fields).toHaveProperty("comment");
    }
    expect(mockPrisma.asset.update).not.toHaveBeenCalled();
  });
});
