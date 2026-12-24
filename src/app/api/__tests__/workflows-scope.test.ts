import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn(),
  AUDIT_ACTIONS: { CREATE: "CREATE", UPDATE: "UPDATE", DELETE: "DELETE" },
  AUDIT_ENTITIES: { ASSET: "asset" },
}));

import { GET, POST } from "@/app/api/admin/workflows/route";
import {
  GET as GET_BY_ID,
  PUT,
  DELETE,
} from "@/app/api/admin/workflows/[id]/route";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireFeature,
  requireWritableOrg,
} from "@/lib/api-auth";
import { EntitlementError } from "@/lib/errors";

const mockPrisma = vi.mocked(prisma, true);

const OWN_ORG = "org-uuid-001";
const OTHER_ORG = "org-uuid-002";

const admin = {
  id: "admin-uuid-001",
  isAdmin: true,
  organizationId: OWN_ORG,
  orgStatus: "active" as const,
};

const ownRule = {
  id: "rule-own",
  name: "Own rule",
  trigger: "stock_low",
  conditions: "{}",
  actions: "[]",
  isActive: true,
  organizationId: OWN_ORG,
};

const foreignRule = {
  ...ownRule,
  id: "rule-foreign",
  name: "Foreign rule",
  organizationId: OTHER_ORG,
};

const rules = [ownRule, foreignRule];

type RuleWhere = { id?: string; organizationId?: string | null };

/**
 * In-memory stand-in with Prisma semantics: an `undefined` filter value
 * matches every row, so a missing organization can never narrow the query.
 */
function matches(rule: (typeof rules)[number], where: RuleWhere): boolean {
  return (
    (where.id === undefined || rule.id === where.id) &&
    (where.organizationId === undefined ||
      rule.organizationId === where.organizationId)
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

const orgless = () =>
  vi.mocked(requireApiAdmin).mockResolvedValue({
    ...admin,
    organizationId: undefined,
  } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAdmin).mockResolvedValue(admin as never);
  vi.mocked(requireWritableOrg).mockResolvedValue(undefined);
  vi.mocked(requireFeature).mockReset();
  vi.mocked(requireFeature).mockResolvedValue(undefined);

  mockPrisma.automationRule.findMany.mockImplementation((async ({
    where,
  }: {
    where?: RuleWhere;
  }) => rules.filter((r) => matches(r, where ?? {}))) as never);
  mockPrisma.automationRule.findFirst.mockImplementation(
    (async ({ where }: { where: RuleWhere }) =>
      rules.find((r) => matches(r, where)) ?? null) as never,
  );
  // Unscoped lookup by primary key: a route that still uses it leaks rules
  // across organizations.
  mockPrisma.automationRule.findUnique.mockImplementation(
    (async ({ where }: { where: { id: string } }) =>
      rules.find((r) => r.id === where.id) ?? null) as never,
  );
  mockPrisma.automationRule.create.mockImplementation((async ({
    data,
  }: {
    data: Record<string, unknown>;
  }) => ({ id: "rule-new", ...data })) as never);
  mockPrisma.automationRule.update.mockImplementation((async ({
    data,
  }: {
    data: Record<string, unknown>;
  }) => ({ ...ownRule, ...data })) as never);
});

