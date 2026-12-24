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
  AUDIT_ACTIONS: { CREATE: "CREATE", UPDATE: "UPDATE" },
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: <T extends Record<string, unknown>>(
    where: T,
    orgId?: string | null,
  ) => ({ ...where, organizationId: orgId ?? null }),
}));

import { POST as create } from "@/app/api/procurement/requests/route";
import { PUT as update } from "@/app/api/procurement/requests/[id]/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

const ADMIN = "admin-uuid-001";
const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const params = { params: Promise.resolve({ id: REQUEST_ID }) };

// What the create form sends when the optional fields are left empty.
const formBody = {
  title: "Laptops",
  description: null,
  priority: "medium",
  notes: null,
  items: [
    {
      entityType: "asset",
      description: "Laptop",
      quantity: 1,
      estimatedUnitCost: 0,
    },
  ],
};

const withoutSupplier = {
  ...formBody,
  items: [{ ...formBody.items[0], supplierId: null, notes: null }],
};

describe("saving a purchase request", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.purchaseRequest.create.mockResolvedValue({
      id: REQUEST_ID,
      title: "Laptops",
    } as never);
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
      id: REQUEST_ID,
      status: "draft",
      requesterId: ADMIN,
      items: [],
    } as never);
    mockPrisma.purchaseRequest.update.mockResolvedValue({
      id: REQUEST_ID,
      title: "Laptops",
    } as never);
  });

  it.each([
    ["empty description and notes", formBody],
    ["a line without supplier and notes", withoutSupplier],
  ])("creates a request with %s", async (_name, body) => {
    const res = await create(
      createMockRequest("/api/procurement/requests", { method: "POST", body }),
    );
    expect(res.status).toBe(201);
  });

  it("updates a draft and clears description and notes", async () => {
    const res = await update(
      createMockRequest(`/api/procurement/requests/${REQUEST_ID}`, {
        method: "PUT",
        body: withoutSupplier,
      }),
      params,
    );
    expect(res.status).toBe(200);
    expect(mockPrisma.purchaseRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ description: null, notes: null }),
      }),
    );
  });

  it.each([
    ["POST", create],
    ["PUT", update],
  ])("%s answers invalid input with a text", async (method, handler) => {
    const res = await handler(
      createMockRequest("/api/procurement/requests", {
        method,
        body: { ...formBody, title: "x".repeat(256) },
      }),
      params,
    );
    const { status, body } = await parseResponse<{
      error: unknown;
      fields: Record<string, string[]>;
    }>(res);
    expect(status).toBe(400);
    expect(body.error).toBe("Validation failed");
    expect(body.fields.title).toHaveLength(1);
  });
});
