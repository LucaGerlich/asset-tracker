import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/rbac", () => ({ hasPermission: vi.fn() }));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "CREATE", UPDATE: "UPDATE", DELETE: "DELETE" },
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

import {
  GET as listRequests,
  POST as create,
} from "@/app/api/procurement/requests/route";
import {
  DELETE as remove,
  GET as getRequest,
  PUT as update,
} from "@/app/api/procurement/requests/[id]/route";
import { POST as approve } from "@/app/api/procurement/requests/[id]/approve/route";
import { POST as reject } from "@/app/api/procurement/requests/[id]/reject/route";
import { POST as submit } from "@/app/api/procurement/requests/[id]/submit/route";
import { requirePermission } from "@/lib/api-auth";
import prisma from "@/lib/prisma";
import { createAuditLog } from "@/lib/audit-log";
import { hasPermission } from "@/lib/rbac";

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
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    mockPrisma.purchaseRequest.findUniqueOrThrow.mockResolvedValue({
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
    expect(mockPrisma.purchaseRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REQUEST_ID, status: "draft" },
        data: expect.objectContaining({ description: null, notes: null }),
      }),
    );
  });

  it("leaves a request alone that was submitted in the meantime", async () => {
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 0,
    } as never);
    mockPrisma.purchaseRequest.deleteMany.mockResolvedValue({
      count: 0,
    } as never);
    const url = `/api/procurement/requests/${REQUEST_ID}`;

    const edited = await update(
      createMockRequest(url, { method: "PUT", body: formBody }),
      params,
    );
    const deleted = await remove(
      createMockRequest(url, { method: "DELETE" }),
      params,
    );

    expect(edited.status).toBe(409);
    expect(deleted.status).toBe(409);
    expect(mockPrisma.purchaseRequestItem.deleteMany).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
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

const decide = (handler: typeof approve) =>
  handler(
    createMockRequest(`/api/procurement/requests/${REQUEST_ID}/decision`, {
      method: "POST",
      body: { reason: "Too expensive" },
    }),
    params,
  );

const stored = (status: string, requesterId: string) =>
  mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
    id: REQUEST_ID,
    title: "Laptops",
    status,
    requesterId,
    notes: null,
    _count: { items: 1 },
  } as never);

describe.each([
  ["approve", approve, "pending_approval", "someone-else"],
  ["reject", reject, "pending_approval", "someone-else"],
  ["submit", submit, "draft", ADMIN],
])("%s", (_name, handler, from, requesterId) => {
  beforeEach(() => {
    vi.clearAllMocks();
    stored(from, requesterId);
    mockPrisma.purchaseRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
      requester: { firstname: "A", lastname: "B" },
    } as never);
  });

  it("changes the status only from the expected one", async () => {
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 1,
    } as never);

    const res = await decide(handler);

    expect(res.status).toBe(200);
    expect(mockPrisma.purchaseRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: REQUEST_ID,
          organizationId: "org-uuid-001",
          status: from,
        },
      }),
    );
    expect(mockPrisma.purchaseRequest.update).not.toHaveBeenCalled();
  });

  it("answers 409 to the loser of a race and audits nothing", async () => {
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 0,
    } as never);

    const res = await decide(handler);
    const { status, body } = await parseResponse<{ error: string }>(res);

    expect(status).toBe(409);
    expect(body.error).toMatch(/no longer/);
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});

describe("deciding on your own request", () => {
  const member = {
    id: "member-1",
    isAdmin: false,
    organizationId: "org-uuid-001",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    stored("pending_approval", member.id);
    vi.mocked(requirePermission).mockResolvedValue(member as never);
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    mockPrisma.purchaseRequest.findUniqueOrThrow.mockResolvedValue({
      id: REQUEST_ID,
    } as never);
  });

  it("refuses approval by the requester", async () => {
    const res = await decide(approve);
    const { status, body } = await parseResponse<{ error: string }>(res);

    expect(status).toBe(403);
    expect(body.error).toBe(
      "You cannot approve your own request. Ask another approver.",
    );
    expect(mockPrisma.purchaseRequest.updateMany).not.toHaveBeenCalled();
  });

  it("lets an administrator approve their own request", async () => {
    vi.mocked(requirePermission).mockResolvedValue({
      ...member,
      isAdmin: true,
    } as never);

    expect((await decide(approve)).status).toBe(200);
  });

  it("still lets the requester withdraw it", async () => {
    expect((await decide(reject)).status).toBe(200);
  });
});