describe("GET /api/admin/workflows", () => {
  it("lists only the rules of the caller's organization", async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(mockPrisma.automationRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: OWN_ORG }),
      }),
    );
    const body = (await res.json()) as Array<{ id: string }>;
    expect(body.map((r) => r.id)).toEqual(["rule-own"]);
  });

  it("returns an empty list without querying when the caller has no organization", async () => {
    orgless();

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    expect(mockPrisma.automationRule.findMany).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/workflows/[id]", () => {
  it("returns a rule of the caller's organization", async () => {
    const res = await GET_BY_ID(
      createMockRequest("/api/admin/workflows/rule-own"),
      params("rule-own"),
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.automationRule.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "rule-own", organizationId: OWN_ORG },
      }),
    );
  });

  it("answers 404 for a rule of another organization", async () => {
    const res = await GET_BY_ID(
      createMockRequest("/api/admin/workflows/rule-foreign"),
      params("rule-foreign"),
    );

    expect(res.status).toBe(404);
  });

  it("answers 404 without querying when the caller has no organization", async () => {
    orgless();

    const res = await GET_BY_ID(
      createMockRequest("/api/admin/workflows/rule-own"),
      params("rule-own"),
    );

    expect(res.status).toBe(404);
    expect(mockPrisma.automationRule.findFirst).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/workflows", () => {
  // The shape WorkflowsPageClient sends: conditions and actions as lists,
  // description null when empty.
  const uiBody = {
    name: "  Warranty alert  ",
    description: null,
    trigger: "warranty_expiring",
    conditions: [{ field: "daysRemaining", operator: "less_than", value: 30 }],
    actions: [
      {
        type: "send_email",
        config: { to: "ops@example.com", subject: "S", body: "B" },
      },
    ],
    isActive: true,
  };

  const post = (body: Record<string, unknown>) =>
    POST(createMockRequest("/api/admin/workflows", { method: "POST", body }));

  it("stores the caller's organization on the new rule", async () => {
    const res = await post(uiBody);

    expect(res.status).toBe(201);
    expect(mockPrisma.automationRule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: OWN_ORG,
          createdBy: "admin-uuid-001",
          name: "Warranty alert",
          trigger: "warranty_expiring",
          conditions: JSON.stringify(uiBody.conditions),
          actions: JSON.stringify(uiBody.actions),
        }),
      }),
    );
  });

  it.each(["to", "subject", "body", "message", "title", "description"])(
    "refuses an action whose %s is not text",
    async (key) => {
      const res = await post({
        ...uiBody,
        actions: [{ type: "create_ticket", config: { [key]: {} } }],
      });

      expect(res.status).toBe(400);
      expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
    },
  );

  it("ignores an organizationId supplied in the body", async () => {
    await post({ ...uiBody, organizationId: OTHER_ORG });

    expect(mockPrisma.automationRule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ organizationId: OWN_ORG }),
      }),
    );
  });

  it("rejects an unknown trigger with 400", async () => {
    const res = await post({ ...uiBody, trigger: "drop_tables" });

    expect(res.status).toBe(400);
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });

  it.each([
    ["conditions as an object", { conditions: { daysBeforeExpiry: 30 } }],
    [
      "conditions with an unknown operator",
      { conditions: [{ field: "a", operator: "like", value: 1 }] },
    ],
    ["conditions as unparsable text", { conditions: "not json" }],
    ["actions without a config", { actions: [{ type: "send_email" }] }],
    [
      "actions with an unknown type",
      { actions: [{ type: "format_disk", config: {} }] },
    ],
    ["actions as an object", { actions: { type: "send_email", config: {} } }],
  ])("rejects %s with 400 and a clear message", async (_label, override) => {
    const res = await post({ ...uiBody, ...override });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(JSON.stringify(body.fields)).toMatch(
      /conditions|actions|operator|type/,
    );
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });

  it("stores rules sent as JSON text after validating them", async () => {
    const res = await post({
      ...uiBody,
      conditions: JSON.stringify(uiBody.conditions),
      actions: JSON.stringify(uiBody.actions),
    });

    expect(res.status).toBe(201);
    expect(mockPrisma.automationRule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          conditions: JSON.stringify(uiBody.conditions),
          actions: JSON.stringify(uiBody.actions),
        }),
      }),
    );
  });

  it("stores an empty list when no conditions are sent", async () => {
    const { conditions: _conditions, ...withoutConditions } = uiBody;
    await post(withoutConditions);

    expect(mockPrisma.automationRule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ conditions: "[]" }),
      }),
    );
  });

  it("rejects a missing name with 400", async () => {
    const res = await post({ ...uiBody, name: "   " });

    expect(res.status).toBe(400);
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });

  it("rejects a rule name longer than the 200 character column with 400", async () => {
    const res = await post({ ...uiBody, name: "x".repeat(201) });

    expect(res.status).toBe(400);
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });

  it("accepts a rule name of exactly 200 characters", async () => {
    const res = await post({ ...uiBody, name: "x".repeat(200) });

    expect(res.status).toBe(201);
  });

  it("rejects the request when the caller has no organization", async () => {
    orgless();

    const res = await post(uiBody);

    expect(res.status).toBe(403);
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });
});

