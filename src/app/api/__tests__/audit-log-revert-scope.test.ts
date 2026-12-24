import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseResponse } from "../../../../tests/setup/test-helpers";

/**
 * Undoing a recorded update: only fields the change wrote are set back, only
 * while they still hold that value, and under the same rules as an edit.
 */

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));

import { POST as revert } from "@/app/api/admin/audit-logs/[id]/revert/route";
import prisma from "@/lib/prisma";
import { requirePermission } from "@/lib/api-auth";
import { createAuditLog } from "@/lib/audit-log";
import { ForbiddenError } from "@/lib/errors";

const db = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LOCATION_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OLD_STATUS = "11111111-1111-4111-8111-111111111111";
const NEW_STATUS = "22222222-2222-4222-8222-222222222222";

function logFor(
  entity: string,
  changes: Record<string, unknown>,
  details: Record<string, unknown> = {},
) {
  db.audit_logs.findFirst.mockResolvedValue({
    id: "log-1",
    action: "UPDATE",
    entity,
    entityId: ID,
    details: JSON.stringify({ changes, ...details }),
  } as never);
}

const change = (from: unknown, to: unknown) => ({ from, to });

const callRevert = async () =>
  parseResponse(
    await revert(new Request("http://localhost:3000"), {
      params: Promise.resolve({ id: "log-1" }),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  // The row lock finds the item.
  db.$queryRaw.mockResolvedValue([{}]);
  db.asset.findFirst.mockResolvedValue(null);
  db.asset.update.mockResolvedValue({} as never);
  db.status_transitions.count.mockResolvedValue(0);
  db.componentCheckout.aggregate.mockResolvedValue({
    _sum: { quantity: 0 },
  } as never);
});

describe("POST /api/admin/audit-logs/[id]/revert", () => {
  it("sets back the fields the change wrote and records the undo", async () => {
    logFor("asset", {
      assetname: change("Old name", "New name"),
      purchasedate: change(null, "2026-03-01T00:00:00.000Z"),
      change_date: change(null, "2026-03-02T10:00:00.000Z"),
    });
    db.asset.findFirst.mockResolvedValue({
      assetid: ID,
      assetname: "New name",
      purchasedate: new Date("2026-03-01"),
      organizationId: ORG,
    } as never);
    db.asset.update.mockResolvedValue({
      assetid: ID,
      assetname: "Old name",
      purchasedate: null,
    } as never);

    const { status } = await callRevert();

    expect(status).toBe(200);
    expect(db.asset.update).toHaveBeenCalledWith({
      where: { assetid: ID, organizationId: ORG },
      data: {
        assetname: "Old name",
        purchasedate: null,
        change_date: expect.any(Date),
      },
    });
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "REVERT",
        entity: "asset",
        entityId: ID,
        details: expect.objectContaining({ revertedAuditLogId: "log-1" }),
      }),
    );
  });

  it("writes nothing when a field was changed again since", async () => {
    logFor("asset", {
      assetname: change("Old name", "New name"),
      notes: change("a", "b"),
    });
    db.asset.findFirst.mockResolvedValue({
      assetid: ID,
      assetname: "Third name",
      notes: "b",
    } as never);

    const { status, body } = await callRevert();

    expect(status).toBe(409);
    expect(body).toEqual({
      error: "Nothing was undone. Changed again since: name.",
    });
    expect(db.asset.update).not.toHaveBeenCalled();
  });

  it("takes the lock on the item before it compares", async () => {
    logFor("asset", { assetname: change("Old", "New") });
    db.asset.findFirst.mockResolvedValue({ assetname: "New" } as never);

    await callRevert();

    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.asset.findFirst.mock.invocationCallOrder[0],
    );
  });

  it("answers 404 when the item is not in the organization", async () => {
    logFor("asset", { assetname: change("Old", "New") });
    db.$queryRaw.mockResolvedValue([]);

    const { status } = await callRevert();

    expect(status).toBe(404);
    expect(db.asset.update).not.toHaveBeenCalled();
  });

  it("refuses a reference that is not in the organization any more", async () => {
    logFor("asset", { locationid: change(LOCATION_ID, null) });
    db.location.findMany.mockResolvedValue([]);

    const { status, body } = await callRevert();

    expect(status).toBe(400);
    expect(body).toEqual({ error: "Location not found in your organization" });
    expect(db.asset.update).not.toHaveBeenCalled();
  });

  it("follows the status workflow", async () => {
    logFor("asset", { statustypeid: change(OLD_STATUS, NEW_STATUS) });
    db.statusType.findMany.mockResolvedValue([
      { statustypeid: OLD_STATUS },
    ] as never);
    db.asset.findFirst.mockResolvedValue({ statustypeid: NEW_STATUS } as never);
    db.status_transitions.count.mockResolvedValue(1);
    db.status_transitions.findFirst.mockResolvedValue(null);

    const { status, body } = await callRevert();

    expect(status).toBe(400);
    expect(body).toEqual({ error: "This status transition is not allowed" });
    expect(db.asset.update).not.toHaveBeenCalled();
  });

  it("undoes a status change that was recorded by name", async () => {
    logFor(
      "asset",
      { status: change("Available", "Retired") },
      { statusIds: change(OLD_STATUS, NEW_STATUS) },
    );
    db.statusType.findMany.mockResolvedValue([
      { statustypeid: OLD_STATUS },
    ] as never);
    db.asset.findFirst.mockResolvedValue({ statustypeid: NEW_STATUS } as never);

    const { status } = await callRevert();

    expect(status).toBe(200);
    expect(db.asset.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { statustypeid: OLD_STATUS, change_date: expect.any(Date) },
      }),
    );
  });

  it("never writes a licence key back and says so", async () => {
    logFor("license", {
      licencekey: "[redacted]",
      notes: change("old note", "new note"),
    });
    db.licence.findFirst.mockResolvedValue({
      licenceid: ID,
      notes: "new note",
      seatCount: 1,
      licenceduserid: null,
    } as never);
    db.licence.update.mockResolvedValue({ licenceid: ID } as never);

    const { status, body } = await callRevert();

    expect(status).toBe(200);
    expect(body).toMatchObject({
      message: expect.stringContaining("licence key was not restored"),
    });
    expect(db.licence.update).toHaveBeenCalledWith({
      where: { licenceid: ID, organizationId: ORG },
      data: { notes: "old note", change_date: expect.any(Date) },
    });
  });

  it("does not lower the seats of a licence below what is in use", async () => {
    logFor("license", { seatCount: change(1, 5) });
    db.licence.findFirst.mockResolvedValue({
      licenceid: ID,
      seatCount: 5,
      licenceduserid: null,
    } as never);
    db.licenceSeatAssignment.findMany.mockResolvedValue([
      { userId: "u1" },
      { userId: "u2" },
    ] as never);

    const { status } = await callRevert();

    expect(status).toBe(409);
    expect(db.licence.update).not.toHaveBeenCalled();
  });

  it("recalculates the stock of a component from what is checked out", async () => {
    logFor("component", {
      totalQuantity: change(10, 20),
      remainingQuantity: change(10, 20),
    });
    db.component.findFirst.mockResolvedValue({
      id: ID,
      totalQuantity: 20,
      // Changed by a check-out since; it follows from the check-outs.
      remainingQuantity: 17,
    } as never);
    db.componentCheckout.aggregate.mockResolvedValue({
      _sum: { quantity: 3 },
    } as never);
    db.component.update.mockResolvedValue({ id: ID } as never);

    const { status } = await callRevert();

    expect(status).toBe(200);
    expect(db.component.update).toHaveBeenCalledWith({
      where: { id: ID, organizationId: ORG },
      data: { totalQuantity: 10, remainingQuantity: 7 },
    });
  });

  it("does not take consumable stock back once it was booked again", async () => {
    logFor("consumable", { quantity: change(5, 50) });
    db.consumable.findFirst.mockResolvedValue({ quantity: 48 } as never);

    const { status } = await callRevert();

    expect(status).toBe(409);
    expect(db.consumable.update).not.toHaveBeenCalled();
  });

  it("requires audit:view and the right to edit the item", async () => {
    logFor("accessory", { accessoriename: change("Old", "New") });
    vi.mocked(requirePermission).mockImplementation(async (permission) => {
      if (permission === "accessory:edit") {
        throw new ForbiddenError("insufficient_permission", "No");
      }
      return { id: "user-1", organizationId: ORG } as never;
    });

    const { status } = await callRevert();

    expect(status).toBe(403);
    expect(requirePermission).toHaveBeenCalledWith("audit:view");
    expect(requirePermission).toHaveBeenCalledWith("accessory:edit");
    expect(db.accessories.update).not.toHaveBeenCalled();
    vi.mocked(requirePermission).mockReset();
    vi.mocked(requirePermission).mockResolvedValue({
      id: "admin-uuid-001",
      organizationId: ORG,
    } as never);
  });

  it("refuses an entry that records nothing to set back", async () => {
    logFor("asset", { change_date: change(null, "2026-03-02") });

    const { status } = await callRevert();

    expect(status).toBe(400);
  });
});

