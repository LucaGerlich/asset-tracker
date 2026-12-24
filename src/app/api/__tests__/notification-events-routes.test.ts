import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: (where: object, orgId: string) => ({
    ...where,
    organizationId: orgId,
  }),
}));
vi.mock("@/lib/asset-assignment", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/asset-assignment")>()),
  checkInAsset: vi.fn(),
  checkOutAsset: vi.fn(),
}));
vi.mock("@/lib/notifications", () => ({
  notifyTicketCreated: vi.fn(),
  notifyTicketComment: vi.fn().mockResolvedValue([]),
  notifyTicketCommentToStaff: vi.fn(),
  notifyProcurementSubmitted: vi.fn(),
  notifyProcurementDecision: vi.fn(),
  notifyApprovalRequested: vi.fn(),
  notifyApprovalDecision: vi.fn(),
  notifyAssetHandOver: vi.fn(),
}));

import { POST as createTicket } from "@/app/api/tickets/route";
import { POST as addComment } from "@/app/api/tickets/[id]/comments/route";
import { POST as submitRequest } from "@/app/api/procurement/requests/[id]/submit/route";
import { POST as approveRequest } from "@/app/api/procurement/requests/[id]/approve/route";
import { POST as rejectRequest } from "@/app/api/procurement/requests/[id]/reject/route";
import { POST as createApproval } from "@/app/api/approvals/route";
import { PUT as resolveApproval } from "@/app/api/approvals/[id]/route";
import { POST as assign } from "@/app/api/userAssets/assign/route";
import { DELETE as unassign } from "@/app/api/userAssets/unassign/route";
import prisma from "@/lib/prisma";
import { checkInAsset, checkOutAsset } from "@/lib/asset-assignment";
import * as notifications from "@/lib/notifications";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const ASSET = "aaaaaaaa-0000-4000-8000-000000000001";
const USER = "aaaaaaaa-0000-4000-8000-000000000002";
const OLD = "aaaaaaaa-0000-4000-8000-000000000003";
const ENTITY = "33333333-3333-4333-8333-333333333333";
const person = {
  userid: "u1",
  firstname: "Pat",
  lastname: "Doe",
  email: "p@x",
};
const params = { params: Promise.resolve({ id: "row-1" }) };
const req = (body: Record<string, unknown> = {}, method = "POST") =>
  createMockRequest("/api/x", { method, body });

const failing = (fn: unknown) =>
  vi
    .mocked(fn as () => Promise<string[]>)
    .mockRejectedValue(new Error("queue down"));

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.$transaction.mockImplementation((async (
    run: (tx: unknown) => unknown,
  ) => run(mockPrisma)) as never);
});

