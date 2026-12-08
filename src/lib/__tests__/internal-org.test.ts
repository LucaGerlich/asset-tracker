// src/lib/__tests__/internal-org.test.ts
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import {
  TEST_NEW_ORG_ENTITLEMENTS,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/control-plane/billing-contact", () => ({
  getBillingContacts: vi.fn(),
}));

import prisma from "@/lib/prisma";
import { getBillingContacts } from "@/lib/control-plane/billing-contact";
import {
  internalOrgSelect,
  statusSnapshot,
  toInternalOrgs,
  type InternalOrgRow,
} from "@/lib/control-plane/internal-org";

const mockPrisma = vi.mocked(prisma, true);
// Prisma's groupBy generics do not survive vi.mocked (TS2615), so these two
// mocks are typed loosely.
const assetGroupBy = prisma.asset.groupBy as unknown as Mock;
const userGroupBy = prisma.user.groupBy as unknown as Mock;
const mockBillingContacts = vi.mocked(getBillingContacts);

const NOW = new Date("2026-10-12T10:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ORG_C = "33333333-3333-4333-8333-333333333333";

function orgRow(overrides: Partial<InternalOrgRow> = {}): InternalOrgRow {
  return {
    id: ORG_A,
    name: "Acme",
    slug: "acme",
    createdAt: new Date("2026-09-01T08:00:00.000Z"),
    isActive: true,
    suspendedAt: null,
    lockedAt: null,
    entitlements: { features: ["api_keys"], maxAssets: 100, maxUsers: 3 },
    plan: "professional",
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
    trialEndsAt: null,
    ...overrides,
  };
}

function useUsage(
  assets: Record<string, number>,
  users: Record<string, number>,
) {
  const rows = (counts: Record<string, number>) =>
    Object.entries(counts).map(([organizationId, count]) => ({
      organizationId,
      _count: { _all: count },
    }));
  assetGroupBy.mockResolvedValue(rows(assets) as never);
  userGroupBy.mockResolvedValue(rows(users) as never);
}

async function mapOne(row: InternalOrgRow) {
  const [org] = await toInternalOrgs([row]);
  return org;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  stubCloudMode();
  useUsage({}, {});
  mockBillingContacts.mockResolvedValue(new Map());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("internalOrgSelect", () => {
  it("selects exactly the columns the internal API reports", () => {
    expect(Object.keys(internalOrgSelect).sort()).toEqual([
      "createdAt",
      "entitlements",
      "id",
      "isActive",
      "lockedAt",
      "name",
      "plan",
      "slug",
      "stripeCustomerId",
      "stripeSubscriptionId",
      "suspendedAt",
      "trialEndsAt",
    ]);
  });
});

describe("toInternalOrgs: queries", () => {
  it("returns an empty list without any query", async () => {
    expect(await toInternalOrgs([])).toEqual([]);
    expect(assetGroupBy).not.toHaveBeenCalled();
    expect(userGroupBy).not.toHaveBeenCalled();
    expect(mockBillingContacts).not.toHaveBeenCalled();
  });

  it("uses a fixed number of queries however many organizations it maps", async () => {
    const rows = [
      orgRow({ id: ORG_A }),
      orgRow({ id: ORG_B, slug: "b" }),
      orgRow({ id: ORG_C, slug: "c" }),
    ];

    await toInternalOrgs(rows);

    expect(assetGroupBy).toHaveBeenCalledTimes(1);
    expect(userGroupBy).toHaveBeenCalledTimes(1);
    expect(mockBillingContacts).toHaveBeenCalledTimes(1);
    expect(mockBillingContacts).toHaveBeenCalledWith([ORG_A, ORG_B, ORG_C]);
    expect(mockPrisma.asset.count).not.toHaveBeenCalled();
    expect(mockPrisma.user.count).not.toHaveBeenCalled();
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("counts all assets but only active users, per organization id", async () => {
    await toInternalOrgs([orgRow({ id: ORG_A }), orgRow({ id: ORG_B })]);

    expect(assetGroupBy).toHaveBeenCalledWith({
      by: ["organizationId"],
      where: { organizationId: { in: [ORG_A, ORG_B] } },
      _count: { _all: true },
    });
    expect(userGroupBy).toHaveBeenCalledWith({
      by: ["organizationId"],
      where: { organizationId: { in: [ORG_A, ORG_B] }, isActive: true },
      _count: { _all: true },
    });
  });
});

describe("toInternalOrgs: fields", () => {
  it("maps the identity, timestamps and legacy billing columns", async () => {
    const org = await mapOne(
      orgRow({
        trialEndsAt: new Date("2026-10-20T00:00:00.000Z"),
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        plan: "starter",
      }),
    );

    expect(org).toMatchObject({
      id: ORG_A,
      name: "Acme",
      slug: "acme",
      createdAt: "2026-09-01T08:00:00.000Z",
      isActive: true,
      suspendedAt: null,
      lockedAt: null,
      legacy: {
        plan: "starter",
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        trialEndsAt: "2026-10-20T00:00:00.000Z",
      },
    });
  });

  it("reports a missing trial end as null", async () => {
    const org = await mapOne(orgRow({ trialEndsAt: null }));
    expect(org.legacy?.trialEndsAt).toBeNull();
  });

  it("maps usage from the grouped counts and defaults to zero", async () => {
    useUsage({ [ORG_A]: 7 }, { [ORG_A]: 2, [ORG_B]: 5 });

    const [a, b, c] = await toInternalOrgs([
      orgRow({ id: ORG_A }),
      orgRow({ id: ORG_B }),
      orgRow({ id: ORG_C }),
    ]);

    expect(a.usage).toEqual({ assets: 7, users: 2 });
    expect(b.usage).toEqual({ assets: 0, users: 5 });
    expect(c.usage).toEqual({ assets: 0, users: 0 });
  });

  it("attaches the billing contact of each organization, or null", async () => {
    const contact = {
      userId: "44444444-4444-4444-8444-444444444444",
      email: "owner@acme.test",
      emailVerified: true,
    };
    mockBillingContacts.mockResolvedValue(new Map([[ORG_A, contact]]));

    const [a, b] = await toInternalOrgs([
      orgRow({ id: ORG_A }),
      orgRow({ id: ORG_B }),
    ]);

    expect(a.billingContact).toEqual(contact);
    expect(b.billingContact).toBeNull();
  });
});

describe("toInternalOrgs: status", () => {
  it("is active without suspension or lock", async () => {
    expect((await mapOne(orgRow())).status).toBe("active");
  });

  it("is read_only inside the 14 day grace period", async () => {
    const suspendedAt = new Date(NOW.getTime() - 3 * DAY_MS);

    const org = await mapOne(orgRow({ suspendedAt }));

    expect(org.status).toBe("read_only");
    expect(org.suspendedAt).toBe(suspendedAt.toISOString());
  });

  it("is locked_out after the grace period", async () => {
    const org = await mapOne(
      orgRow({ suspendedAt: new Date(NOW.getTime() - 20 * DAY_MS) }),
    );
    expect(org.status).toBe("locked_out");
  });

  it("is locked_out with lockedAt, which beats an active organization", async () => {
    const lockedAt = new Date(NOW.getTime() - DAY_MS);

    const org = await mapOne(orgRow({ lockedAt }));

    expect(org.status).toBe("locked_out");
    expect(org.lockedAt).toBe(lockedAt.toISOString());
    expect(org.isActive).toBe(true);
  });

  it("is locked_out for an inactive organization and reports isActive", async () => {
    const org = await mapOne(orgRow({ isActive: false }));
    expect(org.status).toBe("locked_out");
    expect(org.isActive).toBe(false);
  });
});

describe("statusSnapshot", () => {
  it("reports the status with ISO timestamps", () => {
    const suspendedAt = new Date(NOW.getTime() - DAY_MS);
    expect(
      statusSnapshot({ isActive: true, suspendedAt, lockedAt: null }),
    ).toEqual({
      status: "read_only",
      suspendedAt: suspendedAt.toISOString(),
      lockedAt: null,
    });
  });
});

describe("toInternalOrgs: entitlements and overLimit", () => {
  it("reports the stored entitlements", async () => {
    const org = await mapOne(
      orgRow({
        entitlements: {
          features: ["api_keys", "scim"],
          maxAssets: 5,
          maxUsers: null,
        },
      }),
    );
    expect(org.entitlements).toEqual({
      features: ["api_keys", "scim"],
      maxAssets: 5,
      maxUsers: null,
    });
  });

  it("filters unknown features out of the stored value", async () => {
    const org = await mapOne(
      orgRow({
        entitlements: {
          features: ["api_keys", "white_label"],
          maxAssets: null,
          maxUsers: null,
        },
      }),
    );
    expect(org.entitlements?.features).toEqual(["api_keys"]);
  });

  it.each([
    ["SQL NULL", null],
    ["an invalid shape", { plan: "pro" }],
    ["a string", "professional"],
  ])("reports null for %s", async (_name, entitlements) => {
    const org = await mapOne(orgRow({ entitlements: entitlements as never }));
    expect(org.entitlements).toBeNull();
  });

  it("is not over the limit at the limit", async () => {
    useUsage({ [ORG_A]: 100 }, { [ORG_A]: 3 });
    expect((await mapOne(orgRow())).overLimit).toBe(false);
  });

  it("is over the limit above the asset limit", async () => {
    useUsage({ [ORG_A]: 101 }, { [ORG_A]: 0 });
    expect((await mapOne(orgRow())).overLimit).toBe(true);
  });

  it("is over the limit above the user limit", async () => {
    useUsage({ [ORG_A]: 0 }, { [ORG_A]: 4 });
    expect((await mapOne(orgRow())).overLimit).toBe(true);
  });

  it("never applies a null limit", async () => {
    useUsage({ [ORG_A]: 1_000_000 }, { [ORG_A]: 1_000_000 });
    const org = await mapOne(
      orgRow({
        entitlements: { features: [], maxAssets: null, maxUsers: null },
      }),
    );
    expect(org.overLimit).toBe(false);
  });

  it("treats a zero limit as a real limit", async () => {
    useUsage({ [ORG_A]: 1 }, {});
    const org = await mapOne(
      orgRow({
        entitlements: { features: [], maxAssets: 0, maxUsers: null },
      }),
    );
    expect(org.overLimit).toBe(true);
  });

  it("measures an organization without stored entitlements against NEW_ORG_ENTITLEMENTS", async () => {
    const above = (TEST_NEW_ORG_ENTITLEMENTS.maxAssets ?? 0) + 1;
    useUsage({ [ORG_A]: above }, {});

    const org = await mapOne(orgRow({ entitlements: null }));

    expect(org.entitlements).toBeNull();
    expect(org.overLimit).toBe(true);
  });

  it("measures an organization with an invalid stored value against NEW_ORG_ENTITLEMENTS", async () => {
    const above = (TEST_NEW_ORG_ENTITLEMENTS.maxUsers ?? 0) + 1;
    useUsage({}, { [ORG_A]: above });

    const org = await mapOne(orgRow({ entitlements: { broken: true } }));

    expect(org.entitlements).toBeNull();
    expect(org.overLimit).toBe(true);
  });

  it("fails loudly when NEW_ORG_ENTITLEMENTS is missing", async () => {
    vi.stubEnv("NEW_ORG_ENTITLEMENTS", "");
    await expect(mapOne(orgRow({ entitlements: null }))).rejects.toThrow();
  });
});
