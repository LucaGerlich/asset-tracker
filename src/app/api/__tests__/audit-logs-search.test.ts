import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");

import { GET } from "@/app/api/admin/audit-logs/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const UUID = "550e8400-e29b-41d4-a716-446655440000";

type WhereArg = { where: Record<string, unknown> };

function lastWhere(): Record<string, unknown> {
  const call = mockPrisma.audit_logs.findMany.mock.calls.at(-1);
  return (call?.[0] as unknown as WhereArg).where;
}

function orClauses(): Record<string, unknown>[] {
  return (lastWhere().OR ?? []) as Record<string, unknown>[];
}

function get(query: string) {
  return GET(createMockRequest(`/api/admin/audit-logs?${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.audit_logs.findMany.mockResolvedValue([] as never);
  mockPrisma.audit_logs.count.mockResolvedValue(0 as never);
});

describe("GET /api/admin/audit-logs search", () => {
  it("does not run a contains match against the uuid entityId column", async () => {
    const res = await get("search=laptop");

    expect(res.status).toBe(200);
    const clauses = orClauses();
    expect(clauses.length).toBeGreaterThan(0);
    expect(clauses.some((clause) => "entityId" in clause)).toBe(false);
  });

  it("matches entityId exactly when the term is a uuid", async () => {
    const res = await get(`search=${UUID.toUpperCase()}`);

    expect(res.status).toBe(200);
    expect(orClauses()).toContainEqual({ entityId: UUID });
    expect(JSON.stringify(orClauses())).not.toContain('"entityId":{');
  });

  it("answers a malformed userId with 400", async () => {
    const res = await get("userId=not-a-uuid");

    expect(res.status).toBe(400);
    expect(mockPrisma.audit_logs.findMany).not.toHaveBeenCalled();
  });

  it("filters by a valid userId", async () => {
    await get(`userId=${UUID}`);

    expect(lastWhere().userId).toBe(UUID);
  });

  it.each(["dateFrom", "dateTo"])(
    "answers an invalid %s with 400",
    async (key) => {
      const res = await get(`${key}=yesterday-ish`);

      expect(res.status).toBe(400);
      expect(mockPrisma.audit_logs.findMany).not.toHaveBeenCalled();
    },
  );

  it("accepts valid dates", async () => {
    const res = await get("dateFrom=2026-01-01&dateTo=2026-01-31");

    expect(res.status).toBe(200);
    expect(lastWhere().createdAt).toBeDefined();
  });
});
