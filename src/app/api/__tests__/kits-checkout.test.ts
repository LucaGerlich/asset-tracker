import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "CREATE" },
  AUDIT_ENTITIES: { KIT: "KIT" },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));

import { POST } from "@/app/api/kits/[id]/checkout/route";
import prisma from "@/lib/prisma";
import { createAuditLog } from "@/lib/audit-log";
import { requirePermission } from "@/lib/api-auth";

const mockPrisma = vi.mocked(prisma, true);

const KIT_ID = "00000000-0000-4000-8000-000000000003";
const USER_ID = "00000000-0000-4000-8000-000000000002";
const CATEGORY_ID = "00000000-0000-4000-8000-000000000004";
const ACCESSORY_ID = "00000000-0000-4000-8000-000000000005";
const LICENCE_ID = "00000000-0000-4000-8000-000000000006";
const COMPONENT_ID = "00000000-0000-4000-8000-000000000007";
const asset = (n: number, status = "Available") => ({
  assetid: `00000000-0000-4000-8000-00000000010${n}`,
  assetname: `Laptop ${n}`,
  statusType: { statustypename: status },
});

const post = () =>
  POST(
    createMockRequest(`/api/kits/${KIT_ID}/checkout`, {
      method: "POST",
      body: { userId: USER_ID },
    }) as never,
    { params: Promise.resolve({ id: KIT_ID }) },
  );

const answer = async () => parseResponse<{ error: string }>(await post());

function kit(items: Record<string, unknown>[]) {
  mockPrisma.kit.findFirst.mockResolvedValue({
    id: KIT_ID,
    name: "Starter",
    isActive: true,
    items,
  } as never);
}

const laptops = (quantity: number) => ({
  entityType: "asset_category",
  entityId: CATEGORY_ID,
  quantity,
});
const mouse = {
  entityType: "accessory",
  entityId: ACCESSORY_ID,
  quantity: 1,
};
const office = { entityType: "licence", entityId: LICENCE_ID, quantity: 1 };
const ram = { entityType: "component", entityId: COMPONENT_ID, quantity: 2 };

/** The assets of the category, each with the status check-out will find. */
function stock(assets: ReturnType<typeof asset>[]) {
  mockPrisma.asset.findMany.mockResolvedValue(assets as never);
  mockPrisma.asset.findFirst.mockImplementation(
    (async (args: { where: { assetid: string } }) =>
      assets.find((a) => a.assetid === args.where.assetid) ?? null) as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePermission).mockResolvedValue({
    id: "admin-1",
    isAdmin: true,
    organizationId: "org-1",
    orgStatus: "active",
  } as never);
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  mockPrisma.user.findFirst.mockResolvedValue({
    userid: USER_ID,
    isActive: true,
    firstname: "A",
    lastname: "B",
  } as never);
  mockPrisma.assetCategoryType.findMany.mockResolvedValue([
    { assetcategorytypeid: CATEGORY_ID, assetcategorytypename: "Laptops" },
  ] as never);
  mockPrisma.accessories.findMany.mockResolvedValue([
    { accessorieid: ACCESSORY_ID, accessoriename: "Mouse" },
  ] as never);
  mockPrisma.licence.findMany.mockResolvedValue([
    {
      licenceid: LICENCE_ID,
      licencekey: null,
      licensedtoemail: "it@example.com",
    },
  ] as never);
  mockPrisma.component.findMany.mockResolvedValue([
    { id: COMPONENT_ID, name: "RAM" },
  ] as never);
  mockPrisma.licence.findFirst.mockResolvedValue({
    licenceid: LICENCE_ID,
    seatCount: 1,
    licenceduserid: null,
  } as never);
  mockPrisma.licenceSeatAssignment.aggregate.mockResolvedValue({
    _max: { seatNumber: null },
  } as never);
  mockPrisma.licenceSeatAssignment.create.mockResolvedValue({
    id: "seat-1",
    seatNumber: 1,
  } as never);
  mockPrisma.component.findFirst.mockResolvedValue({
    remainingQuantity: 5,
  } as never);
  mockPrisma.component.updateMany.mockResolvedValue({ count: 1 } as never);
  mockPrisma.statusType.findFirst.mockResolvedValue({
    statustypeid: "active-status",
  } as never);
  stock([asset(1), asset(2), asset(3)]);
});

