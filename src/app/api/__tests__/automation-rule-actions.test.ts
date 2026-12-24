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
import { PUT } from "@/app/api/admin/workflows/[id]/route";
import prisma from "@/lib/prisma";
import { requireApiAdmin } from "@/lib/api-auth";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "99999999-9999-4999-8999-999999999999";

const post = (actions: unknown, trigger = "warranty_expiring") =>
  POST(
    createMockRequest("/api/admin/workflows", {
      method: "POST",
      body: { name: "R", trigger, actions, isActive: true },
    }),
  );

const stored = () =>
  JSON.parse(
    mockPrisma.automationRule.create.mock.calls[0][0].data.actions as string,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAdmin).mockResolvedValue({
    id: ADMIN,
    isAdmin: true,
    organizationId: ORG,
  } as never);
  mockPrisma.user.findFirst.mockResolvedValue({ isActive: true } as never);
  mockPrisma.statusType.findFirst.mockResolvedValue(null);
  mockPrisma.webhook.findFirst.mockResolvedValue(null);
  mockPrisma.automationRule.create.mockResolvedValue({ id: "r1" } as never);
});

describe("saving the actions of a rule", () => {
  it("creates a ticket in the name of the administrator who saves it", async () => {
    const res = await post([{ type: "create_ticket", config: { title: "T" } }]);

    expect(res.status).toBe(201);
    expect(stored()[0].config.createdBy).toBe(ADMIN);
    expect(mockPrisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userid: ADMIN, organizationId: ORG },
      }),
    );
  });

  it.each([
    [
      "a status of another organization",
      { type: "update_status", config: { statusId: OTHER_ID } },
      "Update Status: the chosen status does not exist.",
    ],
    [
      "a webhook of another organization",
      { type: "trigger_webhook", config: { webhookId: OTHER_ID } },
      "Webhook: the chosen webhook does not exist.",
    ],
  ])("refuses %s", async (_label, action, error) => {
    const res = await post([action]);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });

  it("refuses a person who is not an active member", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    const res = await post([
      {
        type: "send_notification",
        config: { userId: OTHER_ID, message: "M" },
      },
    ]);

    expect(res.status).toBe(400);
    expect(mockPrisma.automationRule.create).not.toHaveBeenCalled();
  });

  it("refuses an action that does not fit the trigger", async () => {
    const res = await post(
      [{ type: "update_status", config: { statusId: OTHER_ID } }],
      "stock_low",
    );

    expect(res.status).toBe(400);
  });

  it("refuses a rule without actions", async () => {
    const res = await post([]);

    expect(res.status).toBe(400);
  });

  it("refuses moving stored actions to a trigger they do not fit", async () => {
    mockPrisma.automationRule.findFirst.mockResolvedValue({
      id: "r1",
      trigger: "warranty_expiring",
      actions: JSON.stringify([
        { type: "update_status", config: { statusId: OTHER_ID } },
      ]),
    } as never);

    const res = await PUT(
      createMockRequest("/api/admin/workflows/r1", {
        method: "PUT",
        body: { trigger: "stock_low" },
      }),
      { params: Promise.resolve({ id: "r1" }) },
    );

    expect(res.status).toBe(400);
    expect(mockPrisma.automationRule.update).not.toHaveBeenCalled();
  });
});

describe("listing rules", () => {
  it("says why an incomplete rule does not run", async () => {
    mockPrisma.automationRule.findMany.mockResolvedValue([
      {
        id: "old",
        trigger: "warranty_expiring",
        conditions: "[]",
        actions: JSON.stringify([
          { type: "send_email", config: { to: "a@example.com" } },
        ]),
      },
      {
        id: "fine",
        trigger: "warranty_expiring",
        conditions: "{}",
        actions: JSON.stringify([
          {
            type: "send_email",
            config: { to: "a@example.com", subject: "S", body: "B" },
          },
        ]),
      },
    ] as never);

    const body = await (await GET()).json();

    expect(body.map((r: { problem: string | null }) => r.problem)).toEqual([
      "Send Email: Enter a subject.",
      null,
    ]);
  });
});

describe("listing rules that name a record that is gone", () => {
  it("reports the skipped action and not that the rule does not run", async () => {
    mockPrisma.automationRule.findMany.mockResolvedValue([
      {
        id: "gone",
        trigger: "warranty_expiring",
        conditions: "[]",
        actions: JSON.stringify([
          { type: "trigger_webhook", config: { webhookId: OTHER_ID } },
        ]),
      },
    ] as never);

    const [rule] = await (await GET()).json();

    expect(rule.problem).toBeNull();
    expect(rule.skippedAction).toBe(
      "Webhook: the chosen webhook does not exist.",
    );
  });
});
