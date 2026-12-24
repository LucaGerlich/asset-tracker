import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  queueEmail: vi.fn(),
}));

import {
  getOrgRecipients,
  notifyAssetAssignment,
  notifyReservationRequest,
} from "@/lib/notifications";
import { DEFAULT_ROLES } from "@/lib/rbac";
import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";

const mockPrisma = vi.mocked(prisma, true);
const mockQueueEmail = vi.mocked(queueEmail);

type Where = {
  organizationId?: string;
  isActive?: boolean;
  email?: unknown;
  OR?: Record<string, unknown>[];
};

function lastWhere(): Where {
  const calls = mockPrisma.user.findMany.mock.calls;
  return calls[calls.length - 1][0]?.where as Where;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findMany.mockResolvedValue([]);
  mockQueueEmail.mockResolvedValue("queued-id");
});

describe("getOrgRecipients", () => {
  it("returns nothing and queries nothing without an organisation", async () => {
    expect(await getOrgRecipients(null, "reservation:approve")).toEqual([]);
    expect(await getOrgRecipients("", "admin")).toEqual([]);
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("only looks at active users of that organisation with an email", async () => {
    await getOrgRecipients("org-1", "reservation:approve");

    const where = lastWhere();
    expect(where.organizationId).toBe("org-1");
    expect(where.isActive).toBe(true);
    expect(where.email).toEqual({ not: null });
  });

  it("always includes admins", async () => {
    await getOrgRecipients("org-1", "reservation:approve");

    expect(lastWhere().OR).toContainEqual({ isadmin: true });
  });

  it("includes users whose roles grant the permission", async () => {
    await getOrgRecipients("org-1", "reservation:approve");

    expect(lastWhere().OR).toContainEqual({
      roles: {
        some: { role: { permissions: { has: "reservation:approve" } } },
      },
    });
  });

  it("includes role-less users when the default user role grants it", async () => {
    const granted = DEFAULT_ROLES.user.permissions.find(Boolean)!;

    await getOrgRecipients("org-1", granted);

    expect(lastWhere().OR).toContainEqual({ roles: { none: {} } });
  });

  it("leaves role-less users out when the default user role lacks it", async () => {
    expect(DEFAULT_ROLES.user.permissions).not.toContain("asset:delete");

    await getOrgRecipients("org-1", "asset:delete");

    expect(lastWhere().OR).not.toContainEqual({ roles: { none: {} } });
  });

  it('limits the "admin" audience to admins', async () => {
    await getOrgRecipients("org-1", "admin");

    expect(lastWhere().OR).toEqual([{ isadmin: true }]);
  });

  it("drops rows without a usable email address", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { userid: "u1", email: "a@example.com", firstname: "A", lastname: "A" },
      { userid: "u2", email: "", firstname: "B", lastname: "B" },
    ] as never);

    const recipients = await getOrgRecipients("org-1", "admin");

    expect(recipients.map((r) => r.userid)).toEqual(["u1"]);
  });
});

describe("notifyReservationRequest", () => {
  const reservation = {
    assetName: "Laptop",
    assetTag: "A-1",
    requesterName: "Jane Doe",
    startDate: "1/1/2027",
    endDate: "1/2/2027",
    notes: null,
    organizationId: "org-1",
  };

  it("mails the approvers of the organisation and returns the queued ids", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { userid: "u1", email: "a@example.com", firstname: "A", lastname: "A" },
      { userid: "u2", email: "b@example.com", firstname: "B", lastname: "B" },
    ] as never);
    mockQueueEmail.mockResolvedValueOnce("id-1").mockResolvedValueOnce("id-2");

    const ids = await notifyReservationRequest(reservation);

    expect(lastWhere().organizationId).toBe("org-1");
    expect(lastWhere().isActive).toBe(true);
    expect(mockQueueEmail).toHaveBeenCalledTimes(2);
    expect(ids).toEqual(["id-1", "id-2"]);
  });

  it("queues nothing for a request without an organisation", async () => {
    const ids = await notifyReservationRequest({
      ...reservation,
      organizationId: null,
    });

    expect(ids).toEqual([]);
    expect(mockQueueEmail).not.toHaveBeenCalled();
  });
});

describe("notify functions return the queued ids", () => {
  it("returns no id when the user switched the mail off", async () => {
    mockPrisma.notification_preferences.findUnique.mockResolvedValue({
      emailAssignments: false,
    } as never);

    const ids = await notifyAssetAssignment(
      { assetId: "a", assetName: "Laptop", assetTag: "A-1" },
      { userId: "u1", userName: "Jane", userEmail: "j@example.com" },
    );

    expect(ids).toEqual([]);
  });

  it("returns the id of the queued assignment mail", async () => {
    mockPrisma.notification_preferences.findUnique.mockResolvedValue({
      emailAssignments: true,
    } as never);
    mockQueueEmail.mockResolvedValue("id-9");

    const ids = await notifyAssetAssignment(
      { assetId: "a", assetName: "Laptop", assetTag: "A-1" },
      { userId: "u1", userName: "Jane", userEmail: "j@example.com" },
    );

    expect(ids).toEqual(["id-9"]);
  });
});
