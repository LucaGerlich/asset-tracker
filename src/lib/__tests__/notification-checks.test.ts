import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  queueEmail: vi.fn(),
}));

import {
  checkExpiringLicenses,
  checkLowStock,
  checkMaintenanceDue,
} from "@/lib/notifications";
import { notifyOverdueCheckouts } from "@/lib/overdue-checkouts";
import { processAccessExpiry } from "@/lib/access-expiry";
import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";

const mockPrisma = vi.mocked(prisma, true);
const mockQueueEmail = vi.mocked(queueEmail);
const DAY_MS = 24 * 60 * 60 * 1000;

const ORG_A = "org-a";
const ORG_B = "org-b";

interface TestUser {
  userid: string;
  email: string;
  firstname: string;
  lastname: string;
  organizationId: string;
  isadmin: boolean;
  isActive: boolean;
}

function person(
  userid: string,
  organizationId: string,
  overrides: Partial<TestUser> = {},
): TestUser {
  return {
    userid,
    email: `${userid}@example.com`,
    firstname: userid,
    lastname: "Test",
    organizationId,
    isadmin: false,
    isActive: true,
    ...overrides,
  };
}

const adminA = person("admin-a", ORG_A, { isadmin: true });
const adminB = person("admin-b", ORG_B, { isadmin: true });

/** Answers admin lookups per organisation, like the real filtered query. */
function givenAdmins(...admins: TestUser[]) {
  mockPrisma.user.findMany.mockImplementation((async (args: {
    where?: { organizationId?: string; isadmin?: boolean };
  }) =>
    admins.filter(
      (a) =>
        a.organizationId === args?.where?.organizationId &&
        a.isActive &&
        args?.where?.isadmin !== false,
    )) as never);
}

function recipientsOf(type?: string): string[] {
  return mockQueueEmail.mock.calls
    .filter((call) => type === undefined || call[1] === type)
    .map((call) => call[2]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.notification_preferences.findUnique.mockResolvedValue(null);
  mockPrisma.notification_queue.findFirst.mockResolvedValue(null);
  mockQueueEmail.mockResolvedValue("queued-id");
});

describe("checkMaintenanceDue recipients", () => {
  const schedule = (assignee: TestUser | null, orgId = ORG_A) => ({
    id: "m-1",
    title: "Service",
    description: null,
    nextDueDate: new Date(Date.now() + 2 * DAY_MS),
    asset: { assetname: "Laptop", assettag: "T-1", organizationId: orgId },
    user: assignee,
  });

  it("tells the assignee and the admins of the asset's organisation, nobody else", async () => {
    givenAdmins(adminA, adminB);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      schedule(person("tech", ORG_A)),
    ] as never);

    await checkMaintenanceDue();

    expect(recipientsOf("maintenance").sort()).toEqual([
      "admin-a@example.com",
      "tech@example.com",
    ]);
  });

  it("still tells the admins when nobody is assigned", async () => {
    givenAdmins(adminA, adminB);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      schedule(null),
    ] as never);

    expect(await checkMaintenanceDue()).toBe(1);
    expect(recipientsOf()).toEqual(["admin-a@example.com"]);
  });

  it("sends an admin who is also the assignee one mail", async () => {
    givenAdmins(adminA);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      schedule(adminA),
    ] as never);

    await checkMaintenanceDue();

    expect(recipientsOf()).toEqual(["admin-a@example.com"]);
  });

  it("ignores an assignee from another organisation", async () => {
    givenAdmins(adminA);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      schedule(person("outsider", ORG_B)),
    ] as never);

    await checkMaintenanceDue();

    expect(recipientsOf()).toEqual(["admin-a@example.com"]);
  });

  it("respects a recipient who switched maintenance mails off", async () => {
    givenAdmins(adminA);
    mockPrisma.notification_preferences.findUnique.mockImplementation(((args: {
      where: { userId: string };
    }) =>
      Promise.resolve({
        emailMaintenanceDue: args.where.userId !== "admin-a",
      })) as never);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      schedule(person("tech", ORG_A)),
    ] as never);

    await checkMaintenanceDue();

    expect(recipientsOf()).toEqual(["tech@example.com"]);
  });

  it("queues nothing again inside the window", async () => {
    givenAdmins(adminA);
    mockPrisma.notification_queue.findFirst.mockResolvedValue({
      id: "q-1",
    } as never);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      schedule(person("tech", ORG_A)),
    ] as never);

    expect(await checkMaintenanceDue()).toBe(0);
    expect(mockQueueEmail).not.toHaveBeenCalled();
  });
});

