import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  queueEmail: vi.fn(),
}));

import {
  notifyAssetAssignment,
  notifyAssetUnassignment,
  notifyApprovalDecision,
  notifyApprovalRequested,
  notifyAssetHandOver,
  notifyProcurementDecision,
  notifyProcurementSubmitted,
  notifyReservationCancelled,
  notifyTicketCommentToStaff,
  notifyTicketCreated,
} from "@/lib/notifications";
import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";

const mockPrisma = vi.mocked(prisma, true);
const mockQueueEmail = vi.mocked(queueEmail);

const ORG = "org-1";

const person = (userid: string, firstname = "Pat") => ({
  userid,
  email: `${userid}@example.com`,
  firstname,
  lastname: "Doe",
});

type Where = {
  organizationId?: string;
  isActive?: boolean;
  userid?: string;
  OR?: Record<string, unknown>[];
};

function recipientQuery(): Where {
  const calls = mockPrisma.user.findMany.mock.calls;
  return calls[calls.length - 1][0]?.where as Where;
}

function queuedTo(): string[] {
  return mockQueueEmail.mock.calls.map((call) => call[0] as string);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findMany.mockResolvedValue([]);
  mockPrisma.user.findFirst.mockResolvedValue(null);
  mockQueueEmail.mockImplementation(
    async (userId) => `row-${userId as string}`,
  );
});

describe("notifyTicketCreated", () => {
  const ticket = {
    title: "Printer <b>broken</b>",
    description: null,
    priority: "high",
    creatorId: "creator",
    creatorName: "Cy Creator",
    organizationId: ORG,
  };

  it("mails the active admins of the organisation, not the creator", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      person("admin-1"),
      person("creator"),
    ] as never);

    const ids = await notifyTicketCreated(ticket);

    expect(queuedTo()).toEqual(["admin-1"]);
    expect(ids).toEqual(["row-admin-1"]);
    const where = recipientQuery();
    expect(where.organizationId).toBe(ORG);
    expect(where.isActive).toBe(true);
    expect(where.OR).toEqual([{ isadmin: true }]);
  });

  it("escapes the ticket title in the body", async () => {
    mockPrisma.user.findMany.mockResolvedValue([person("admin-1")] as never);

    await notifyTicketCreated(ticket);

    const body = mockQueueEmail.mock.calls[0][4];
    expect(body).toContain("Printer &lt;b&gt;broken&lt;/b&gt;");
    expect(body).not.toContain("<b>broken</b>");
  });

  it("sends nothing without an organisation", async () => {
    expect(
      await notifyTicketCreated({ ...ticket, organizationId: null }),
    ).toEqual([]);
    expect(mockQueueEmail).not.toHaveBeenCalled();
  });
});

describe("notifyTicketCommentToStaff", () => {
  const comment = {
    ticketTitle: "Printer",
    assigneeId: null as string | null,
    commenterId: "creator",
    commenterName: "Cy Creator",
    commentText: "Still broken",
    organizationId: ORG,
  };

  it("goes to the assignee when there is one", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(person("assignee") as never);

    await notifyTicketCommentToStaff({ ...comment, assigneeId: "assignee" });

    expect(queuedTo()).toEqual(["assignee"]);
    expect(mockPrisma.user.findFirst.mock.calls[0][0]?.where).toMatchObject({
      userid: "assignee",
      organizationId: ORG,
      isActive: true,
    });
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("goes to the admins while nobody is assigned", async () => {
    mockPrisma.user.findMany.mockResolvedValue([person("admin-1")] as never);

    await notifyTicketCommentToStaff(comment);

    expect(queuedTo()).toEqual(["admin-1"]);
  });

  it("falls back to nobody when the assignee is deactivated or foreign", async () => {
    await notifyTicketCommentToStaff({ ...comment, assigneeId: "gone" });

    expect(mockPrisma.user.findMany).toHaveBeenCalledTimes(1);
  });

  it("never mails the commenter", async () => {
    mockPrisma.user.findMany.mockResolvedValue([person("creator")] as never);

    expect(await notifyTicketCommentToStaff(comment)).toEqual([]);
  });
});

describe("notifyProcurementSubmitted", () => {
  it("mails procurement approvers but not the requester", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      person("approver"),
      person("requester"),
    ] as never);

    await notifyProcurementSubmitted({
      title: "Laptops",
      priority: "medium",
      itemCount: 3,
      requesterId: "requester",
      requesterName: "Rae Requester",
      organizationId: ORG,
    });

    expect(queuedTo()).toEqual(["approver"]);
    const where = recipientQuery();
    expect(where.organizationId).toBe(ORG);
    expect(where.OR).toContainEqual({
      roles: {
        some: { role: { permissions: { has: "procurement:approve" } } },
      },
    });
  });
});

describe("notifyProcurementDecision", () => {
  const decision = {
    title: "Laptops",
    status: "approved" as const,
    note: null,
    requesterId: "requester",
    deciderId: "approver",
    deciderName: "Ann Approver",
    organizationId: ORG,
  };

  it("mails the requester", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(person("requester") as never);

    await notifyProcurementDecision(decision);

    expect(queuedTo()).toEqual(["requester"]);
    expect(mockQueueEmail.mock.calls[0][1]).toBe("procurement_approved");
  });

  it("does not mail a requester who decided on their own request", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(person("requester") as never);

    await notifyProcurementDecision({ ...decision, deciderId: "requester" });

    expect(mockQueueEmail).not.toHaveBeenCalled();
  });

  it("does not mail a deactivated or foreign requester", async () => {
    await notifyProcurementDecision({ ...decision, status: "rejected" });

    expect(mockPrisma.user.findFirst.mock.calls[0][0]?.where).toMatchObject({
      organizationId: ORG,
      isActive: true,
    });
    expect(mockQueueEmail).not.toHaveBeenCalled();
  });
});

