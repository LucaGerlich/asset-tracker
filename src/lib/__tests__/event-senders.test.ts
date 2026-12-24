import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/webhooks", () => ({ triggerWebhook: vi.fn() }));
vi.mock("@/lib/org-access", () => ({ getCachedOrgAccess: vi.fn() }));

import prisma from "@/lib/prisma";
import { getCachedOrgAccess } from "@/lib/org-access";
import { triggerWebhook } from "@/lib/webhooks";
import { dispatchAssetEvents } from "@/lib/asset-events";
import { announceExpiringLicences } from "@/lib/licence-expiry-events";
import { announceSsoLogin } from "@/lib/sso-login-event";
import { writesAssetEvents } from "@/lib/asset-event-writes";

const mockPrisma = vi.mocked(prisma, true);
const sent = vi.mocked(triggerWebhook);

const ORG = "org-a";
const due = new Date("2027-01-02T00:00:00.000Z");
const licence = (notified: Date | null) => ({
  licenceid: "l1",
  expirationdate: due,
  expiringNotifiedFor: notified,
  organizationId: ORG,
  licenceCategoryType: { licencecategorytypename: "Office" },
});

beforeEach(() => vi.clearAllMocks());

describe("assignment events", () => {
  it("sends who got and who gave back an asset", async () => {
    const event = (id: number, kind: string, userId: string) => ({
      id,
      kind,
      userId,
      assetId: "asset-1",
      assetName: "Laptop",
      assetTag: "T1",
      organizationId: ORG,
    });
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{ last: 2 }])
      .mockResolvedValueOnce([
        event(2, "assigned", "u2"),
        event(1, "unassigned", "u1"),
      ])
      .mockResolvedValue([]);
    // Deleted together with the assignment: nothing left to look up.
    mockPrisma.asset.findMany.mockResolvedValue([]);

    await dispatchAssetEvents();

    expect(sent.mock.calls).toEqual(
      [
        ["asset.unassigned", "u1"],
        ["asset.assigned", "u2"],
      ].map(([name, userId]) => [
        name,
        { assetId: "asset-1", assetName: "Laptop", assetTag: "T1", userId },
        ORG,
      ]),
    );
  });

  it.each(["create", "deleteMany", "update"])(
    "processes after userAssets.%s",
    (operation) => {
      expect(writesAssetEvents("userAssets", operation, {})).toBe(true);
    },
  );
});

describe("announceExpiringLicences", () => {
  beforeEach(() => {
    mockPrisma.webhook.findFirst.mockResolvedValue({ id: "w1" } as never);
    mockPrisma.licence.updateMany.mockResolvedValue({ count: 1 });
    vi.mocked(getCachedOrgAccess).mockResolvedValue({
      status: "active",
    } as never);
  });

  it("keeps quiet and marks nothing for a locked-out organization", async () => {
    vi.mocked(getCachedOrgAccess).mockResolvedValue({
      status: "locked_out",
    } as never);
    mockPrisma.licence.findMany.mockResolvedValue([licence(null)] as never);

    await announceExpiringLicences();

    expect(sent).not.toHaveBeenCalled();
    expect(mockPrisma.licence.updateMany).not.toHaveBeenCalled();
  });

  it("sends once per licence and expiry date, without the key", async () => {
    mockPrisma.licence.findMany.mockResolvedValue([licence(null)] as never);

    await announceExpiringLicences();

    expect(sent).toHaveBeenCalledWith(
      "license.expiring",
      { licenseId: "l1", licenseName: "Office", expirationDate: "2027-01-02" },
      ORG,
    );
    expect(mockPrisma.licence.updateMany.mock.calls[0][0]?.where).toMatchObject(
      {
        licenceid: "l1",
        organizationId: ORG,
      },
    );
  });

  it("does not repeat what another run or an earlier day sent", async () => {
    mockPrisma.licence.findMany.mockResolvedValue([licence(due)] as never);
    await announceExpiringLicences();

    mockPrisma.licence.findMany.mockResolvedValue([licence(null)] as never);
    mockPrisma.licence.updateMany.mockResolvedValue({ count: 0 });
    await announceExpiringLicences();

    expect(sent).not.toHaveBeenCalled();
  });

  it("marks nothing while no webhook listens", async () => {
    mockPrisma.webhook.findFirst.mockResolvedValue(null);
    mockPrisma.licence.findMany.mockResolvedValue([licence(null)] as never);

    await announceExpiringLicences();

    expect(mockPrisma.licence.updateMany).not.toHaveBeenCalled();
  });
});

describe("announceSsoLogin", () => {
  beforeEach(() => {
    mockPrisma.user.findUnique.mockResolvedValue({
      organizationId: ORG,
    } as never);
  });

  it("sends a sign-in through an identity provider", async () => {
    await announceSsoLogin("u1", "/oauth2/callback/:providerId", "microsoft");

    expect(sent).toHaveBeenCalledWith(
      "user.sso_login",
      { userId: "u1", provider: "microsoft" },
      ORG,
    );
  });

  it("sends nothing for other new sessions", async () => {
    await announceSsoLogin("u1", "/sign-in/email", undefined);
    await announceSsoLogin("u1", undefined, undefined);

    expect(sent).not.toHaveBeenCalled();
  });
});