describe("checkExpiringLicenses unassigned licences", () => {
  const licence = (assignee: TestUser | null, orgId = ORG_A) => ({
    licenceid: "lic-1",
    expirationdate: new Date(Date.now() + 10 * DAY_MS),
    licencekey: "KEY-1",
    organizationId: orgId,
    user: assignee,
    licenceCategoryType: { licencecategorytypename: "Office" },
    seatAssignments: [] as { user: TestUser }[],
  });

  it("reports an unassigned licence to the admins of its organisation only", async () => {
    givenAdmins(adminA, adminB);
    mockPrisma.licence.findMany.mockResolvedValue([licence(null)] as never);

    expect(await checkExpiringLicenses()).toBe(1);
    expect(recipientsOf("license_expiry")).toEqual(["admin-a@example.com"]);
  });

  it("keeps telling only the holder about an assigned licence", async () => {
    givenAdmins(adminA);
    mockPrisma.licence.findMany.mockResolvedValue([
      licence(person("holder", ORG_A)),
    ] as never);

    await checkExpiringLicenses();

    expect(recipientsOf()).toEqual(["holder@example.com"]);
  });

  it("tells the people holding a seat, not the admins", async () => {
    givenAdmins(adminA);
    mockPrisma.licence.findMany.mockResolvedValue([
      {
        ...licence(person("holder", ORG_A)),
        licenceduserid: "holder",
        seatAssignments: [
          { user: person("holder", ORG_A) },
          { user: person("seated", ORG_A) },
        ],
      },
      {
        ...licence(null),
        licenceid: "lic-2",
        seatAssignments: [{ user: person("seat-only", ORG_A) }],
      },
    ] as never);

    await checkExpiringLicenses();

    expect(recipientsOf()).toEqual([
      "holder@example.com",
      "seated@example.com",
      "seat-only@example.com",
    ]);
    expect(mockQueueEmail.mock.calls.map((call) => call[3])).not.toContainEqual(
      expect.stringContaining("Unassigned"),
    );
  });

  it("does not report the same unassigned licence twice in the window", async () => {
    givenAdmins(adminA);
    mockPrisma.notification_queue.findFirst.mockResolvedValue({
      id: "q-1",
    } as never);
    mockPrisma.licence.findMany.mockResolvedValue([licence(null)] as never);

    expect(await checkExpiringLicenses()).toBe(0);
    expect(mockQueueEmail).not.toHaveBeenCalled();
  });

  it("queries licences with and without a holder", async () => {
    givenAdmins(adminA);
    mockPrisma.licence.findMany.mockResolvedValue([]);

    await checkExpiringLicenses();

    const where = mockPrisma.licence.findMany.mock.calls[0][0]?.where;
    expect(where).not.toHaveProperty("licenceduserid");
  });
});

describe("checkLowStock default", () => {
  it("alerts admins who never saved preferences", async () => {
    givenAdmins(adminA, adminB);
    mockPrisma.consumable.findMany.mockResolvedValue([
      {
        consumableid: "c-1",
        consumablename: "Toner",
        quantity: 1,
        minQuantity: 5,
        organizationId: ORG_A,
        change_date: null,
        creation_date: new Date("2026-01-01"),
      },
    ] as never);

    expect(await checkLowStock()).toBe(1);
    expect(recipientsOf()).toEqual(["admin-a@example.com"]);
  });

  it("keeps an explicit opt-out", async () => {
    givenAdmins(adminA);
    mockPrisma.notification_preferences.findUnique.mockResolvedValue({
      emailLowStock: false,
    } as never);
    mockPrisma.consumable.findMany.mockResolvedValue([
      {
        consumableid: "c-1",
        consumablename: "Toner",
        quantity: 1,
        minQuantity: 5,
        organizationId: ORG_A,
        change_date: null,
        creation_date: new Date("2026-01-01"),
      },
    ] as never);

    expect(await checkLowStock()).toBe(0);
  });
});

