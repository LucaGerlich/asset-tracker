import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

/**
 * Reading record data needs the view right of the page that shows it. The
 * rights are resolved by the real rules; only the session is stubbed.
 */

const session = vi.hoisted(() => ({
  user: {
    id: "member-1",
    isAdmin: false,
    organizationId: "org-1",
    orgStatus: "active" as const,
  },
}));

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/api-auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-auth")>();
  const { ForbiddenError } = await import("@/lib/errors");
  return {
    ...actual,
    requireApiAuth: vi.fn(async () => session.user),
    requireApiAdmin: vi.fn(async () => {
      if (!session.user.isAdmin) {
        throw new ForbiddenError("not_admin", "Admin access required");
      }
      return session.user;
    }),
  };
});
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(async () => ({
    organization: { id: "org-1" },
    userId: "member-1",
  })),
  scopeToOrganization: (where: object, organizationId?: string) => ({
    ...where,
    organizationId,
  }),
  verifyEntityOrgOwnership: vi.fn(async () => true),
}));

import prisma from "@/lib/prisma";
import { GET as maintenanceList } from "@/app/api/maintenance/route";
import { GET as maintenanceOne } from "@/app/api/maintenance/[id]/route";
import { GET as tco } from "@/app/api/dashboard/tco/route";
import { GET as fleetValue } from "@/app/api/dashboard/fleet-value/route";
import { GET as advancedReport } from "@/app/api/reports/advanced/route";
import { GET as fleetHealth } from "@/app/api/dashboard/health-score/route";
import { GET as duplicates } from "@/app/api/dashboard/duplicates/route";
import { GET as assetHealth } from "@/app/api/assets/[id]/health-score/route";
import { GET as assetFiles } from "@/app/api/asset/attachments/route";
import { GET as assetFile } from "@/app/api/asset/attachments/file/[filename]/route";
import { GET as itemFiles } from "@/app/api/attachments/route";
import { GET as itemFile } from "@/app/api/attachments/file/[filename]/route";
import { GET as customValues } from "@/app/api/custom-fields/values/route";
import { GET as checkouts } from "@/app/api/asset/checkout/route";
import { GET as assetExists } from "@/app/api/asset/validate/route";
import { GET as nextTag } from "@/app/api/asset/nextTag/route";
import { GET as stockAlerts } from "@/app/api/stock-alerts/route";
import { GET as stockAlert } from "@/app/api/stock-alerts/[id]/route";
import { GET as search } from "@/app/api/search/route";
import { GET as advancedSearch } from "@/app/api/search/advanced/route";

const mockPrisma = vi.mocked(prisma, true);
const ID = "11111111-1111-4111-8111-111111111111";
const request = (path: string) => createMockRequest(path);
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

/** The roles of the caller; none means the default rights. */
function roles(...permissions: string[]) {
  mockPrisma.user.findUnique.mockResolvedValue({
    userid: "member-1",
    isadmin: false,
    roles: permissions.length ? [{ role: { permissions } }] : [],
  } as never);
}

const reads: [string, string, () => Promise<Response>][] = [
  ["maintenance list", "asset:edit", () => maintenanceList(request("/a"))],
  [
    "maintenance schedule",
    "asset:edit",
    () => maintenanceOne(request("/a"), params({ id: ID })),
  ],
  ["cost of ownership", "report:view", () => tco()],
  ["fleet value", "report:view", () => fleetValue()],
  ["advanced report", "report:view", () => advancedReport()],
  ["fleet health", "asset:view", () => fleetHealth()],
  [
    "asset health",
    "asset:view",
    () => assetHealth(request("/a"), params({ id: ID })),
  ],
  ["asset files", "asset:view", () => assetFiles(request(`/a?assetId=${ID}`))],
  [
    "asset file",
    "asset:view",
    () => assetFile(request("/a"), params({ filename: "a.png" })),
  ],
  [
    "component files",
    "component:view",
    () => itemFiles(request(`/a?entityType=component&entityId=${ID}`)),
  ],
  [
    "licence custom fields",
    "license:view",
    () => customValues(request(`/a?entityType=licence&entityId=${ID}`)),
  ],
  [
    "checkout history",
    "asset:assign",
    () => checkouts(request("/a?assetId=1")),
  ],
  ["tag check", "asset:view", () => assetExists(request("/a?assettag=T"))],
  ["next tag", "asset:view", () => nextTag(request("/a"))],
  ["stock alerts", "consumable:view", () => stockAlerts(request("/a"))],
  [
    "stock alert",
    "consumable:view",
    () => stockAlert(request("/a"), params({ id: ID })),
  ],
];

beforeEach(() => {
  vi.clearAllMocks();
  session.user.isAdmin = false;
});

describe.each(reads)("GET %s", (_name, right, read) => {
  it(`is refused without ${right}`, async () => {
    roles("user:create");

    expect((await read()).status).toBe(403);
  });

  it(`is answered with ${right}`, async () => {
    roles(right);

    expect((await read()).status).not.toBe(403);
  });
});

describe("GET an item file", () => {
  it("needs the view right of the record the file belongs to", async () => {
    mockPrisma.component_attachments.findFirst.mockResolvedValue({
      filename: "a.png",
    } as never);
    const read = () => itemFile(request("/a"), params({ filename: "a.png" }));

    roles("accessory:view");
    expect((await read()).status).toBe(403);
  });
});

describe("GET duplicates", () => {
  it("is for administrators, like the Duplicates page", async () => {
    roles("asset:view");
    expect((await duplicates(request("/a"))).status).toBe(403);

    session.user.isAdmin = true;
    expect((await duplicates(request("/a"))).status).not.toBe(403);
  });
});

describe("global search", () => {
  const types = async () => {
    const res = await search(request("/api/search?q=ab"));
    const body = (await res.json()) as { results: { type: string }[] };
    return body.results.map((r) => r.type).sort();
  };

  beforeEach(() => {
    mockPrisma.asset.findMany.mockResolvedValue([{ assetid: "a" }] as never);
    mockPrisma.user.findMany.mockResolvedValue([{ userid: "u" }] as never);
    mockPrisma.consumable.findMany.mockResolvedValue([
      { consumableid: "c" },
    ] as never);
  });

  it("leaves people out without user:view", async () => {
    roles();

    expect(await types()).toEqual(["asset", "consumable"]);
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("lists exactly the types the caller may view", async () => {
    roles("user:view");

    expect(await types()).toEqual(["user"]);
  });
});

describe("advanced search", () => {
  const licences = () =>
    advancedSearch(request("/api/search/advanced?entity=licence") as never);

  it("is refused for a type the caller may not view", async () => {
    roles("asset:view");

    expect((await licences()).status).toBe(403);
    expect(mockPrisma.licence.findMany).not.toHaveBeenCalled();
  });

  it("answers a type the caller may view", async () => {
    roles("license:view");
    mockPrisma.licence.findMany.mockResolvedValue([]);
    mockPrisma.licence.count.mockResolvedValue(0);

    expect((await licences()).status).toBe(200);
  });
});
