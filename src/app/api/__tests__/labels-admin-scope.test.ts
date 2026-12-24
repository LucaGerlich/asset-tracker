import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");

import { GET, POST } from "@/app/api/admin/labels/route";
import { PUT, DELETE } from "@/app/api/admin/labels/[id]/route";
import { POST as SET_DEFAULT } from "@/app/api/admin/labels/[id]/default/route";
import prisma from "@/lib/prisma";
import { requireApiAdmin, requirePermission } from "@/lib/api-auth";

const mockPrisma = vi.mocked(prisma, true);

const OWN_ORG = "org-uuid-001";
const OWN_TEMPLATE = "11111111-1111-4111-8111-111111111111";
const FOREIGN_TEMPLATE = "22222222-2222-4222-8222-222222222222";

const caller = {
  id: "admin-uuid-001",
  isAdmin: true,
  organizationId: OWN_ORG,
  orgStatus: "active" as const,
};

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const ownTemplate = { id: OWN_TEMPLATE, organizationId: OWN_ORG } as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAdmin).mockResolvedValue(caller as never);
  vi.mocked(requirePermission).mockResolvedValue(caller as never);
  // Only the caller's own template exists in the caller's organization.
  mockPrisma.label_templates.findFirst.mockImplementation((async (args: {
    where: { id: string; organizationId: string };
  }) =>
    args.where.id === OWN_TEMPLATE && args.where.organizationId === OWN_ORG
      ? ownTemplate
      : null) as never);
  mockPrisma.label_templates.update.mockResolvedValue(ownTemplate);
  mockPrisma.label_templates.create.mockResolvedValue(ownTemplate);
  mockPrisma.label_templates.findMany.mockResolvedValue([]);
});

describe("admin label templates are scoped to the caller's organization", () => {
  it("lets anyone who may edit assets read the templates, and only read", async () => {
    await GET();

    expect(requirePermission).toHaveBeenCalledWith("asset:edit");
    expect(requireApiAdmin).not.toHaveBeenCalled();
  });

  it("lists only the caller's organization", async () => {
    await GET();

    expect(mockPrisma.label_templates.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: OWN_ORG } }),
    );
  });

  it("returns an empty list for a caller without an organization", async () => {
    vi.mocked(requirePermission).mockResolvedValue({
      ...caller,
      organizationId: undefined,
    } as never);

    const res = await GET();

    expect(await res.json()).toEqual([]);
    expect(mockPrisma.label_templates.findMany).not.toHaveBeenCalled();
  });

  it("creates a template in the caller's organization and resets only its default", async () => {
    await POST(
      createMockRequest("/api/admin/labels", {
        method: "POST",
        body: { name: "New", isDefault: true },
      }),
    );

    expect(mockPrisma.label_templates.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isDefault: true, organizationId: OWN_ORG },
      }),
    );
    expect(mockPrisma.label_templates.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ organizationId: OWN_ORG }),
    });
  });

  it("refuses to create a template without an organization", async () => {
    vi.mocked(requireApiAdmin).mockResolvedValue({
      ...caller,
      organizationId: undefined,
    } as never);

    const res = await POST(
      createMockRequest("/api/admin/labels", {
        method: "POST",
        body: { name: "New" },
      }),
    );

    expect(res.status).toBe(400);
    expect(mockPrisma.label_templates.create).not.toHaveBeenCalled();
  });

  it.each([
    [
      "update",
      () =>
        PUT(
          createMockRequest("/api/admin/labels/x", {
            method: "PUT",
            body: { name: "Hijacked", isDefault: true },
          }),
          params(FOREIGN_TEMPLATE),
        ),
    ],
    [
      "delete",
      () =>
        DELETE(
          createMockRequest("/api/admin/labels/x", { method: "DELETE" }),
          params(FOREIGN_TEMPLATE),
        ),
    ],
    [
      "default",
      () =>
        SET_DEFAULT(
          createMockRequest("/api/admin/labels/x/default", { method: "POST" }),
          params(FOREIGN_TEMPLATE),
        ),
    ],
  ])(
    "answers 404 and writes nothing when %s targets another organization's template",
    async (_name, run) => {
      const res = await run();

      expect(res.status).toBe(404);
      expect(mockPrisma.label_templates.update).not.toHaveBeenCalled();
      expect(mockPrisma.label_templates.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.label_templates.delete).not.toHaveBeenCalled();
    },
  );

  it("answers 404 for a caller without an organization", async () => {
    vi.mocked(requireApiAdmin).mockResolvedValue({
      ...caller,
      organizationId: undefined,
    } as never);

    const res = await DELETE(
      createMockRequest("/api/admin/labels/x", { method: "DELETE" }),
      params(OWN_TEMPLATE),
    );

    expect(res.status).toBe(404);
    expect(mockPrisma.label_templates.delete).not.toHaveBeenCalled();
  });

  it("updates an own template and resets the default only inside the organization", async () => {
    const res = await PUT(
      createMockRequest("/api/admin/labels/x", {
        method: "PUT",
        body: { isDefault: true },
      }),
      params(OWN_TEMPLATE),
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.label_templates.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isDefault: true,
          organizationId: OWN_ORG,
          NOT: { id: OWN_TEMPLATE },
        },
      }),
    );
  });

  it("sets an own template as default and resets only the organization's default", async () => {
    const res = await SET_DEFAULT(
      createMockRequest("/api/admin/labels/x/default", { method: "POST" }),
      params(OWN_TEMPLATE),
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.label_templates.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isDefault: true, organizationId: OWN_ORG },
      }),
    );
  });

  it("deletes an own template", async () => {
    const res = await DELETE(
      createMockRequest("/api/admin/labels/x", { method: "DELETE" }),
      params(OWN_TEMPLATE),
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.label_templates.delete).toHaveBeenCalledWith({
      where: { id: OWN_TEMPLATE },
    });
  });
});
