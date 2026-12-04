import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Prisma } from "@prisma/client";

vi.mock("@/lib/item-lock", () => ({ lockItem: vi.fn() }));

import {
  checkInAsset,
  checkOutAsset,
  refusalStatus,
  toCheckoutTarget,
} from "@/lib/asset-assignment";
import { lockItem } from "@/lib/item-lock";

const ASSET = "00000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-000000000002";
const OTHER = "00000000-0000-4000-8000-000000000003";
const ORG = "00000000-0000-4000-8000-0000000000aa";
const ACTOR = "00000000-0000-4000-8000-000000000009";

const makeTx = () => ({
  asset: { findFirst: vi.fn(), update: vi.fn() },
  user: { findFirst: vi.fn() },
  assetCheckout: {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  userAssets: {
    findFirst: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
  assetReservation: { findFirst: vi.fn() },
  itemRequest: { updateMany: vi.fn() },
  statusType: { findFirst: vi.fn() },
});

type MockTx = ReturnType<typeof makeTx>;
const asTx = (tx: MockTx) => tx as unknown as Prisma.TransactionClient;

let tx: MockTx;

beforeEach(() => {
  vi.clearAllMocks();
  tx = makeTx();
  vi.mocked(lockItem).mockResolvedValue(true);
  tx.asset.findFirst.mockResolvedValue({
    statusType: { statustypename: "Available" },
  });
  tx.user.findFirst.mockResolvedValue({ isActive: true });
  tx.assetCheckout.findFirst.mockResolvedValue(null);
  tx.assetCheckout.create.mockResolvedValue({ id: "co-1" });
  tx.assetCheckout.updateMany.mockResolvedValue({ count: 0 });
  tx.userAssets.findFirst.mockResolvedValue(null);
  tx.userAssets.create.mockResolvedValue({
    userassetsid: "ua-1",
    userid: USER,
  });
  tx.userAssets.deleteMany.mockResolvedValue({ count: 0 });
  tx.assetReservation.findFirst.mockResolvedValue(null);
  tx.itemRequest.updateMany.mockResolvedValue({ count: 0 });
  tx.statusType.findFirst.mockImplementation(
    async ({ where }: { where: { statustypename: { equals: string } } }) => ({
      statustypeid: `status-${where.statustypename.equals}`,
    }),
  );
});

const checkOut = (
  target: Parameters<typeof checkOutAsset>[1]["target"] = {
    type: "user",
    userId: USER,
  },
) =>
  checkOutAsset(asTx(tx), {
    assetId: ASSET,
    organizationId: ORG,
    actorId: ACTOR,
    target,
  });

describe("checkOutAsset", () => {
  it("writes the checkout record, the assignment and the Active status", async () => {
    const result = await checkOut();
    expect(result).toMatchObject({
      ok: true,
      idempotent: false,
      statusChanged: true,
    });
    expect(tx.assetCheckout.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        assetId: ASSET,
        checkedOutToType: "user",
        checkedOutTo: USER,
        checkedOutBy: ACTOR,
        status: "checked_out",
      }),
    });
    expect(tx.userAssets.create).toHaveBeenCalledWith({
      data: {
        assetid: ASSET,
        userid: USER,
        creation_date: expect.any(Date),
      },
    });
    expect(tx.asset.update).toHaveBeenCalledWith({
      where: { assetid: ASSET },
      data: { statustypeid: "status-Active" },
    });
  });

  it("locks the asset inside the organisation before reading", async () => {
    await checkOut();
    expect(lockItem).toHaveBeenCalledWith(tx, "asset", ASSET, ORG);
  });

  it("refuses with not_found when the lock finds no row", async () => {
    vi.mocked(lockItem).mockResolvedValue(false);
    const result = await checkOut();
    expect(result).toMatchObject({ ok: false, reason: "not_found" });
    expect(tx.assetCheckout.create).not.toHaveBeenCalled();
  });

  it.each(["Retired", "Disposed", "Lost/Stolen", "Out for Repair", "Archived"])(
    "refuses an asset in status %s",
    async (name) => {
      tx.asset.findFirst.mockResolvedValue({
        statusType: { statustypename: name },
      });
      const result = await checkOut();
      expect(result).toMatchObject({ ok: false, reason: "blocked_status" });
      expect(tx.assetCheckout.create).not.toHaveBeenCalled();
      expect(tx.userAssets.create).not.toHaveBeenCalled();
      expect(tx.asset.update).not.toHaveBeenCalled();
    },
  );

  it("refuses a deactivated user", async () => {
    tx.user.findFirst.mockResolvedValue({ isActive: false });
    expect(await checkOut()).toMatchObject({
      ok: false,
      reason: "inactive_user",
    });
    expect(tx.assetCheckout.create).not.toHaveBeenCalled();
  });

  it("refuses a user of another organisation", async () => {
    tx.user.findFirst.mockResolvedValue(null);
    expect(await checkOut()).toMatchObject({
      ok: false,
      reason: "foreign_user",
    });
    expect(tx.user.findFirst).toHaveBeenCalledWith({
      where: { userid: USER, organizationId: ORG },
      select: { isActive: true },
    });
  });

  it("refuses an asset held by another user", async () => {
    tx.userAssets.findFirst.mockResolvedValue({ userid: OTHER });
    expect(await checkOut()).toMatchObject({
      ok: false,
      reason: "already_assigned",
    });
    expect(tx.assetCheckout.create).not.toHaveBeenCalled();
  });

  it("refuses an asset with an open checkout to someone else", async () => {
    tx.assetCheckout.findFirst.mockResolvedValue({
      id: "co-0",
      checkedOutTo: OTHER,
    });
    const result = await checkOut();
    expect(result).toMatchObject({ ok: false, reason: "already_assigned" });
    expect(result.ok === false && result.message).toMatch(
      /already checked out/,
    );
  });

  it("refuses an asset with an open checkout to a location", async () => {
    tx.assetCheckout.findFirst.mockResolvedValue({
      id: "co-0",
      checkedOutTo: null,
    });
    expect(await checkOut()).toMatchObject({
      ok: false,
      reason: "already_assigned",
    });
  });

  it("refuses an asset reserved by someone else today", async () => {
    tx.assetReservation.findFirst.mockResolvedValue({ id: "r-1" });
    expect(await checkOut()).toMatchObject({ ok: false, reason: "reserved" });
    expect(tx.assetReservation.findFirst).toHaveBeenCalledWith({
      where: {
        assetId: ASSET,
        status: "approved",
        startDate: { lt: expect.any(Date) },
        endDate: { gte: expect.any(Date) },
        userId: { not: USER },
      },
      select: { id: true },
    });
    expect(tx.assetCheckout.create).not.toHaveBeenCalled();
  });

  it("is idempotent for an asset the same user already holds", async () => {
    const existingCheckout = { id: "co-0", checkedOutTo: USER };
    const existingAssignment = { userassetsid: "ua-0", userid: USER };
    tx.assetCheckout.findFirst.mockResolvedValue(existingCheckout);
    tx.userAssets.findFirst.mockResolvedValue(existingAssignment);
    const result = await checkOut();
    expect(result).toMatchObject({
      ok: true,
      idempotent: true,
      checkout: existingCheckout,
      assignment: existingAssignment,
    });
    expect(tx.assetCheckout.create).not.toHaveBeenCalled();
    expect(tx.userAssets.create).not.toHaveBeenCalled();
  });

  it("repairs an open checkout that has no assignment", async () => {
    tx.assetCheckout.findFirst.mockResolvedValue({
      id: "co-0",
      checkedOutTo: USER,
    });
    const result = await checkOut();
    expect(result).toMatchObject({ ok: true, idempotent: false });
    expect(tx.assetCheckout.create).not.toHaveBeenCalled();
    expect(tx.userAssets.create).toHaveBeenCalledTimes(1);
  });

  it("checks out to a location without an assignment", async () => {
    const result = await checkOut({ type: "location", locationId: "loc-1" });
    expect(result).toMatchObject({ ok: true, assignment: null });
    expect(tx.user.findFirst).not.toHaveBeenCalled();
    expect(tx.userAssets.create).not.toHaveBeenCalled();
    expect(tx.assetCheckout.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        checkedOutToType: "location",
        checkedOutToLocationId: "loc-1",
        checkedOutTo: null,
      }),
    });
    expect(tx.asset.update).toHaveBeenCalled();
  });

  it("keeps working when the organisation renamed the Active status", async () => {
    tx.statusType.findFirst.mockResolvedValue(null);
    const result = await checkOut();
    expect(result).toMatchObject({ ok: true, statusChanged: false });
    expect(tx.asset.update).not.toHaveBeenCalled();
  });
});

