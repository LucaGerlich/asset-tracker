import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

/**
 * Asset transfers stay inside the caller's organization: user and location
 * transfers only, writing through the organization filter. Moving an asset into
 * another organization was removed in 0.15.3 (TECHNICAL_DEBT item 83), so that
 * transfer type is refused for everyone, super-admins included.
 */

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

import { POST } from "@/app/api/asset/transfers/route";
import prisma from "@/lib/prisma";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { createAuditLog } from "@/lib/audit-log";

const mockPrisma = vi.mocked(prisma, true);

const CALLER_ORG = "org-uuid-001";
const ASSET_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LOCATION_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const transfer = (body: Record<string, unknown>) =>
  POST(
    createMockRequest("/api/asset/transfers", {
      method: "POST",
      body: { assetId: ASSET_ID, ...body },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.asset.findFirst.mockResolvedValue({
    assetid: ASSET_ID,
    organizationId: CALLER_ORG,
    locationid: null,
  } as Awaited<ReturnType<typeof prisma.asset.findFirst>>);
  // The row lock every hand-over takes on the asset.
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  mockPrisma.assetCheckout.findFirst.mockResolvedValue(null);
  mockPrisma.userAssets.findFirst.mockResolvedValue(null);
  mockPrisma.assetTransfer.create.mockResolvedValue({
    id: "transfer-0",
    transferType: "user",
  } as never);
});

const activeUser = { userid: USER_ID, isActive: true } as Awaited<
  ReturnType<typeof prisma.user.findFirst>
>;

describe("POST /api/asset/transfers", () => {
  it("refuses an organization transfer and moves nothing", async () => {
    const { status } = await parseResponse(
      await transfer({ transferType: "organization", toOrgId: OTHER_ORG }),
    );

    expect(status).toBe(400);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.asset.update).not.toHaveBeenCalled();
  });

  it("moves the asset to a location of the caller's organization", async () => {
    mockPrisma.location.findFirst.mockResolvedValue({
      locationid: LOCATION_ID,
    } as Awaited<ReturnType<typeof prisma.location.findFirst>>);

    const { status } = await parseResponse(
      await transfer({ transferType: "location", toLocationId: LOCATION_ID }),
    );

    expect(status).toBe(201);
    expect(mockPrisma.asset.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { assetid: ASSET_ID, organizationId: CALLER_ORG },
      }),
    );
  });

  it("closes the old check-out and opens one for the new holder", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(activeUser);

    const { status } = await parseResponse(
      await transfer({ transferType: "user", toUserId: USER_ID }),
    );

    expect(status).toBe(201);
    expect(mockPrisma.assetCheckout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "returned" }),
      }),
    );
    expect(mockPrisma.assetCheckout.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          checkedOutToType: "user",
          checkedOutTo: USER_ID,
        }),
      }),
    );
    expect(mockPrisma.userAssets.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userid: USER_ID, assetid: ASSET_ID }),
      }),
    );
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("assets_all");
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("user_assets_all");
  });

  it("opens a check-out to the location on a location transfer", async () => {
    mockPrisma.location.findFirst.mockResolvedValue({
      locationid: LOCATION_ID,
    } as Awaited<ReturnType<typeof prisma.location.findFirst>>);

    await transfer({ transferType: "location", toLocationId: LOCATION_ID });

    expect(mockPrisma.assetCheckout.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          checkedOutToType: "location",
          checkedOutToLocationId: LOCATION_ID,
        }),
      }),
    );
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("assets_all");
  });

  it.each([
    ["a deactivated user", false, "Available", "Target user is deactivated"],
    [
      "a retired asset",
      true,
      "Retired",
      "Asset is not available for check-out in its current status",
    ],
  ])("refuses %s like a check-out does", async (_, isActive, name, error) => {
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: USER_ID,
      isActive,
    } as Awaited<ReturnType<typeof prisma.user.findFirst>>);
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetid: ASSET_ID,
      organizationId: CALLER_ORG,
      statusType: { statustypename: name },
    } as never);

    const { status, body } = await parseResponse<{ error: string }>(
      await transfer({ transferType: "user", toUserId: USER_ID }),
    );

    expect(status).toBe(409);
    expect(body.error).toBe(error);
    expect(mockPrisma.assetTransfer.create).not.toHaveBeenCalled();
    expect(invalidateCacheByPrefix).not.toHaveBeenCalled();
  });

  it("refuses the person who already holds the asset", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(activeUser);
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userid: USER_ID,
    } as never);

    const { status, body } = await parseResponse<{ error: string }>(
      await transfer({ transferType: "user", toUserId: USER_ID }),
    );

    expect(status).toBe(409);
    expect(body.error).toBe("The asset is already held by this person");
    expect(mockPrisma.itemRequest.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.assetTransfer.create).not.toHaveBeenCalled();
  });

  it("refuses the location the asset is already checked out to", async () => {
    mockPrisma.location.findFirst.mockResolvedValue({
      locationid: LOCATION_ID,
    } as Awaited<ReturnType<typeof prisma.location.findFirst>>);
    mockPrisma.assetCheckout.findFirst.mockResolvedValue({
      checkedOutToLocationId: LOCATION_ID,
    } as never);

    const { status, body } = await parseResponse<{ error: string }>(
      await transfer({ transferType: "location", toLocationId: LOCATION_ID }),
    );

    expect(status).toBe(409);
    expect(body.error).toBe(
      "The asset is already checked out to this location",
    );
    expect(mockPrisma.assetCheckout.updateMany).not.toHaveBeenCalled();
  });

  it("names the new holder in the history instead of an internal ID", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({
      ...activeUser,
      firstname: "Jane",
      lastname: "Doe",
    } as never);
    mockPrisma.assetTransfer.create.mockResolvedValue({
      id: "transfer-1",
      transferType: "user",
    } as never);

    await transfer({ transferType: "user", toUserId: USER_ID });

    expect(vi.mocked(createAuditLog).mock.calls[0][0].details).toEqual({
      transferType: "user",
      transferredTo: "Jane Doe",
      userId: USER_ID,
      user: "Jane Doe",
    });
  });
});
