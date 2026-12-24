import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
  toRecord: (row: object) => row,
  AUDIT_ACTIONS: { UPDATE: "UPDATE" },
  AUDIT_ENTITIES: { COMPONENT: "COMPONENT" },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
}));

import { PUT } from "@/app/api/components/route";
import { PUT as PUT_BY_ID } from "@/app/api/components/[id]/route";
import { createAuditLogWithDiff } from "@/lib/audit-log";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

const COMPONENT_ID = "11111111-1111-4111-8111-111111111111";

const existing = {
  id: COMPONENT_ID,
  name: "RAM",
  totalQuantity: 10,
  remainingQuantity: 7,
  organizationId: "org-uuid-001",
};

const put = (body: Record<string, unknown>) =>
  PUT(createMockRequest("/api/components", { method: "PUT", body }));

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.component.findFirst.mockResolvedValue(existing as never);
  mockPrisma.component.update.mockResolvedValue(existing as never);
  // The row lock, and the 3 of 10 that are checked out.
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  mockPrisma.componentCheckout.aggregate.mockResolvedValue({
    _sum: { quantity: 3 },
  } as never);
});

describe("PUT /api/components remainingQuantity", () => {
  it("does not touch stock when only the name changes", async () => {
    const res = await put({
      id: COMPONENT_ID,
      name: "RAM DDR5",
    });
    expect(res.status).toBe(200);
    expect(mockPrisma.component.update).toHaveBeenCalledWith({
      where: {
        id: COMPONENT_ID,
        organizationId: "org-uuid-001",
      },
      data: { name: "RAM DDR5" },
    });
  });

  it.each([-1, 1.5, "5"])(
    "rejects a non-integer/negative value %s",
    async (v) => {
      const res = await put({
        id: COMPONENT_ID,
        remainingQuantity: v,
      });
      expect(res.status).toBe(400);
      expect(mockPrisma.component.update).not.toHaveBeenCalled();
    },
  );

  it("rejects remainingQuantity above the existing total", async () => {
    const res = await put({
      id: COMPONENT_ID,
      remainingQuantity: 11,
    });
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(400);
    expect(body.error).toMatch(/remainingQuantity/);
    expect(mockPrisma.component.update).not.toHaveBeenCalled();
  });

  it("validates remainingQuantity against the new total when both change", async () => {
    const bad = await put({
      id: COMPONENT_ID,
      totalQuantity: 4,
      remainingQuantity: 5,
    });
    expect(bad.status).toBe(400);

    const ok = await put({
      id: COMPONENT_ID,
      totalQuantity: 20,
      remainingQuantity: 15,
    });
    expect(ok.status).toBe(200);
    expect(mockPrisma.component.update).toHaveBeenCalledWith({
      where: {
        id: COMPONENT_ID,
        organizationId: "org-uuid-001",
      },
      data: { totalQuantity: 20, remainingQuantity: 15 },
    });
  });

  it("still reconciles remaining when only the total changes", async () => {
    await put({
      id: COMPONENT_ID,
      totalQuantity: 20,
    });
    expect(mockPrisma.component.update).toHaveBeenCalledWith({
      where: {
        id: COMPONENT_ID,
        organizationId: "org-uuid-001",
      },
      data: { totalQuantity: 20, remainingQuantity: 17 },
    });
  });
});

describe("component updates and two editors", () => {
  const seen = new Date("2026-05-01T10:00:00.000Z");

  beforeEach(() => {
    mockPrisma.component.findFirst.mockResolvedValue({
      ...existing,
      updatedAt: seen,
    } as never);
  });

  const putById = (body: Record<string, unknown>) =>
    PUT_BY_ID(
      createMockRequest(`/api/components/${COMPONENT_ID}`, {
        method: "PUT",
        body,
      }),
      { params: Promise.resolve({ id: COMPONENT_ID }) },
    );

  it.each([
    ["PUT /api/components", (b: object) => put({ id: COMPONENT_ID, ...b })],
    ["PUT /api/components/[id]", (b: object) => putById({ ...b })],
  ])("%s refuses a change made on an older version", async (_, send) => {
    const stale = await parseResponse(
      await send({
        name: "RAM 32",
        _expectedVersion: "2026-04-30T10:00:00.000Z",
      }),
    );
    expect(stale.status).toBe(409);
    expect(mockPrisma.component.update).not.toHaveBeenCalled();

    const current = await send({
      name: "RAM 32",
      _expectedVersion: seen.toISOString(),
    });
    expect(current.status).toBe(200);
  });

  it("records the old and new values", async () => {
    await put({ id: COMPONENT_ID, name: "RAM 32" });

    expect(createAuditLogWithDiff).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "UPDATE",
        before: expect.objectContaining({ name: "RAM" }),
        after: expect.any(Object),
      }),
    );
  });
});
