import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", async (original) => ({
  ...(await original<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(),
  verifyEntityOrgOwnership: vi.fn(),
  scopeToOrganization: <T extends Record<string, unknown>>(
    where: T,
    organizationId?: string | null,
  ) => ({ ...where, organizationId: organizationId ?? null }),
}));
vi.mock("@/lib/org-references", () => ({
  findForeignReference: vi.fn().mockResolvedValue(null),
  foreignReferenceError: vi.fn(),
  assetReferences: vi.fn(() => ({})),
}));
vi.mock("@/lib/tenant-limits", () => ({
  withCapacity: vi.fn(
    async (
      _org: string | null,
      _resource: string,
      write: (tx: unknown) => unknown,
    ) => write((await import("@/lib/prisma")).default),
  ),
}));

import { POST as CREATE_ASSET } from "@/app/api/asset/route";
import { POST as CREATE_CONSUMABLE } from "@/app/api/consumable/route";
import { DELETE as DELETE_CONSUMABLE } from "@/app/api/consumable/route";
import { PUT as UPDATE_CONSUMABLE } from "@/app/api/consumable/route";
import { saveCustomFields } from "@/lib/custom-fields";
import { createAuditLogWithDiff } from "@/lib/audit-log";
import { GET as GET_VALUES } from "@/app/api/custom-fields/values/route";
import prisma from "@/lib/prisma";
import {
  requireEffectivePermission,
  requireFeature,
  requirePermission,
} from "@/lib/api-auth";
import { getOrganizationContext } from "@/lib/organization-context";

const mockPrisma = vi.mocked(prisma, true);
const ORG = "org-uuid-001";
const ID = "44444444-4444-4444-8444-444444444444";

const required = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Cost centre",
  fieldType: "text",
  options: null,
  isRequired: true,
  displayOrder: 0,
};

const post = (body: Record<string, unknown>) =>
  createMockRequest("/api/asset", { method: "POST", body });

const asset = { assetname: "A", assettag: "T-1", serialnumber: "S-1" };
const consumable = {
  consumablename: "Paper",
  consumablecategorytypeid: ID,
  manufacturerid: ID,
  supplierid: ID,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getOrganizationContext).mockResolvedValue({
    organization: { id: ORG },
    userId: "admin-uuid-001",
  } as never);
  mockPrisma.custom_field_definitions.findMany.mockResolvedValue([
    required,
  ] as never);
  mockPrisma.custom_field_values.findMany.mockResolvedValue([]);
  mockPrisma.asset.create.mockResolvedValue({ assetid: ID } as never);
  mockPrisma.consumable.create.mockResolvedValue({
    consumableid: ID,
  } as never);
});

describe("required custom fields on create", () => {
  it.each([
    ["asset", CREATE_ASSET, asset],
    ["consumable", CREATE_CONSUMABLE, consumable],
  ])(
    "refuses a %s from the form without the required value",
    async (_kind, handler, body) => {
      const res = await handler(post({ ...body, customFields: {} }));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "Cost centre is required.",
        fieldErrors: { [required.id]: "Cost centre is required." },
      });
    },
  );

  it("writes the value of the new record", async () => {
    const res = await CREATE_ASSET(
      post({ ...asset, customFields: { [required.id]: "CC-1" } }),
    );

    expect(res.status).toBe(201);
    expect(mockPrisma.custom_field_values.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ entityId: ID, value: "CC-1" }),
      }),
    );
    expect(mockPrisma.asset.create.mock.calls[0][0].data).not.toHaveProperty(
      "customFields",
    );
  });

  it("still creates a record for a request without custom fields", async () => {
    const res = await CREATE_ASSET(post(asset));

    expect(res.status).toBe(201);
    expect(mockPrisma.custom_field_values.upsert).not.toHaveBeenCalled();
  });

  it("refuses values when the organization has no custom fields", async () => {
    const { requireApiAuth, requirePermission } =
      await import("@/lib/api-auth");
    const user = {
      id: "admin-uuid-001",
      organizationId: ORG,
      entitlements: { features: [] },
    };
    vi.mocked(requirePermission).mockResolvedValue(user as never);
    vi.mocked(requireApiAuth).mockResolvedValue(user as never);
    const refused = await CREATE_ASSET(
      post({ ...asset, customFields: { [required.id]: "CC-1" } }),
    );
    const empty = await CREATE_ASSET(post({ ...asset, customFields: {} }));

    expect(refused.status).toBe(403);
    expect(empty.status).toBe(201);
  });
});

describe("deleting a record", () => {
  it("removes its custom field values", async () => {
    mockPrisma.consumable.findFirst.mockResolvedValue({
      consumableid: ID,
      consumablename: "Paper",
    } as never);

    const res = await DELETE_CONSUMABLE(
      createMockRequest("/api/consumable", {
        method: "DELETE",
        body: { consumableid: ID },
      }),
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.custom_field_values.deleteMany).toHaveBeenCalledWith({
      where: { entityId: ID },
    });
  });
});

describe("GET /api/custom-fields/values without a record", () => {
  const get = (query: string) =>
    GET_VALUES(createMockRequest(`/api/custom-fields/values?${query}`));

  it("answers with the organization's fields and empty values", async () => {
    const res = await get("entityType=asset");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ ...required, value: null }]);
    expect(requireEffectivePermission).toHaveBeenCalledWith(
      expect.anything(),
      "asset:view",
      "asset:create",
    );
    expect(mockPrisma.custom_field_values.findMany).not.toHaveBeenCalled();
  });

  it("refuses an unknown kind of record", async () => {
    const res = await get("entityType=user");

    expect(res.status).toBe(400);
    expect(mockPrisma.custom_field_definitions.findMany).not.toHaveBeenCalled();
  });
});

describe("saving a changed custom field", () => {
  const stored = (value: string) =>
    mockPrisma.custom_field_values.findMany.mockResolvedValue([
      { fieldId: required.id, value },
    ] as never);

  const save = (value: string) =>
    saveCustomFields(mockPrisma as never, {
      orgId: ORG,
      entityType: "asset",
      entityId: ID,
      values: { [required.id]: value },
      requireAll: true,
    });

  it("returns the old and the new value by field name", async () => {
    stored("A-100");

    await expect(save("B-200")).resolves.toEqual([
      {
        fieldId: required.id,
        name: "Cost centre",
        from: "A-100",
        to: "B-200",
      },
    ]);
  });

  it("returns nothing for a value sent back unchanged", async () => {
    stored("A-100");

    await expect(save("A-100")).resolves.toEqual([]);
  });

  it("goes into the history of the record", async () => {
    // Without a list of its own the organization has every feature.
    vi.mocked(requirePermission).mockResolvedValue({
      id: "admin-uuid-001",
      organizationId: ORG,
    } as never);
    mockPrisma.consumable.findFirst.mockResolvedValue({
      consumableid: ID,
      consumablename: "Paper",
    } as never);
    mockPrisma.consumable.update.mockResolvedValue({
      consumableid: ID,
      consumablename: "Paper",
    } as never);
    stored("A-100");

    const res = await UPDATE_CONSUMABLE(
      createMockRequest("/api/consumable", {
        method: "PUT",
        body: {
          consumableid: ID,
          ...consumable,
          customFields: { [required.id]: "B-200" },
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(createAuditLogWithDiff).toHaveBeenCalledWith(
      expect.objectContaining({
        customFields: [
          {
            fieldId: required.id,
            name: "Cost centre",
            from: "A-100",
            to: "B-200",
          },
        ],
      }),
    );
  });
});