describe("a failing notification never fails the request", () => {
  it("new ticket", async () => {
    mockPrisma.tickets.create.mockResolvedValue({
      title: "T",
      description: null,
      priority: "medium",
      user_tickets_createdByTouser: person,
    } as never);
    failing(notifications.notifyTicketCreated);

    const res = await createTicket(req({ title: "T" }));

    expect(res.status).toBe(201);
    expect(notifications.notifyTicketCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        creatorId: "admin-uuid-001",
        organizationId: ORG,
      }),
    );
  });

  it("ticket comment by the creator", async () => {
    mockPrisma.tickets.findFirst.mockResolvedValue({
      title: "T",
      createdBy: "admin-uuid-001",
      assignedTo: "someone",
      user_tickets_createdByTouser: { ...person, userid: "admin-uuid-001" },
    } as never);
    mockPrisma.ticket_comments.create.mockResolvedValue({
      user: person,
    } as never);
    failing(notifications.notifyTicketCommentToStaff);

    const res = await addComment(req({ comment: "hi" }), params);

    expect(res.status).toBe(201);
    expect(notifications.notifyTicketCommentToStaff).toHaveBeenCalledWith(
      expect.objectContaining({ assigneeId: "someone", organizationId: ORG }),
    );
  });

  it("an admin's comment does not go to staff", async () => {
    mockPrisma.tickets.findFirst.mockResolvedValue({
      title: "T",
      createdBy: "other-user",
      assignedTo: null,
      user_tickets_createdByTouser: { ...person, userid: "other-user" },
    } as never);
    mockPrisma.ticket_comments.create.mockResolvedValue({
      user: person,
    } as never);

    await addComment(req({ comment: "hi" }), params);

    expect(notifications.notifyTicketCommentToStaff).not.toHaveBeenCalled();
  });

  it("purchase request submitted", async () => {
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
      title: "L",
      priority: "low",
      status: "draft",
      requesterId: "admin-uuid-001",
      organizationId: ORG,
      _count: { items: 2 },
    } as never);
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    mockPrisma.purchaseRequest.findUniqueOrThrow.mockResolvedValue({
      requester: person,
    } as never);
    failing(notifications.notifyProcurementSubmitted);

    const res = await submitRequest(req(), params);

    expect(res.status).toBe(200);
    expect(notifications.notifyProcurementSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ itemCount: 2, organizationId: ORG }),
    );
  });

  it.each([
    ["approved", approveRequest, {}],
    ["rejected", rejectRequest, { reason: "too dear" }],
  ] as const)("purchase request %s", async (status, handler, body) => {
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
      title: "L",
      status: "pending_approval",
      requesterId: "requester",
      organizationId: ORG,
      notes: null,
    } as never);
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    mockPrisma.purchaseRequest.findUniqueOrThrow.mockResolvedValue({} as never);
    failing(notifications.notifyProcurementDecision);

    const res = await handler(req(body), params);

    expect(res.status).toBe(200);
    expect(notifications.notifyProcurementDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        status,
        requesterId: "requester",
        deciderId: "admin-uuid-001",
        organizationId: ORG,
      }),
    );
  });

  it("approval requested", async () => {
    mockPrisma.assetReservation.findFirst.mockResolvedValue({
      id: ENTITY,
    } as never);
    mockPrisma.approvalRequest.create.mockResolvedValue({
      id: "a1",
      requester: person,
    } as never);
    failing(notifications.notifyApprovalRequested);

    const res = await createApproval(
      req({ entityType: "reservation", entityId: ENTITY }),
    );

    expect(res.status).toBe(201);
    expect(notifications.notifyApprovalRequested).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: "reservation",
        requesterId: "admin-uuid-001",
        organizationId: ORG,
      }),
    );
  });

  it("approval decided", async () => {
    mockPrisma.approvalRequest.findFirst.mockResolvedValue({
      status: "pending",
      notes: null,
    } as never);
    mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.approvalRequest.findUnique.mockResolvedValue({
      id: "a1",
      entityType: "reservation",
      entityId: ENTITY,
      requesterId: "requester",
    } as never);
    failing(notifications.notifyApprovalDecision);

    const res = await resolveApproval(req({ action: "reject" }, "PUT"), params);

    expect(res.status).toBe(200);
    expect(notifications.notifyApprovalDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "rejected",
        requesterId: "requester",
        deciderId: "admin-uuid-001",
      }),
    );
  });

  it("asset assigned", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ASSET } as never);
    mockPrisma.user.findFirst.mockResolvedValue({ userid: USER } as never);
    vi.mocked(checkOutAsset).mockResolvedValue({
      ok: true,
      idempotent: false,
      assignment: null,
    } as never);
    failing(notifications.notifyAssetHandOver);

    const res = await assign(req({ assetId: ASSET, userId: USER }));

    expect(res.status).toBe(200);
    expect(notifications.notifyAssetHandOver).toHaveBeenCalledWith({
      kind: "assigned",
      assetId: ASSET,
      userId: USER,
      actorId: "admin-uuid-001",
      organizationId: ORG,
    });
  });

  it("an idempotent assignment sends nothing", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ASSET } as never);
    mockPrisma.user.findFirst.mockResolvedValue({ userid: USER } as never);
    vi.mocked(checkOutAsset).mockResolvedValue({
      ok: true,
      idempotent: true,
      assignment: null,
    } as never);

    await assign(req({ assetId: ASSET, userId: USER }));

    expect(notifications.notifyAssetHandOver).not.toHaveBeenCalled();
  });

  it("asset unassigned", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ASSET } as never);
    vi.mocked(checkInAsset).mockResolvedValue({
      ok: true,
      removedAssignments: 1,
    } as never);
    failing(notifications.notifyAssetHandOver);

    const res = await unassign(req({ assetId: ASSET, userId: USER }, "DELETE"));

    expect(res.status).toBe(200);
    expect(notifications.notifyAssetHandOver).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "unassigned", userId: USER }),
    );
  });

  it("an unassign that removed nothing sends nothing", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ASSET } as never);
    vi.mocked(checkInAsset).mockResolvedValue({
      ok: true,
      removedAssignments: 0,
    } as never);

    await unassign(req({ assetId: ASSET, userId: USER }, "DELETE"));

    expect(notifications.notifyAssetHandOver).not.toHaveBeenCalled();
  });

  it("a reassignment also tells the previous holder", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ASSET } as never);
    mockPrisma.user.findFirst.mockResolvedValue({ userid: USER } as never);
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userid: OLD,
    } as never);
    vi.mocked(checkOutAsset)
      .mockResolvedValueOnce({
        ok: false,
        reason: "already_assigned",
        message: "x",
      } as never)
      .mockResolvedValueOnce({
        ok: true,
        idempotent: false,
        assignment: null,
      } as never);
    vi.mocked(checkInAsset).mockResolvedValue({ ok: true } as never);

    const res = await assign(req({ assetId: ASSET, userId: USER }));

    expect(res.status).toBe(200);
    expect(notifications.notifyAssetHandOver).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "unassigned", userId: OLD }),
    );
    expect(notifications.notifyAssetHandOver).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "assigned", userId: USER }),
    );
  });

  describe("ticket comments", () => {
    const ticket = (createdBy: string, assignedTo: string | null) =>
      mockPrisma.tickets.findFirst.mockResolvedValue({
        title: "T",
        createdBy,
        assignedTo,
        user_tickets_createdByTouser: { ...person, userid: createdBy },
      } as never);

    beforeEach(() => {
      mockPrisma.ticket_comments.create.mockResolvedValue({
        user: person,
      } as never);
    });

    it("an admin commenting reaches the assignee", async () => {
      ticket("creator", "assignee");

      await addComment(req({ comment: "hi" }), params);

      expect(notifications.notifyTicketComment).toHaveBeenCalledTimes(1);
      expect(notifications.notifyTicketCommentToStaff).toHaveBeenCalledWith(
        expect.objectContaining({ assigneeId: "assignee" }),
      );
    });

    it("the assignee commenting does not notify themselves", async () => {
      ticket("creator", "admin-uuid-001");

      await addComment(req({ comment: "hi" }), params);

      expect(notifications.notifyTicketComment).toHaveBeenCalledTimes(1);
      expect(notifications.notifyTicketCommentToStaff).not.toHaveBeenCalled();
    });

    it("an assignee who is also the creator gets one mail", async () => {
      ticket("creator", "creator");

      await addComment(req({ comment: "hi" }), params);

      expect(notifications.notifyTicketComment).toHaveBeenCalledTimes(1);
      expect(notifications.notifyTicketCommentToStaff).not.toHaveBeenCalled();
    });
  });
});