describe("approval notifications", () => {
  it("mails reservation approvers when an approval is requested", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      person("approver"),
      person("requester"),
    ] as never);

    await notifyApprovalRequested({
      entityType: "reservation",
      note: null,
      requesterId: "requester",
      requesterName: "Rae Requester",
      organizationId: ORG,
    });

    expect(queuedTo()).toEqual(["approver"]);
    expect(recipientQuery().OR).toContainEqual({
      roles: {
        some: { role: { permissions: { has: "reservation:approve" } } },
      },
    });
  });

  it("mails the requester about the decision", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(person("requester") as never);

    await notifyApprovalDecision({
      entityType: "transfer",
      status: "rejected",
      note: "No budget",
      requesterId: "requester",
      deciderId: "approver",
      deciderName: "Ann Approver",
      organizationId: ORG,
    });

    expect(queuedTo()).toEqual(["requester"]);
    expect(mockQueueEmail.mock.calls[0][1]).toBe("approval_rejected");
  });
});

describe("notifyAssetHandOver", () => {
  const base = {
    assetId: "asset-1",
    userId: "holder",
    actorId: "admin",
    organizationId: ORG,
  };

  beforeEach(() => {
    mockPrisma.user.findFirst.mockResolvedValue(person("holder") as never);
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetname: "Laptop",
      assettag: "A-1",
      serialnumber: "SN1",
    } as never);
    mockPrisma.notification_preferences.findUnique.mockResolvedValue({
      emailAssignments: true,
      emailUnassignments: true,
    } as never);
  });

  it("tells the user an asset was assigned", async () => {
    await notifyAssetHandOver({ ...base, kind: "assigned" });

    expect(queuedTo()).toEqual(["holder"]);
    expect(mockQueueEmail.mock.calls[0][1]).toBe("assignment");
    expect(mockPrisma.asset.findFirst.mock.calls[0][0]?.where).toMatchObject({
      assetid: "asset-1",
      organizationId: ORG,
    });
  });

  it("tells the user an asset was taken back", async () => {
    await notifyAssetHandOver({ ...base, kind: "unassigned" });

    expect(mockQueueEmail.mock.calls[0][1]).toBe("unassignment");
  });

  it("does not mail the person who did it", async () => {
    await notifyAssetHandOver({ ...base, kind: "assigned", actorId: "holder" });

    expect(mockQueueEmail).not.toHaveBeenCalled();
  });

  it("does not mail a deactivated or foreign user", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    await notifyAssetHandOver({ ...base, kind: "assigned" });

    expect(mockPrisma.user.findFirst.mock.calls[0][0]?.where).toMatchObject({
      organizationId: ORG,
      isActive: true,
    });
    expect(mockQueueEmail).not.toHaveBeenCalled();
  });

  it("does not mail when the asset belongs to another organisation", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue(null);

    await notifyAssetHandOver({ ...base, kind: "assigned" });

    expect(mockQueueEmail).not.toHaveBeenCalled();
  });
});

describe("missing notification preferences", () => {
  const user = { userId: "holder", userName: "Pat", userEmail: "p@x" };
  const asset = { assetId: "a", assetName: "Laptop", assetTag: "A-1" };

  it("count as the column defaults (assignment mails on)", async () => {
    mockPrisma.notification_preferences.findUnique.mockResolvedValue(null);

    expect(await notifyAssetAssignment(asset, user)).toHaveLength(1);
    expect(await notifyAssetUnassignment(asset, user)).toHaveLength(1);
  });

  it("do not override an explicit off", async () => {
    mockPrisma.notification_preferences.findUnique.mockResolvedValue({
      emailAssignments: false,
      emailUnassignments: false,
    } as never);

    expect(await notifyAssetAssignment(asset, user)).toEqual([]);
    expect(await notifyAssetUnassignment(asset, user)).toEqual([]);
  });
});

describe("reservation cancellations", () => {
  const cancellation = {
    assetName: "Laptop",
    assetTag: "A-1",
    startDate: "5/1/2031",
    endDate: "5/3/2031",
    owner: { userid: "owner", email: "owner@example.com", name: "Pat Doe" },
    cancelledBy: { userid: "approver", name: "Ann Admin" },
    wasApproved: false,
    organizationId: ORG,
  };
  const byOwner = {
    ...cancellation,
    cancelledBy: { userid: "owner", name: "Pat Doe" },
  };

  beforeEach(() => {
    mockPrisma.user.findMany.mockResolvedValue([
      person("approver"),
      person("owner"),
    ] as never);
  });

  it("tells the owner when someone else cancels", async () => {
    await notifyReservationCancelled(cancellation);

    expect(queuedTo()).toEqual(["owner"]);
    expect(mockQueueEmail.mock.calls[0][3]).toBe(
      "Reservation cancelled: Laptop",
    );
    expect(mockQueueEmail.mock.calls[0][4]).toContain("Ann Admin");
  });

  it("tells the approvers when the owner gives up an approved one", async () => {
    await notifyReservationCancelled({ ...byOwner, wasApproved: true });

    expect(queuedTo()).toEqual(["approver"]);
  });

  it("tells nobody when the owner withdraws a pending one", async () => {
    await notifyReservationCancelled(byOwner);

    expect(mockQueueEmail).not.toHaveBeenCalled();
  });
});