describe("processAccessExpiry admin copies", () => {
  const expiring = (inDays: number, organizationId: string | null = ORG_A) => ({
    userid: "temp",
    firstname: "Tina",
    lastname: "Temp",
    email: "temp@example.com",
    organizationId,
    accessExpiresAt: new Date(Date.now() + inDays * DAY_MS),
  });

  /** Expired users, 1-day warnings, 7-day warnings, in query order. */
  function givenBands(
    bands: [unknown[], unknown[], unknown[]],
    ...admins: TestUser[]
  ) {
    const pending = [...bands];
    mockPrisma.user.findMany.mockImplementation((async (args: {
      where?: { organizationId?: string; accessExpiresAt?: unknown };
    }) => {
      if (args?.where?.accessExpiresAt !== undefined) return pending.shift();
      return admins.filter(
        (a) => a.organizationId === args?.where?.organizationId,
      );
    }) as never);
  }

  it("tells the user and the admins of the user's organisation about a 7-day warning", async () => {
    givenBands([[], [], [expiring(5)]], adminA, adminB);

    const result = await processAccessExpiry();

    expect(result.notified7d).toBe(1);
    expect(recipientsOf("access_expiry_7d")).toEqual(["temp@example.com"]);
    expect(recipientsOf("access_expiry_admin_7d")).toEqual([
      "admin-a@example.com",
    ]);
  });

  it("tells the admins about a 1-day warning", async () => {
    givenBands([[], [expiring(0.5)], []], adminA);

    await processAccessExpiry();

    expect(recipientsOf("access_expiry_admin_1d")).toEqual([
      "admin-a@example.com",
    ]);
  });

  it("does not repeat the admin copy inside the warning window", async () => {
    givenBands([[], [], [expiring(5)]], adminA);
    mockPrisma.notification_queue.findFirst.mockResolvedValue({
      id: "q-1",
    } as never);

    await processAccessExpiry();

    expect(mockQueueEmail).not.toHaveBeenCalled();
  });

  it("tells no admin when the user has no organisation", async () => {
    givenBands([[], [], [expiring(5, null)]], adminA, adminB);

    await processAccessExpiry();

    expect(recipientsOf("access_expiry_admin_7d")).toEqual([]);
  });

  it("never mails a user a copy about their own expiry", async () => {
    givenBands(
      [[], [], [{ ...expiring(5), userid: "admin-a", email: adminA.email }]],
      adminA,
    );

    await processAccessExpiry();

    expect(recipientsOf("access_expiry_admin_7d")).toEqual([]);
  });
});

