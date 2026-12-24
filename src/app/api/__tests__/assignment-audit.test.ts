import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/email", () => ({
  notifyEvent: vi.fn().mockResolvedValue(undefined),
  notifyAfterResponse: vi.fn(),
  queueEmail: vi.fn(),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/notifications", () => ({
  notifyAssetHandOver: vi.fn(),
  notifyTicketCreated: vi.fn(),
  notifyTicketComment: vi.fn().mockResolvedValue([]),
  notifyTicketCommentToStaff: vi.fn(),
  notifyTicketStatusChanged: vi.fn().mockResolvedValue([]),
  notifyTicketAssigned: vi.fn().mockResolvedValue([]),
}));

import { DELETE as unassignAsset } from "@/app/api/userAssets/unassign/route";
import { POST as assignAccessory } from "@/app/api/userAccessoires/assign/route";
import { DELETE as unassignAccessory } from "@/app/api/userAccessoires/unassign/route";
import { POST as createTicket } from "@/app/api/tickets/route";
import { PATCH as updateTicket } from "@/app/api/tickets/[id]/route";
import { POST as addComment } from "@/app/api/tickets/[id]/comments/route";
import { DELETE as deleteSchedule } from "@/app/api/maintenance/[id]/route";
import { personHistoryWhere } from "@/lib/person-history";
import prisma from "@/lib/prisma";
import { createAuditLog } from "@/lib/audit-log";

const mockPrisma = vi.mocked(prisma, true);
const audited = () => vi.mocked(createAuditLog).mock.calls.map((c) => c[0]);

const USER = "00000000-0000-4000-8000-000000000001";
const ITEM = "00000000-0000-4000-8000-000000000002";
const params = { params: Promise.resolve({ id: ITEM }) };
const request = (method: string, body?: Record<string, unknown>) =>
  createMockRequest("/api/x", { method, body });

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  mockPrisma.user.findFirst.mockResolvedValue({
    userid: USER,
    firstname: "Ada",
    lastname: "Byron",
    isActive: true,
  } as never);
});

describe("taking an item back", () => {
  beforeEach(() => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetid: ITEM,
      assetname: "Laptop",
    } as never);
  });

  it("is logged with the names of item and person", async () => {
    mockPrisma.userAssets.deleteMany.mockResolvedValue({ count: 1 });

    await unassignAsset(
      request("DELETE", { assetId: ITEM, userId: USER }) as never,
    );

    expect(audited()).toEqual([
      expect.objectContaining({
        action: "UNASSIGN",
        entity: "asset",
        entityId: ITEM,
        details: { item: "Laptop", userId: USER, user: "Ada Byron" },
      }),
    ]);
  });

  it("is not logged when the person did not have it", async () => {
    mockPrisma.userAssets.deleteMany.mockResolvedValue({ count: 0 });
    await unassignAsset(
      request("DELETE", { assetId: ITEM, userId: USER }) as never,
    );
    expect(audited()).toEqual([]);
  });
});

describe("accessories", () => {
  const body = { userId: USER, accessorieId: ITEM };
  beforeEach(() => {
    mockPrisma.accessories.findFirst.mockResolvedValue({
      accessorieid: ITEM,
      accessoriename: "Dock",
    } as never);
  });

  it("logs an assignment once", async () => {
    await assignAccessory(request("POST", body) as never);
    expect(audited()).toEqual([
      expect.objectContaining({
        action: "ASSIGN",
        entity: "accessory",
        details: { item: "Dock", userId: USER, user: "Ada Byron" },
      }),
    ]);

    vi.mocked(createAuditLog).mockClear();
    mockPrisma.userAccessoires.findFirst.mockResolvedValue({} as never);
    await assignAccessory(request("POST", body) as never);
    expect(audited()).toEqual([]);
  });

  it("logs the return", async () => {
    mockPrisma.userAccessoires.deleteMany.mockResolvedValue({ count: 1 });
    await unassignAccessory(request("DELETE", body) as never);
    expect(audited()).toEqual([
      expect.objectContaining({ action: "UNASSIGN", entity: "accessory" }),
    ]);
  });
});

describe("tickets and maintenance", () => {
  const ticket = {
    id: ITEM,
    title: "Printer",
    status: "new",
    priority: "medium",
    createdBy: USER,
    assignedTo: null,
    user_tickets_createdByTouser: { firstname: "Ada", lastname: "Byron" },
    user_tickets_assignedToTouser: null,
  };

  it("logs a new ticket", async () => {
    mockPrisma.tickets.create.mockResolvedValue(ticket as never);
    await createTicket(request("POST", { title: "Printer" }));
    expect(audited()).toEqual([
      expect.objectContaining({
        action: "CREATE",
        entity: "ticket",
        entityId: ITEM,
        details: { title: "Printer" },
      }),
    ]);
  });

  it("logs what changed on a ticket, and nothing when nothing did", async () => {
    mockPrisma.tickets.findFirst.mockResolvedValue(ticket as never);
    mockPrisma.tickets.update.mockResolvedValue({
      ...ticket,
      status: "completed",
    } as never);
    await updateTicket(request("PATCH", { status: "completed" }), params);
    expect(audited()).toEqual([
      expect.objectContaining({
        action: "UPDATE",
        entity: "ticket",
        details: {
          title: "Printer",
          changes: { status: { from: "new", to: "completed" } },
        },
      }),
    ]);

    vi.mocked(createAuditLog).mockClear();
    mockPrisma.tickets.update.mockResolvedValue(ticket as never);
    await updateTicket(request("PATCH", { status: "new" }), params);
    expect(audited()).toEqual([]);
  });

  it("logs a comment without its text", async () => {
    mockPrisma.tickets.findFirst.mockResolvedValue(ticket as never);
    mockPrisma.ticket_comments.create.mockResolvedValue({
      id: "c-1",
    } as never);
    await addComment(request("POST", { comment: "secret detail" }), params);
    expect(audited()).toEqual([
      expect.objectContaining({
        action: "CREATE",
        entity: "ticket",
        details: { title: "Printer", commentId: "c-1" },
      }),
    ]);
  });

  it("logs a deleted schedule with its title", async () => {
    mockPrisma.maintenance_schedules.findFirst.mockResolvedValue({
      id: ITEM,
      title: "Service",
      asset: { assetname: "Laptop" },
    } as never);
    await deleteSchedule(request("DELETE") as never, params);
    expect(audited()).toEqual([
      expect.objectContaining({
        action: "DELETE",
        entity: "maintenance",
        entityId: ITEM,
        details: { title: "Service", asset: "Laptop" },
      }),
    ]);
  });
});

describe("a person's history", () => {
  it("finds the hand-overs logged on items", () => {
    const where = JSON.stringify(personHistoryWhere(USER));
    expect(where).toContain(JSON.stringify(`"userId":"${USER}"`));
  });
});