describe("checkInAsset", () => {
  const checkIn = (extra: { checkoutId?: string; userId?: string } = {}) =>
    checkInAsset(asTx(tx), {
      assetId: ASSET,
      organizationId: ORG,
      ...extra,
    });

  it("closes the checkouts, removes the assignment and sets Available", async () => {
    tx.assetCheckout.updateMany.mockResolvedValue({ count: 1 });
    tx.userAssets.deleteMany.mockResolvedValue({ count: 1 });
    const result = await checkIn();
    expect(result).toMatchObject({
      ok: true,
      closedCheckouts: 1,
      removedAssignments: 1,
      statusChanged: true,
    });
    expect(tx.assetCheckout.updateMany).toHaveBeenCalledWith({
      where: { assetId: ASSET, status: { in: ["checked_out", "overdue"] } },
      data: { returnDate: expect.any(Date), status: "returned" },
    });
    expect(tx.userAssets.deleteMany).toHaveBeenCalledWith({
      where: { assetid: ASSET },
    });
    expect(tx.asset.update).toHaveBeenCalledWith({
      where: { assetid: ASSET },
      data: { statustypeid: "status-Available" },
    });
  });

  it("closes the open holder requests of the asset", async () => {
    tx.itemRequest.updateMany.mockResolvedValue({ count: 1 });
    const result = await checkIn();
    expect(result).toMatchObject({ ok: true, closedRequests: 1 });
    expect(tx.itemRequest.updateMany).toHaveBeenCalledWith({
      where: {
        entityType: "asset",
        entityId: ASSET,
        status: { in: ["approved", "return_pending"] },
      },
      data: {
        status: "returned",
        returnedAt: expect.any(Date),
        updatedAt: expect.any(Date),
      },
    });
  });

  it("closes only the named user's request when a user is named", async () => {
    await checkIn({ userId: USER });
    expect(tx.itemRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: USER }),
      }),
    );
  });

  it("leaves a retired asset retired", async () => {
    tx.asset.findFirst.mockResolvedValue({
      statusType: { statustypename: "Retired" },
    });
    tx.userAssets.deleteMany.mockResolvedValue({ count: 1 });
    const result = await checkIn();
    expect(result).toMatchObject({ ok: true, statusChanged: false });
    expect(tx.asset.update).not.toHaveBeenCalled();
  });

  it("is fine without any assignment or checkout", async () => {
    const result = await checkIn();
    expect(result).toMatchObject({
      ok: true,
      closedCheckouts: 0,
      removedAssignments: 0,
      statusChanged: true,
    });
  });

  it("closes exactly the given checkout, compare-and-set", async () => {
    tx.assetCheckout.update.mockResolvedValue({
      id: "co-1",
      status: "returned",
    });
    const result = await checkIn({ checkoutId: "co-1" });
    expect(result).toMatchObject({
      ok: true,
      checkout: { id: "co-1" },
      closedCheckouts: 1,
    });
    expect(tx.assetCheckout.update).toHaveBeenCalledWith({
      where: {
        id: "co-1",
        assetId: ASSET,
        status: { in: ["checked_out", "overdue"] },
      },
      data: { returnDate: expect.any(Date), status: "returned" },
    });
    expect(tx.assetCheckout.updateMany).not.toHaveBeenCalled();
  });

  it("lets a lost compare-and-set propagate", async () => {
    tx.assetCheckout.update.mockRejectedValue(
      Object.assign(new Error("none"), { code: "P2025" }),
    );
    await expect(checkIn({ checkoutId: "co-1" })).rejects.toMatchObject({
      code: "P2025",
    });
  });

  it("only touches the given user's rows when a user is named", async () => {
    await checkIn({ userId: USER });
    expect(tx.assetCheckout.updateMany).toHaveBeenCalledWith({
      where: {
        assetId: ASSET,
        status: { in: ["checked_out", "overdue"] },
        checkedOutTo: USER,
      },
      data: expect.any(Object),
    });
    expect(tx.userAssets.deleteMany).toHaveBeenCalledWith({
      where: { assetid: ASSET, userid: USER },
    });
  });

  it("keeps the status while another user still holds the asset", async () => {
    tx.userAssets.findFirst.mockResolvedValue({ userassetsid: "ua-9" });
    const result = await checkIn({ userId: USER });
    expect(result).toMatchObject({ ok: true, statusChanged: false });
    expect(tx.asset.update).not.toHaveBeenCalled();
  });

  it("returns not_found when the lock finds no row", async () => {
    vi.mocked(lockItem).mockResolvedValue(false);
    expect(await checkIn()).toMatchObject({ ok: false, reason: "not_found" });
    expect(tx.assetCheckout.updateMany).not.toHaveBeenCalled();
  });
});

describe("refusalStatus", () => {
  it("maps a missing asset to 404 and every other refusal to 409", () => {
    expect(refusalStatus("not_found")).toBe(404);
    for (const reason of [
      "blocked_status",
      "inactive_user",
      "foreign_user",
      "already_assigned",
      "reserved",
    ] as const) {
      expect(refusalStatus(reason)).toBe(409);
    }
  });
});

describe("toCheckoutTarget", () => {
  it("builds the target of the chosen type", () => {
    expect(toCheckoutTarget({ type: "user", userId: USER })).toEqual({
      type: "user",
      userId: USER,
    });
    expect(toCheckoutTarget({ type: "location", locationId: "l" })).toEqual({
      type: "location",
      locationId: "l",
    });
    expect(toCheckoutTarget({ type: "asset", assetId: "a" })).toEqual({
      type: "asset",
      assetId: "a",
    });
  });

  it("throws when the id of the chosen type is missing", () => {
    expect(() => toCheckoutTarget({ type: "user", locationId: "l" })).toThrow();
  });
});