describe("PUT /api/admin/workflows/[id]", () => {
  const put = (id: string, body: Record<string, unknown>) =>
    PUT(
      createMockRequest(`/api/admin/workflows/${id}`, {
        method: "PUT",
        body,
      }),
      params(id),
    );

  it("updates a rule of the caller's organization after the scoped lookup", async () => {
    const res = await put("rule-own", { isActive: false });

    expect(res.status).toBe(200);
    expect(mockPrisma.automationRule.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "rule-own", organizationId: OWN_ORG },
      }),
    );
    expect(mockPrisma.automationRule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "rule-own", organizationId: OWN_ORG },
        data: { isActive: false },
      }),
    );
  });

  it("answers 404 and does not update a rule of another organization", async () => {
    const res = await put("rule-foreign", { name: "Hijacked" });

    expect(res.status).toBe(404);
    expect(mockPrisma.automationRule.update).not.toHaveBeenCalled();
  });

  it("does not let the body move a rule to another organization", async () => {
    await put("rule-own", { name: "Renamed", organizationId: OTHER_ORG });

    const call = mockPrisma.automationRule.update.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(call.data).not.toHaveProperty("organizationId");
  });

  it("rejects an invalid trigger with 400 and does not update", async () => {
    const res = await put("rule-own", { trigger: "drop_tables" });

    expect(res.status).toBe(400);
    expect(mockPrisma.automationRule.update).not.toHaveBeenCalled();
  });

  it("answers 404 without querying when the caller has no organization", async () => {
    orgless();

    const res = await put("rule-own", { isActive: false });

    expect(res.status).toBe(404);
    expect(mockPrisma.automationRule.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.automationRule.update).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/admin/workflows/[id]", () => {
  const del = (id: string) =>
    DELETE(
      createMockRequest(`/api/admin/workflows/${id}`, { method: "DELETE" }),
      params(id),
    );

  it("deletes a rule of the caller's organization", async () => {
    const res = await del("rule-own");

    expect(res.status).toBe(200);
    expect(mockPrisma.automationRule.delete).toHaveBeenCalledWith({
      where: { id: "rule-own", organizationId: OWN_ORG },
    });
  });

  it("answers 404 and does not delete a rule of another organization", async () => {
    const res = await del("rule-foreign");

    expect(res.status).toBe(404);
    expect(mockPrisma.automationRule.delete).not.toHaveBeenCalled();
  });

  it("answers 404 without querying when the caller has no organization", async () => {
    orgless();

    const res = await del("rule-own");

    expect(res.status).toBe(404);
    expect(mockPrisma.automationRule.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.automationRule.delete).not.toHaveBeenCalled();
  });
});

describe("workflow_automation entitlement", () => {
  const denyOnce = () =>
    vi
      .mocked(requireFeature)
      .mockRejectedValueOnce(new EntitlementError("workflow_automation"));

  const post = () =>
    POST(
      createMockRequest("/api/admin/workflows", {
        method: "POST",
        body: {
          name: "Warranty alert",
          trigger: "warranty_expiring",
          conditions: [],
          actions: [
            {
              type: "send_email",
              config: { to: "ops@example.com", subject: "S", body: "B" },
            },
          ],
          isActive: true,
        },
      }),
    );

  const put = (body: Record<string, unknown>) =>
    PUT(
      createMockRequest("/api/admin/workflows/rule-own", {
        method: "PUT",
        body,
      }),
      params("rule-own"),
    );

  it("POST requires the feature and creates nothing without it", async () => {
    denyOnce();

    const res = await post();

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      code: "feature_not_entitled",
      feature: "workflow_automation",
    });
    expect(requireFeature).toHaveBeenCalledWith(admin, "workflow_automation");
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });

  it("POST creates the rule when the feature is granted", async () => {
    const res = await post();

    expect(res.status).toBe(201);
    expect(requireFeature).toHaveBeenCalledWith(admin, "workflow_automation");
  });

  it("PUT requires the feature for an edit", async () => {
    denyOnce();

    const res = await put({ name: "Renamed" });

    expect(res.status).toBe(403);
    expect(requireFeature).toHaveBeenCalledWith(admin, "workflow_automation");
    expect(mockPrisma.automationRule.update).not.toHaveBeenCalled();
  });

  it("PUT requires the feature to switch a rule on", async () => {
    denyOnce();

    const res = await put({ isActive: true });

    expect(res.status).toBe(403);
    expect(mockPrisma.automationRule.update).not.toHaveBeenCalled();
  });

  it("PUT gates a body that switches a rule off and edits it", async () => {
    denyOnce();

    const res = await put({ isActive: false, name: "Renamed" });

    expect(res.status).toBe(403);
    expect(mockPrisma.automationRule.update).not.toHaveBeenCalled();
  });

  it("PUT lets a rule be switched off without the feature", async () => {
    const res = await put({ isActive: false });

    expect(res.status).toBe(200);
    expect(requireFeature).not.toHaveBeenCalled();
    expect(mockPrisma.automationRule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "rule-own", organizationId: OWN_ORG },
        data: expect.objectContaining({ isActive: false }),
      }),
    );
  });

  it("keeps listing, reading and deleting open", async () => {
    expect((await GET()).status).toBe(200);
    expect(
      (
        await GET_BY_ID(
          createMockRequest("/api/admin/workflows/rule-own"),
          params("rule-own"),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await DELETE(
          createMockRequest("/api/admin/workflows/rule-own", {
            method: "DELETE",
          }),
          params("rule-own"),
        )
      ).status,
    ).toBe(200);

    expect(requireFeature).not.toHaveBeenCalled();
  });
});