describe("POST /api/kits/[id]/checkout", () => {
  it("hands out as many assets as the kit asks for, as a normal check-out", async () => {
    kit([laptops(2)]);

    const res = await post();

    expect(res.status).toBe(201);
    expect(mockPrisma.assetCheckout.create).toHaveBeenCalledTimes(2);
    expect(mockPrisma.userAssets.create).toHaveBeenCalledTimes(2);
    expect(mockPrisma.asset.update).toHaveBeenCalledTimes(2);
  });

  it("passes over blocked and requested assets", async () => {
    stock([asset(1, "Retired"), asset(2, "Pending"), asset(3)]);
    kit([laptops(1)]);

    const res = await post();

    expect(res.status).toBe(201);
    expect(mockPrisma.userAssets.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.userAssets.create.mock.calls[0][0].data.assetid).toBe(
      asset(3).assetid,
    );
  });

  it("looks only at assets that nobody holds", async () => {
    kit([laptops(1)]);

    await post();

    expect(mockPrisma.asset.findMany.mock.calls[0][0]?.where).toMatchObject({
      assetcategorytypeid: CATEGORY_ID,
      organizationId: "org-1",
      checkouts: { none: { status: { in: ["checked_out", "overdue"] } } },
      userAssets: { none: {} },
    });
  });

  it("hands out nothing when something is missing, and says what", async () => {
    stock([asset(1)]);
    mockPrisma.licence.findFirst.mockResolvedValue({
      seatCount: 1,
      licenceduserid: "someone-else",
    } as never);
    mockPrisma.component.findFirst.mockResolvedValue({
      remainingQuantity: 1,
    } as never);
    mockPrisma.component.updateMany.mockResolvedValue({ count: 0 } as never);
    kit([ram, office, laptops(2)]);

    const { status, body } = await answer();

    expect(status).toBe(409);
    expect(body.error).toBe(
      "Nothing was checked out. Missing: 1 of 2 assets in Laptops; 2 of component RAM (1 in stock); a free seat of Licence (it@example.com).",
    );
  });

  it("does the whole hand-out in one transaction of row locks", async () => {
    kit([laptops(1)]);

    await post();

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    // Every item is held by a row lock, as in the other hand-outs.
    expect(mockPrisma.$transaction.mock.calls[0][1]).toBeUndefined();
  });

  it("does not count an asset the person received in the meantime", async () => {
    mockPrisma.assetCheckout.findFirst.mockResolvedValueOnce({
      id: "open",
      checkedOutTo: USER_ID,
    } as never);
    mockPrisma.userAssets.findFirst.mockResolvedValueOnce({
      userid: USER_ID,
    } as never);
    kit([laptops(1)]);

    const res = await post();

    expect(res.status).toBe(201);
    expect(mockPrisma.userAssets.create.mock.calls[0][0].data.assetid).toBe(
      asset(2).assetid,
    );
  });

  it("writes the handed-out items into the history as names", async () => {
    kit([mouse, ram, laptops(1)]);

    await post();

    expect(vi.mocked(createAuditLog).mock.calls[0][0].details).toMatchObject({
      items: "Laptop 1, 2 x RAM, Mouse",
    });
    expect(
      vi.mocked(createAuditLog).mock.calls[0][0].details,
    ).not.toHaveProperty("results");
  });

  it("names the person in the history of what they get, not of components", async () => {
    kit([mouse, ram, laptops(1)]);

    await post();

    const details = (entityId: string) =>
      vi
        .mocked(createAuditLog)
        .mock.calls.find((c) => c[0].entityId === entityId)?.[0].details;
    expect(details(ACCESSORY_ID)).toMatchObject({ userId: USER_ID });
    expect(details(asset(1).assetid)).toMatchObject({ userId: USER_ID });
    // A component goes into the asset, and is returned from it.
    expect(details(COMPONENT_ID)).not.toHaveProperty("userId");
    expect(details(COMPONENT_ID)).toMatchObject({
      asset: "Laptop 1",
      assetId: asset(1).assetid,
      quantity: 2,
    });
  });

  it("assigns the accessory and the licence seat", async () => {
    kit([mouse, office]);

    const res = await post();

    expect(res.status).toBe(201);
    expect(mockPrisma.userAccessoires.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.licenceSeatAssignment.create).toHaveBeenCalledTimes(1);
  });

  it("puts a component into the asset it hands out and takes it from stock", async () => {
    kit([ram, laptops(1)]);

    const res = await post();

    expect(res.status).toBe(201);
    expect(mockPrisma.componentCheckout.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({
        componentId: COMPONENT_ID,
        assetId: asset(1).assetid,
        quantity: 2,
      }),
    );
    expect(mockPrisma.component.updateMany).toHaveBeenCalledWith({
      where: { id: COMPONENT_ID, remainingQuantity: { gte: 2 } },
      data: { remainingQuantity: { decrement: 2 } },
    });
  });

  it("refuses a component when the kit hands out no asset", async () => {
    kit([ram]);

    const { status, body } = await answer();

    expect(status).toBe(409);
    expect(body.error).toContain("an asset to hold component RAM");
  });

  it("names a deleted item", async () => {
    mockPrisma.accessories.findMany.mockResolvedValue([]);
    mockPrisma.$queryRaw.mockResolvedValue([]);
    kit([mouse]);

    const { status, body } = await answer();

    expect(status).toBe(409);
    expect(body.error).toContain("a deleted accessory");
  });

  it("refuses a kit without items", async () => {
    kit([]);

    const { status, body } = await answer();

    expect(status).toBe(409);
    expect(body.error).toBe("This kit has no items to check out.");
  });

  it.each(["P2034", "P2002"])("answers 409 on a %s conflict", async (code) => {
    kit([laptops(1)]);
    mockPrisma.assetCheckout.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("conflict", {
        code,
        clientVersion: "test",
      }),
    );

    const { status, body } = await answer();

    expect(status).toBe(409);
    expect(body.error).toMatch(/retry/i);
  });
});