describe("notifyOverdueCheckouts", () => {
  const checkout = (
    holder: TestUser | null,
    overrides: Record<string, unknown> = {},
  ) => ({
    id: "co-1",
    checkedOutToType: holder ? "user" : "location",
    checkedOutToUser: holder,
    expectedReturn: new Date(Date.now() - 3 * DAY_MS),
    asset: { assetname: "Laptop", assettag: "T-1", organizationId: ORG_A },
    ...overrides,
  });

  it("finds active checkouts past their expected return that are not returned", async () => {
    givenAdmins(adminA);
    mockPrisma.assetCheckout.findMany.mockResolvedValue([]);

    await notifyOverdueCheckouts();

    expect(mockPrisma.assetCheckout.findMany.mock.calls[0][0]?.where).toEqual(
      expect.objectContaining({
        status: { in: ["checked_out", "overdue"] },
        returnDate: null,
        expectedReturn: { lt: expect.any(Date) },
      }),
    );
  });

  it("tells the holder and the admins of the asset's organisation", async () => {
    givenAdmins(adminA, adminB);
    mockPrisma.assetCheckout.findMany.mockResolvedValue([
      checkout(person("holder", ORG_A)),
    ] as never);

    const result = await notifyOverdueCheckouts();

    expect(result).toBe(2);
    expect(recipientsOf("overdue_checkout")).toEqual(["holder@example.com"]);
    expect(recipientsOf("overdue_checkout_admin")).toEqual([
      "admin-a@example.com",
    ]);
  });

  it("tells only the admins when the asset sits at a location", async () => {
    givenAdmins(adminA);
    mockPrisma.assetCheckout.findMany.mockResolvedValue([
      checkout(null),
    ] as never);

    await notifyOverdueCheckouts();

    expect(recipientsOf()).toEqual(["admin-a@example.com"]);
  });

  it("reminds again only after the window, per recipient", async () => {
    givenAdmins(adminA);
    mockPrisma.notification_queue.findFirst.mockResolvedValue({
      id: "q-1",
    } as never);
    mockPrisma.assetCheckout.findMany.mockResolvedValue([
      checkout(person("holder", ORG_A)),
    ] as never);

    expect(await notifyOverdueCheckouts()).toBe(0);
    expect(mockQueueEmail).not.toHaveBeenCalled();
    const where = mockPrisma.notification_queue.findFirst.mock.calls[0][0]
      ?.where as { createdAt: { gte: Date } };
    const windowDays = (Date.now() - where.createdAt.gte.getTime()) / DAY_MS;
    expect(Math.round(windowDays)).toBe(7);
  });

  it("skips a holder from another organisation and tells nobody on an asset without one", async () => {
    givenAdmins(adminA, adminB);
    mockPrisma.assetCheckout.findMany.mockResolvedValue([
      checkout(person("outsider", ORG_B)),
      checkout(null, {
        id: "co-2",
        asset: { assetname: "X", assettag: "T-2", organizationId: null },
      }),
    ] as never);

    await notifyOverdueCheckouts();

    expect(recipientsOf()).toEqual(["admin-a@example.com"]);
  });
});

describe("checkMaintenanceDue overdue work", () => {
  const overdue = (assignee: TestUser | null) => ({
    id: "m-1",
    title: "Service",
    description: null,
    nextDueDate: new Date(Date.now() - 40 * DAY_MS),
    asset: { assetname: "Laptop", assettag: "T-1", organizationId: ORG_A },
    user: assignee,
  });

  it("asks for schedules that are past due too", async () => {
    givenAdmins(adminA);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([] as never);

    await checkMaintenanceDue();

    const where =
      mockPrisma.maintenance_schedules.findMany.mock.calls[0][0]?.where;
    expect(where?.nextDueDate).not.toHaveProperty("gte");
  });

  it("tells the assignee, not the admins, that it is overdue", async () => {
    givenAdmins(adminA);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      overdue(person("tech", ORG_A)),
    ] as never);

    await checkMaintenanceDue();

    expect(recipientsOf()).toEqual(["tech@example.com"]);
    expect(mockQueueEmail.mock.calls[0][3]).toBe("Maintenance Overdue: Laptop");
  });

  it("tells the admins when nobody is assigned", async () => {
    givenAdmins(adminA, adminB);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      overdue(null),
    ] as never);

    await checkMaintenanceDue();

    expect(recipientsOf()).toEqual(["admin-a@example.com"]);
  });

  it("repeats after a week", async () => {
    givenAdmins(adminA);
    mockPrisma.maintenance_schedules.findMany.mockResolvedValue([
      overdue(null),
    ] as never);

    await checkMaintenanceDue();

    const where = mockPrisma.notification_queue.findFirst.mock.calls[0][0]
      ?.where as { createdAt: { gte: Date } };
    const days = (Date.now() - where.createdAt.gte.getTime()) / DAY_MS;
    // A little under seven, so a daily run a few minutes early still sends.
    expect(days).toBeGreaterThan(6);
    expect(days).toBeLessThan(7);
  });
});
