import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn(),
  AUDIT_ACTIONS: { UPDATE: "UPDATE" },
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-1" },
  }),
  scopeToOrganization: vi.fn((where: Record<string, unknown>) => where),
}));

import { PUT } from "@/app/api/departments/[id]/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const GRANDCHILD = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

const tree = [
  { id: PARENT, parentId: null },
  { id: CHILD, parentId: PARENT },
  { id: GRANDCHILD, parentId: CHILD },
  { id: OTHER, parentId: null },
];

const update = (id: string, body: Record<string, unknown>) =>
  PUT(createMockRequest(`/api/departments/${id}`, { method: "PUT", body }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.department.findMany.mockResolvedValue(tree as never);
  mockPrisma.department.findFirst.mockImplementation((async (args: {
    where: { id: string };
  }) => {
    const found = tree.find((d) => d.id === args.where.id);
    return found ? { ...found, organizationId: "org-1" } : null;
  }) as never);
  mockPrisma.department.update.mockResolvedValue({ id: CHILD } as never);
});

describe("PUT /api/departments/[id] parent", () => {
  it.each([
    ["itself", PARENT],
    ["its child", CHILD],
    ["its grandchild", GRANDCHILD],
  ])("refuses %s as parent with a sentence", async (_name, parentId) => {
    const res = await update(PARENT, { parentId });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual(expect.any(String));
    expect(mockPrisma.department.update).not.toHaveBeenCalled();
  });

  it("moves a department under an unrelated one", async () => {
    const res = await update(CHILD, { parentId: OTHER });

    expect(res.status).toBe(200);
  });

  it("removes the parent when parentId is null", async () => {
    const res = await update(CHILD, { parentId: null });

    expect(res.status).toBe(200);
    expect(mockPrisma.department.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ parentId: null }),
      }),
    );
  });
});