describe("GET /api/procurement/requests/[id]", () => {
  it("returns the approver and the linked orders", async () => {
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
      id: REQUEST_ID,
    } as never);

    await getRequest(
      createMockRequest(`/api/procurement/requests/${REQUEST_ID}`),
      params,
    );

    expect(mockPrisma.purchaseRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          approver: expect.anything(),
          purchaseOrders: {
            select: { id: true, poNumber: true, status: true },
            orderBy: { poNumber: "asc" },
          },
        }),
      }),
    );
  });
});

describe("whose purchase requests a viewer sees", () => {
  const member = { id: "member-1", isAdmin: false, organizationId: "org-1" };

  const seenBy = async (granted: string[]) => {
    vi.clearAllMocks();
    vi.mocked(requirePermission).mockResolvedValue(member as never);
    vi.mocked(hasPermission).mockImplementation(async (_id, permission) =>
      granted.includes(permission),
    );
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue(null);
    mockPrisma.purchaseRequest.findMany.mockResolvedValue([]);
    await listRequests(createMockRequest("/api/procurement/requests"));
    await getRequest(
      createMockRequest(`/api/procurement/requests/${REQUEST_ID}`),
      params,
    );
    return [
      mockPrisma.purchaseRequest.findMany.mock.calls[0][0]?.where,
      mockPrisma.purchaseRequest.findFirst.mock.calls[0][0]?.where,
    ];
  };

  it("limits the list and a single request to the viewer's own", async () => {
    for (const where of await seenBy([])) {
      expect(where).toMatchObject({ requesterId: "member-1" });
    }
  });

  it.each([
    "procurement:approve",
    "procurement:manage_orders",
    "procurement:receive",
  ])("shows every request with %s", async (permission) => {
    for (const where of await seenBy([permission])) {
      expect(where).not.toHaveProperty("requesterId");
    }
  });
});

describe("the answer after saving a purchase request", () => {
  const post = (body?: Record<string, unknown>) =>
    createMockRequest("/api/procurement/requests", { method: "POST", body });

  it.each([
    ["create", "draft", () => create(post(formBody))],
    [
      "edit",
      "draft",
      () =>
        update(
          createMockRequest("/api/procurement/requests/x", {
            method: "PUT",
            body: formBody,
          }),
          params,
        ),
    ],
    ["submit", "draft", () => submit(post(), params)],
    ["approve", "pending_approval", () => approve(post({}), params)],
    [
      "reject",
      "pending_approval",
      () => reject(post({ reason: "Too much" }), params),
    ],
  ])("%s: names people without their address", async (_name, status, save) => {
    vi.clearAllMocks();
    vi.mocked(requirePermission).mockResolvedValue({
      id: ADMIN,
      isAdmin: true,
      orgStatus: "active",
    });
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
      id: REQUEST_ID,
      status,
      requesterId: ADMIN,
      _count: { items: 1 },
    } as never);
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    const saved = {
      id: REQUEST_ID,
      title: "Laptops",
      requester: { firstname: "Ada", lastname: "Byron" },
    } as never;
    mockPrisma.purchaseRequest.create.mockResolvedValue(saved);
    mockPrisma.purchaseRequest.findUniqueOrThrow.mockResolvedValue(saved);

    expect((await save()).status).toBeLessThan(300);

    const query = JSON.stringify([
      mockPrisma.purchaseRequest.create.mock.calls,
      mockPrisma.purchaseRequest.findUniqueOrThrow.mock.calls,
    ]);
    expect(query).toContain('"firstname"');
    expect(query).not.toContain('"email"');
  });
});
