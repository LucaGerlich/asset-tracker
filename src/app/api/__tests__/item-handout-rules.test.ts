import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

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
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: (where: object) => where,
}));

import { POST as assignAccessory } from "@/app/api/userAccessoires/assign/route";
import { POST as assignLicence } from "@/app/api/licence/assign/route";
import { POST as assignSeat } from "@/app/api/licence/seats/route";
import { PUT as putLicence } from "@/app/api/licence/route";
import { POST as checkoutConsumable } from "@/app/api/consumable/checkout/route";
import { POST as checkoutKit } from "@/app/api/kits/[id]/checkout/route";
import { PUT as reassignAsset } from "@/app/api/userAssets/update/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const ITEM = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

const request = (body: Record<string, unknown>, method = "POST") =>
  createMockRequest("/api/x", { method, body }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  // The person is in the organization but deactivated.
  mockPrisma.user.findFirst.mockResolvedValue({
    userid: USER,
    isActive: false,
  } as never);
  mockPrisma.user.findMany.mockResolvedValue([{ userid: USER }] as never);
  mockPrisma.licence.findFirst.mockResolvedValue({
    licenceid: ITEM,
    seatCount: 5,
    licenceduserid: null,
  } as never);
  mockPrisma.licence.findMany.mockResolvedValue([]);
  mockPrisma.accessories.findFirst.mockResolvedValue({
    accessorieid: ITEM,
  } as never);
  mockPrisma.consumable.findFirst.mockResolvedValue({
    consumableid: ITEM,
    quantity: 5,
  } as never);
  mockPrisma.kit.findFirst.mockResolvedValue({
    id: ITEM,
    name: "Kit",
    isActive: true,
    items: [{ entityType: "accessory", entityId: ITEM, quantity: 1 }],
  } as never);
  mockPrisma.userAssets.findFirst.mockResolvedValue({
    userassetsid: ITEM,
  } as never);
});

describe("handing an item to a deactivated person", () => {
  it.each([
    [
      "an accessory",
      () => assignAccessory(request({ userId: USER, accessorieId: ITEM })),
    ],
    [
      "a licence",
      () => assignLicence(request({ userId: USER, licenceId: ITEM })),
    ],
    [
      "a licence seat",
      () => assignSeat(request({ userId: USER, licenceId: ITEM })),
    ],
    [
      "a licence in the licence form",
      () =>
        putLicence(request({ licenceid: ITEM, licenceduserid: USER }, "PUT")),
    ],
    [
      "a consumable",
      () => checkoutConsumable(request({ userId: USER, consumableId: ITEM })),
    ],
    [
      "a kit",
      () =>
        checkoutKit(request({ userId: USER }), {
          params: Promise.resolve({ id: ITEM }),
        }),
    ],
    [
      "an asset by reassigning it",
      () => reassignAsset(request({ userAssetsId: ITEM, userId: USER }, "PUT")),
    ],
  ])("is refused for %s", async (_, handOut) => {
    const { status, body } = await parseResponse<{ error: string }>(
      await handOut(),
    );

    expect(status).toBe(409);
    expect(body.error).toBe("Target user is deactivated");
    expect(mockPrisma.userAccessoires.create).not.toHaveBeenCalled();
    expect(mockPrisma.licence.update).not.toHaveBeenCalled();
    expect(mockPrisma.licenceSeatAssignment.create).not.toHaveBeenCalled();
    expect(mockPrisma.consumable_checkouts.create).not.toHaveBeenCalled();
    expect(mockPrisma.userAssets.update).not.toHaveBeenCalled();
  });
});

describe("POST /api/userAccessoires/assign in parallel", () => {
  it("locks the accessory before looking for an assignment", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({ isActive: true } as never);

    await assignAccessory(request({ userId: USER, accessorieId: ITEM }));

    expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.userAccessoires.findFirst.mock.invocationCallOrder[0],
    );
  });
});

describe("PUT /api/licence seat count", () => {
  // Three seats in use: two seat rows and a direct holder.
  beforeEach(() => {
    mockPrisma.licenceSeatAssignment.findMany.mockResolvedValue([
      { userId: "a" },
      { userId: "b" },
    ] as never);
    mockPrisma.licence.findFirst.mockResolvedValue({
      licenceid: ITEM,
      seatCount: 5,
      licenceduserid: "c",
    } as never);
    mockPrisma.licence.update.mockResolvedValue({} as never);
  });

  const put = async (body: Record<string, unknown>) =>
    parseResponse<{ error: string }>(
      await putLicence(request({ licenceid: ITEM, ...body }, "PUT")),
    );

  it("holds the licence row and counts against what it reads then", async () => {
    await put({ seatCount: 3 });

    expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.licenceSeatAssignment.findMany.mock.invocationCallOrder[0],
    );
    expect(mockPrisma.$transaction.mock.calls[0][1]).toBeUndefined();
  });

  it("refuses fewer seats than are in use", async () => {
    const { status, body } = await put({ seatCount: 2 });
    expect(status).toBe(409);
    expect(body.error).toBe(
      "3 seats are in use. The seat count cannot be lower than that.",
    );
    expect(mockPrisma.licence.update).not.toHaveBeenCalled();
  });

  it("accepts exactly the number in use", async () => {
    const { status } = await put({ seatCount: 3 });
    expect(status).toBe(200);
  });

  it.each([2.5, 0, "4", null])("refuses the seat count %s", async (value) => {
    const { status, body } = await put({ seatCount: value });
    expect(status).toBe(400);
    expect(body.error).toBe("Seat count must be a whole number of 1 or more");
  });

  it("clears the purchase price sent as an empty text", async () => {
    const { status } = await put({ purchaseprice: "" });
    expect(status).toBe(200);
    expect(mockPrisma.licence.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ purchaseprice: null }),
      }),
    );
  });
});
