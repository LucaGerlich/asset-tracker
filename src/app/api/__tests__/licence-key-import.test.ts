import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "create" },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/tenant-limits", () => ({
  checkUserLimit: vi.fn().mockResolvedValue({ allowed: true, max: -1 }),
  checkAssetLimit: vi.fn().mockResolvedValue({ allowed: true, max: -1 }),
}));
vi.mock("@/lib/org-references", () => ({
  findForeignReference: vi.fn().mockResolvedValue(null),
  foreignReferenceError: vi.fn(),
}));
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn().mockResolvedValue("hashed-password") },
}));

import { POST as importCsv } from "@/app/api/import/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function importLicences(rows: string[]) {
  const form = new FormData();
  form.set(
    "file",
    new File(
      [
        "licencekey,licencecategorytypeid,manufacturerid,supplierid\n" +
          rows.join("\n"),
      ],
      "licences.csv",
      { type: "text/csv" },
    ),
  );
  form.set("entityType", "licence");
  return importCsv(
    new NextRequest("http://localhost:3000/api/import", {
      method: "POST",
      body: form,
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  mockPrisma.user.findUnique.mockResolvedValue({
    organizationId: "org-uuid-001",
  } as never);
  mockPrisma.importJob.create.mockResolvedValue({ id: "job-1" } as never);
  mockPrisma.importJob.update.mockImplementation((async (args: {
    data: Record<string, unknown>;
  }) => ({ id: "job-1", ...args.data })) as never);
  mockPrisma.licence.findFirst.mockResolvedValue(null as never);
  mockPrisma.licence.create.mockResolvedValue({} as never);
});

describe("POST /api/import licence keys", () => {
  it("refuses a masked key and writes nothing for that row", async () => {
    const ids = `${uuid(1)},${uuid(2)},${uuid(3)}`;
    const res = await importLicences([
      `••••1234,${ids}`,
      `REAL-KEY-0001-X,${ids}`,
    ]);
    const job = (await res.json()) as {
      errors: { row: number; error: string }[];
      successCount: number;
    };

    expect(job.errors).toEqual([
      {
        row: 2,
        error: "This looks like a masked licence key. Enter the full key.",
      },
    ]);
    expect(job.successCount).toBe(1);
    expect(mockPrisma.licence.create).toHaveBeenCalledTimes(1);
    const data = mockPrisma.licence.create.mock.calls[0][0].data;
    expect(data.licencekey).not.toContain("REAL-KEY");
  });
});
