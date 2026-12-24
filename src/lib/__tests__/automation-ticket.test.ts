import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn(),
}));
vi.mock("@/lib/notifications", () => ({
  notifyTicketCreated: vi.fn().mockResolvedValue(["mail-1"]),
}));
vi.mock("@/lib/email", () => ({
  queueEmail: vi.fn(),
  notifyEvent: vi.fn((_label: string, queue: () => unknown) => queue()),
}));

import { runAction } from "@/lib/automation-action-runner";
import { createAuditLog } from "@/lib/audit-log";
import { notifyTicketCreated } from "@/lib/notifications";
import prisma from "@/lib/prisma";

const db = vi.mocked(prisma, true);
const ORG = "org-uuid-001";
const CREATOR = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findFirst.mockResolvedValue({
    userid: CREATOR,
    email: "jane@example.com",
    isActive: true,
    firstname: "Jane",
    lastname: "Doe",
  } as never);
  db.tickets.create.mockResolvedValue({ id: "ticket-1" } as never);
});

describe("a ticket an automation rule creates", () => {
  const run = () =>
    runAction(
      {
        type: "create_ticket",
        config: {
          title: "Lost {{assetName}}",
          description: "D",
          priority: "high",
          createdBy: CREATOR,
        },
      },
      {
        rule: { id: "r1", name: "Lost devices" },
        trigger: "asset_status_change",
        data: { assetName: "Laptop" },
        organizationId: ORG,
        repeatable: false,
      },
    );

  it("is in the organization's audit trail as done by the system", async () => {
    await run();

    expect(createAuditLog).toHaveBeenCalledWith({
      userId: null,
      system: { organizationId: ORG },
      action: "CREATE",
      entity: "ticket",
      entityId: "ticket-1",
      details: { title: "Lost Laptop", automationRule: "Lost devices" },
    });
  });

  it("tells the administrators like any new ticket", async () => {
    await run();

    expect(notifyTicketCreated).toHaveBeenCalledWith({
      title: "Lost Laptop",
      description: "D",
      priority: "high",
      creatorId: CREATOR,
      creatorName: "Jane Doe",
      organizationId: ORG,
    });
  });
});