describe("undoing what an automation rule did", () => {
  const skipped = () =>
    db.$executeRaw.mock.calls.some(([sql]) =>
      String(sql).includes("app.skip_status_events"),
    );

  const statusEntry = (details: Record<string, unknown>) => {
    logFor(
      "asset",
      { status: change("Available", "Pending") },
      { statusIds: change(OLD_STATUS, NEW_STATUS), ...details },
    );
    db.statusType.findMany.mockResolvedValue([
      { statustypeid: OLD_STATUS },
    ] as never);
    db.asset.findFirst.mockResolvedValue({ statustypeid: NEW_STATUS } as never);
  };

  it("starts no rules, so the rule does not apply its change again", async () => {
    statusEntry({ automationRule: "Send to repair" });

    const { status } = await callRevert();

    expect(status).toBe(200);
    expect(skipped()).toBe(true);
    expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.asset.update.mock.invocationCallOrder[0],
    );
  });

  it("lets rules react when a person's change is undone", async () => {
    statusEntry({});

    await callRevert();

    expect(skipped()).toBe(false);
  });
});

describe("undoing a change of custom fields", () => {
  const FIELD_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const definition = {
    id: FIELD_ID,
    name: "Cost centre",
    fieldType: "text",
    options: null,
    isRequired: false,
    displayOrder: 0,
  };

  const entry = () => {
    logFor(
      "asset",
      {
        change_date: change(null, "2026-03-02T10:00:00.000Z"),
        "Cost centre": change("A-100", "B-200"),
      },
      { customFields: { "Cost centre": FIELD_ID } },
    );
    db.asset.findFirst.mockResolvedValue({ assetid: ID } as never);
    db.custom_field_definitions.findMany.mockResolvedValue([
      definition,
    ] as never);
  };

  const holds = (value: string) =>
    db.custom_field_values.findMany.mockResolvedValue([
      { fieldId: FIELD_ID, value },
    ] as never);

  it("sets the earlier value back and records it", async () => {
    entry();
    holds("B-200");

    const { status } = await callRevert();

    expect(status).toBe(200);
    expect(db.custom_field_values.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { fieldId_entityId: { fieldId: FIELD_ID, entityId: ID } },
        update: expect.objectContaining({ value: "A-100" }),
      }),
    );
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          changes: { "Cost centre": change("B-200", "A-100") },
          customFields: { "Cost centre": FIELD_ID },
        }),
      }),
    );
  });

  it("writes nothing when the value was changed again since", async () => {
    entry();
    holds("C-300");

    const { status, body } = await callRevert();

    expect(status).toBe(409);
    expect(body).toEqual({
      error: "Nothing was undone. Changed again since: Cost centre.",
    });
    expect(db.custom_field_values.upsert).not.toHaveBeenCalled();
    expect(db.asset.update).not.toHaveBeenCalled();
  });

  it("writes nothing when the field no longer exists", async () => {
    entry();
    holds("B-200");
    db.custom_field_definitions.findMany.mockResolvedValue([]);

    const { status, body } = await callRevert();

    expect(status).toBe(400);
    expect(body).toEqual({
      error:
        "Nothing was undone. The custom field Cost centre no longer exists.",
    });
    expect(db.asset.update).not.toHaveBeenCalled();
  });
});
