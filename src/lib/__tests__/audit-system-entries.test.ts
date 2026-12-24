import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Entries without an author: what the application does by itself belongs to an
 * organization and is found by everyone who reads that organization's trail.
 */

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn(),
  sendToWebhook: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ queueEmail: vi.fn() }));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));

import { headers } from "next/headers";
import prisma from "@/lib/prisma";
import { createAuditLog } from "@/lib/audit-log";
import { auditScope } from "@/lib/audit-scope";
import { runAction } from "@/lib/automation-action-runner";

const db = vi.mocked(prisma, true);
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const written = () => db.audit_logs.create.mock.calls[0][0].data;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(headers).mockResolvedValue(
    new Headers({
      "user-agent": "browser",
      "x-forwarded-for": "203.0.113.7",
    }) as never,
  );
});

describe("createAuditLog", () => {
  const entry = { userId: null, action: "UPDATE", entity: "asset" };

  it("files what the application does by itself under its organization", async () => {
    await createAuditLog({
      ...entry,
      entityId: "a1",
      system: { organizationId: ORG },
    });

    expect(written()).toMatchObject({
      userId: null,
      organizationId: ORG,
      ipAddress: "system",
      userAgent: "system",
    });
    expect(headers).not.toHaveBeenCalled();
  });

  it("keeps the client of a request made without an author", async () => {
    await createAuditLog({ ...entry, entityId: "a1", organizationId: ORG });

    expect(written()).toMatchObject({
      organizationId: ORG,
      userAgent: "browser",
    });
  });

  it("leaves the organization of an authored entry to its author", async () => {
    await createAuditLog({
      ...entry,
      userId: "u1",
      entityId: "a1",
      organizationId: ORG,
    });

    expect(written().organizationId).toBeNull();
  });
});

describe("auditScope", () => {
  it("covers authored entries and those without an author", () => {
    expect(auditScope(ORG)).toEqual({
      OR: [
        { user: { organizationId: ORG } },
        { userId: null, organizationId: ORG },
      ],
    });
  });

  it.each([null, undefined, ""])(
    "matches nothing without an organization (%s)",
    (organizationId) => {
      expect(auditScope(organizationId)).toEqual({ id: { in: [] } });
    },
  );
});

describe("a status change made by a rule", () => {
  it("is written like one of the status dialog, under the organization", async () => {
    db.asset.findFirst.mockResolvedValue({ statustypeid: "old" } as never);
    db.statusType.findFirst.mockResolvedValue({ statustypeid: "new" } as never);
    db.statusType.findMany.mockResolvedValue([
      { statustypeid: "old", statustypename: "Available" },
      { statustypeid: "new", statustypename: "In repair" },
    ] as never);
    db.$transaction.mockImplementation((async (run: (tx: unknown) => unknown) =>
      run(db)) as never);
    db.$queryRaw.mockResolvedValue([{}]);
    db.status_transitions.count.mockResolvedValue(0);

    await runAction(
      { type: "update_status", config: { statusId: "new", assetId: "a1" } },
      {
        rule: { id: "r1", name: "Send to repair" },
        trigger: "maintenance_due",
        data: {},
        organizationId: ORG,
        repeatable: false,
      },
    );

    expect(written()).toMatchObject({
      userId: null,
      organizationId: ORG,
      entity: "asset",
      entityId: "a1",
      ipAddress: "system",
    });
    expect(JSON.parse(written().details as string)).toEqual({
      changes: { status: { from: "Available", to: "In repair" } },
      statusIds: { from: "old", to: "new" },
      automationRule: "Send to repair",
    });
  });
});
