import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { APPROVE: "APPROVE", REJECT: "REJECT" },
}));
vi.mock("@/lib/notifications", () => ({ notifyApprovalDecision: vi.fn() }));

import { PUT } from "@/app/api/approvals/[id]/route";
import prisma from "@/lib/prisma";
import { requirePermission } from "@/lib/api-auth";
import { createAuditLog } from "@/lib/audit-log";

const mockPrisma = vi.mocked(prisma, true);

const approver = {
  id: "approver-1",
  isAdmin: false,
  organizationId: "org-1",
  orgStatus: "active" as const,
};

const resolve = () =>
  PUT(
    createMockRequest("/api/approvals/a1", {
      method: "PUT",
      body: { action: "approve" },
    }) as NextRequest,
    { params: Promise.resolve({ id: "a1" }) },
  );

const stored = (requesterId: string) => ({
  id: "a1",
  status: "pending",
  notes: null,
  requesterId,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePermission).mockResolvedValue(approver as never);
  mockPrisma.approvalRequest.findFirst.mockResolvedValue(
    stored("someone") as never,
  );
  mockPrisma.approvalRequest.findUnique.mockResolvedValue(
    stored("someone") as never,
  );
  mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
});

describe("PUT /api/approvals/[id]", () => {
  it("answers with names, not with addresses", async () => {
    await resolve();
    const query = JSON.stringify(
      mockPrisma.approvalRequest.findUnique.mock.calls,
    );
    expect(query).toContain('"firstname"');
    expect(query).not.toContain('"email"');
  });

  it("decides only while the approval is still pending", async () => {
    expect((await resolve()).status).toBe(200);
    expect(mockPrisma.approvalRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "a1", status: "pending" },
      data: expect.objectContaining({
        status: "approved",
        approverId: "approver-1",
      }),
    });
  });

  it("answers 409 to the decision that comes second", async () => {
    mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 0 });
    const res = await resolve();
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(409);
    expect(body.error).toBe("This approval request has already been resolved");
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it("refuses to decide one's own", async () => {
    mockPrisma.approvalRequest.findFirst.mockResolvedValue(
      stored("approver-1") as never,
    );
    expect((await resolve()).status).toBe(403);
    expect(mockPrisma.approvalRequest.updateMany).not.toHaveBeenCalled();
  });
});
