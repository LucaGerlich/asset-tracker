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
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/email", () => ({ notifyAfterResponse: vi.fn() }));
vi.mock("@/lib/notifications", () => ({
  getOrgRecipients: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/item-lock", () => ({
  lockItem: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/request-items", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/request-items")>()),
  lockRequestedItem: vi.fn(),
  handOutItem: vi.fn(),
  takeBackItem: vi.fn(),
  holdsItem: vi.fn(),
  closeLostRequests: vi.fn(),
  invalidateItemCaches: vi.fn(),
}));
vi.mock("@/lib/licence-edit", () => ({ checkHolderAndSeats: vi.fn() }));
vi.mock("@/lib/item-recipient", () => ({
  checkRecipient: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/org-references", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/org-references")>()),
  findForeignReference: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/custom-fields", () => ({
  customFieldsToSave: vi.fn().mockResolvedValue({}),
  saveCustomFields: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/licence-access", () => ({
  apiLicenceRights: vi.fn().mockResolvedValue({ key: true, holder: true }),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: (where: object) => where,
  verifyEntityOrgOwnership: vi.fn().mockResolvedValue(true),
}));

import { PUT as decide } from "@/app/api/requests/route";
import {
  POST as createLicence,
  PUT as updateLicence,
} from "@/app/api/licence/route";
import { undoUpdate } from "@/lib/audit-undo";
import prisma from "@/lib/prisma";
import { holdsItem } from "@/lib/request-items";
import { createAuditLog } from "@/lib/audit-log";

const mockPrisma = vi.mocked(prisma, true);
const handOvers = () =>
  vi
    .mocked(createAuditLog)
    .mock.calls.map(([entry]) => entry)
    .filter(({ action }) => ["ASSIGN", "UNASSIGN"].includes(action))
    .map(({ action, entity, details }) => ({
      action,
      entity,
      userId: details?.userId,
    }));

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const USER = id(1);
const OTHER = id(2);
const ITEM = id(3);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("decisions on item requests", () => {
  const request = (entityType: string, status: string) => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue({
      id: id(4),
      entityType,
      entityId: ITEM,
      userId: USER,
      status,
      quantity: 1,
    } as never);
    mockPrisma.itemRequest.updateMany.mockResolvedValue({ count: 1 });
  };
  const put = (status: string) =>
    decide(
      createMockRequest("/api/requests", {
        method: "PUT",
        body: { id: id(4), status },
      }),
    );

  it.each([
    ["accessory", "pending", "approved", "ASSIGN", "accessory"],
    ["licence", "pending", "approved", "ASSIGN", "license"],
    ["asset", "return_pending", "returned", "UNASSIGN", "asset"],
  ])(
    "records a %s request going from %s to %s",
    async (entityType, from, to, action, entity) => {
      request(entityType, from);
      vi.mocked(holdsItem).mockResolvedValue(to === "returned");

      expect((await put(to)).status).toBe(200);
      expect(handOvers()).toEqual([{ action, entity, userId: USER }]);
    },
  );

  it("records no second hand-out when the person already holds the item", async () => {
    request("accessory", "pending");
    vi.mocked(holdsItem).mockResolvedValue(true);

    expect((await put("approved")).status).toBe(200);
    expect(handOvers()).toEqual([]);
  });

  it("records nothing given back that the person does not hold", async () => {
    request("consumable", "approved");
    vi.mocked(holdsItem).mockResolvedValue(false);

    expect((await put("returned")).status).toBe(200);
    expect(handOvers()).toEqual([]);
  });

  it("records no hand-over for a rejection", async () => {
    request("asset", "pending");

    expect((await put("rejected")).status).toBe(200);
    expect(handOvers()).toEqual([]);
  });
});

describe("the holder set in the licence itself", () => {
  const licence = (holder: string | null) => ({
    licenceid: ITEM,
    licenceduserid: holder,
    organizationId: "org-uuid-001",
    change_date: null,
    seatCount: 1,
    licencekey: null,
    licencekeyHash: null,
  });
  const put = async (before: string | null, after: string | null) => {
    mockPrisma.licence.findFirst.mockResolvedValue(licence(before) as never);
    mockPrisma.licence.update.mockResolvedValue(licence(after) as never);
    const res = await updateLicence(
      createMockRequest("/api/licence", {
        method: "PUT",
        body: { licenceid: ITEM, licenceduserid: after },
      }),
    );
    expect(res.status).toBe(200);
  };

  it("is recorded for who loses and who gets it", async () => {
    await put(USER, OTHER);

    expect(handOvers()).toEqual([
      { action: "UNASSIGN", entity: "license", userId: USER },
      { action: "ASSIGN", entity: "license", userId: OTHER },
    ]);
  });

  it("is not recorded when it stays the same", async () => {
    await put(USER, USER);

    expect(handOvers()).toEqual([]);
  });

  it("is recorded for a new licence", async () => {
    mockPrisma.licence.create.mockResolvedValue(licence(USER) as never);

    const res = await createLicence(
      createMockRequest("/api/licence", {
        method: "POST",
        body: {
          licencecategorytypeid: id(5),
          manufacturerid: id(6),
          supplierid: id(7),
          licenceduserid: USER,
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(handOvers()).toEqual([
      { action: "ASSIGN", entity: "license", userId: USER },
    ]);
  });

  it("is recorded when an update is undone", async () => {
    mockPrisma.licence.findFirst.mockResolvedValue(licence(OTHER) as never);
    mockPrisma.licence.update.mockResolvedValue(licence(USER) as never);

    await undoUpdate({
      logId: id(8),
      entity: "license",
      entityId: ITEM,
      changes: [["licenceduserid", { from: USER, to: OTHER }]],
      details: {},
      organizationId: "org-uuid-001",
      userId: id(9),
    });

    expect(handOvers()).toEqual([
      { action: "UNASSIGN", entity: "license", userId: OTHER },
      { action: "ASSIGN", entity: "license", userId: USER },
    ]);
  });
});
