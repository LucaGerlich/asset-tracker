import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

/** Licence and consumable updates record old and new values, for undo. */

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
}));
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
}));

import { PUT as putLicence } from "@/app/api/licence/route";
import { PUT as putConsumable } from "@/app/api/consumable/route";
import prisma from "@/lib/prisma";
import { createAuditLogWithDiff } from "@/lib/audit-log";

const db = vi.mocked(prisma, true);
const ID = "11111111-1111-4111-8111-111111111111";

const licence = {
  licenceid: ID,
  notes: "old",
  seatCount: 2,
  licenceduserid: null,
  licencekey: "sealed-1",
  licencekeyHash: "hash-1",
  organizationId: "org-uuid-001",
};

const recorded = () => vi.mocked(createAuditLogWithDiff).mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  db.$queryRaw.mockResolvedValue([{}]);
  db.licence.findFirst.mockResolvedValue(licence as never);
});

describe("PUT /api/licence", () => {
  it("records old and new values, and a key only when it is a new one", async () => {
    db.licence.update.mockResolvedValue({
      ...licence,
      notes: "new",
      // Sealed again, so the stored text differs for the same key.
      licencekey: "sealed-2",
    } as never);

    const res = await putLicence(
      createMockRequest("/api/licence", {
        method: "PUT",
        body: { licenceid: ID, notes: "new" },
      }),
    );

    expect(res.status).toBe(200);
    const { before, after } = recorded();
    expect(before.notes).toBe("old");
    expect(after.notes).toBe("new");
    expect(after.licencekey).toBe(before.licencekey);
    expect(after).not.toHaveProperty("licencekeyHash");
  });
});

describe("PUT /api/consumable", () => {
  it("records old and new values", async () => {
    db.consumable.findFirst.mockResolvedValue({
      consumableid: ID,
      consumablename: "Toner",
    } as never);
    db.consumable.update.mockResolvedValue({
      consumableid: ID,
      consumablename: "Toner black",
    } as never);

    await putConsumable(
      createMockRequest("/api/consumable", {
        method: "PUT",
        body: { consumableid: ID, consumablename: "Toner black" },
      }),
    );

    expect(recorded().before.consumablename).toBe("Toner");
    expect(recorded().after.consumablename).toBe("Toner black");
  });
});
