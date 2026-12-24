import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseResponse } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "CREATE", UPDATE: "UPDATE", DELETE: "DELETE" },
  AUDIT_ENTITIES: { USER: "user" },
}));
vi.mock("@/lib/scim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scim")>()),
  authenticateScim: vi.fn().mockResolvedValue({ organizationId: "org-1" }),
}));

import { GET as listUsers } from "@/app/api/scim/v2/Users/route";
import { PUT, PATCH, DELETE } from "@/app/api/scim/v2/Users/[id]/route";
import { createAuditLog } from "@/lib/audit-log";
import { LAST_ADMIN_MESSAGE } from "@/lib/admin-demotion";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const ctx = { params: Promise.resolve({ id: "user-1" }) };
const url = "http://localhost/api/scim/v2/Users/user-1";
const send = (method: string, body?: unknown) =>
  new Request(url, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const deactivate = {
  PUT: () => PUT(send("PUT", { active: "False" }), ctx),
  PATCH: () =>
    PATCH(
      send("PATCH", {
        Operations: [{ op: "Replace", path: "active", value: "False" }],
      }),
      ctx,
    ),
  DELETE: () => DELETE(send("DELETE"), ctx),
};
const user = {
  userid: "user-1",
  firstname: "A",
  lastname: "B",
  username: "ab",
  email: null,
  isActive: true,
  externalId: null,
  accessExpiresAt: null,
  creation_date: new Date(),
  change_date: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findFirst.mockResolvedValue(user as never);
  mockPrisma.user.update.mockResolvedValue(user as never);
  mockPrisma.user.count.mockResolvedValue(0);
});

describe.each(Object.entries(deactivate))("SCIM %s", (_method, run) => {
  it("keeps the last active administrator", async () => {
    const { status, body } = await parseResponse<{ detail: string }>(
      await run(),
    );
    expect(status).toBe(400);
    expect(body.detail).toBe(LAST_ADMIN_MESSAGE);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("deactivates, ends the sessions and records SCIM as the actor", async () => {
    mockPrisma.user.count.mockResolvedValue(1);
    expect((await run()).status).toBeLessThan(300);
    expect(mockPrisma.user.update.mock.calls[0][0].data.isActive).toBe(false);
    expect(mockPrisma.sessions.deleteMany).toHaveBeenCalled();
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: null,
        entityId: "user-1",
        details: expect.objectContaining({ actor: "SCIM" }),
      }),
    );
  });
});

describe("SCIM list filters", () => {
  const list = (filter: string) =>
    listUsers(
      new Request(
        `http://localhost/api/scim/v2/Users?filter=${encodeURIComponent(filter)}`,
      ),
    );

  it.each([
    ['userName eq "ab"', { username: "ab" }],
    ['externalId eq "x-1"', { externalId: "x-1" }],
    ['emails.value eq "a@b.de"', { email: "a@b.de" }],
    ['emails[type eq "work"].value eq "a@b.de"', { email: "a@b.de" }],
  ])("applies %s", async (filter, where) => {
    expect((await list(filter)).status).toBe(200);
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: "org-1", ...where },
      }),
    );
  });

  it.each([
    'displayName co "a"',
    'userName sw "a"',
    'userName eq "a" or userName eq "b"',
  ])("refuses %s", async (filter) => {
    const { status, body } = await parseResponse<Record<string, unknown>>(
      await list(filter),
    );
    expect(status).toBe(400);
    expect(body.scimType).toBe("invalidFilter");
    expect(body.schemas).toEqual([
      "urn:ietf:params:scim:api:messages:2.0:Error",
    ]);
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });
});
