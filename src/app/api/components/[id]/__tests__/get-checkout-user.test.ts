import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({ component: { findFirst: vi.fn() } }));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/api-auth", () => ({ requirePermission: vi.fn() }));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-1" } }),
  scopeToOrganization: (where: object, organizationId: string) => ({
    ...where,
    organizationId,
  }),
}));

import { GET } from "../route";

beforeEach(() => {
  vi.clearAllMocks();
  db.component.findFirst.mockResolvedValue({ id: "c-1", checkouts: [] });
});

describe("GET /api/components/[id]", () => {
  it("loads only the name of the person who checked a component out", async () => {
    const res = await GET({} as never, {
      params: Promise.resolve({ id: "c-1" }),
    });

    expect(res.status).toBe(200);
    const { include } = db.component.findFirst.mock.calls[0][0];
    expect(include.checkouts.include.checkedOutByUser).toEqual({
      select: { userid: true, firstname: true, lastname: true },
    });
  });
});
