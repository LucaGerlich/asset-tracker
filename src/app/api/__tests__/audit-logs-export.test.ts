import { describe, it, expect, vi, beforeEach } from "vitest";
import ExcelJS from "exceljs";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");

import { GET } from "@/app/api/admin/audit-logs/export/route";
import { requirePermission } from "@/lib/api-auth";
import { ForbiddenError } from "@/lib/errors";
import { auditScope } from "@/lib/audit-scope";
import { parseCsv } from "@/lib/csv";
import prisma from "@/lib/prisma";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

const mockPrisma = vi.mocked(prisma, true);

const entry = (details: string) => ({
  createdAt: new Date("2026-03-04T10:20:30.000Z"),
  user: { firstname: "Ada", lastname: 'O"Neil' },
  action: "UPDATE",
  entity: "asset",
  entityId: "a-1",
  ipAddress: "203.0.113.7",
  userAgent: "=cmd",
  details,
});

const get = (query = "") =>
  GET(createMockRequest(`/api/admin/audit-logs/export${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.audit_logs.count.mockResolvedValue(2 as never);
  mockPrisma.audit_logs.findMany.mockResolvedValue([
    entry('{"a":1}'),
    entry(""),
  ] as never);
});

describe("GET /api/admin/audit-logs/export", () => {
  it.each(["audit:view", "report:export"])(
    "refuses a caller without %s",
    async (missing) => {
      // Like the real one, several arguments mean any one of them is enough.
      const allow = vi.mocked(requirePermission).getMockImplementation();
      vi.mocked(requirePermission).mockImplementation(async (...asked) => {
        if (asked.every((permission) => permission === missing)) {
          throw new ForbiddenError("insufficient_permission", "Insufficient");
        }
        return allow!(...asked);
      });

      const res = await get();
      vi.mocked(requirePermission).mockImplementation(allow!);

      expect(res.status).toBe(403);
      expect(mockPrisma.audit_logs.findMany).not.toHaveBeenCalled();
    },
  );

  it("exports every matching entry of the organization, not one page", async () => {
    const res = await get("?action=UPDATE&entity=asset&page=3&pageSize=10");

    const args = mockPrisma.audit_logs.findMany.mock.calls[0][0]!;
    expect(args.where).toEqual({
      AND: [auditScope("org-uuid-001")],
      action: "UPDATE",
      entity: "asset",
    });
    expect(args.skip).toBeUndefined();
    expect(args.take).toBe(10_000);
    expect(res.headers.get("x-export-truncated")).toBeNull();
    expect(res.headers.get("content-disposition")).toMatch(
      /audit-logs-.*\.csv/,
    );
    const { headers, rows } = parseCsv(await res.text());
    expect(headers[0]).toBe("Date (UTC)");
    expect(rows[0].cells).toEqual([
      "2026-03-04 10:20:30",
      'Ada O"Neil',
      "UPDATE",
      "asset",
      "a-1",
      "203.0.113.7",
      "=cmd",
      '{"a":1}',
    ]);
    expect(rows).toHaveLength(2);
  });

  it("says when there are more entries than one export holds", async () => {
    mockPrisma.audit_logs.count.mockResolvedValue(25_000 as never);

    const res = await get();

    expect(res.headers.get("x-export-truncated")).toBe("true");
    expect(res.headers.get("x-export-total")).toBe("25000");
    expect(res.headers.get("x-export-limit")).toBe("10000");
  });

  it("writes a spreadsheet on request", async () => {
    const res = await get("?format=xlsx");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await res.arrayBuffer());
    expect(workbook.worksheets[0].rowCount).toBe(3);
  });

  it.each(["?format=pdf", "?dateFrom=nope", "?userId=nope"])(
    "refuses %s",
    async (query) => {
      const res = await get(query);

      expect(res.status).toBe(400);
      expect(mockPrisma.audit_logs.findMany).not.toHaveBeenCalled();
    },
  );
});
