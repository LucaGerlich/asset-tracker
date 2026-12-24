import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/workflow-engine", () => ({
  newWorkflowRun: vi.fn(() => ({})),
  processWorkflowTrigger: vi.fn(async () => ({ executed: 1, errors: [] })),
}));

import prisma from "@/lib/prisma";
import { processWorkflowTrigger } from "@/lib/workflow-engine";
import { dispatchAssetEvents } from "@/lib/asset-events";
import { writesAssetEvents } from "@/lib/asset-event-writes";
import { PLACEHOLDERS } from "@/lib/automation-actions";

const mockPrisma = vi.mocked(prisma, true);
const process_ = vi.mocked(processWorkflowTrigger);

const ORG = "org-a";
const change = (seq: number, from: string | null, to: string | null) => ({
  id: seq,
  assetId: "asset-1",
  organizationId: ORG,
  kind: "status",
  fromStatusId: from,
  toStatusId: to,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.asset.findMany.mockResolvedValue([
    { assetid: "asset-1", assetname: "Laptop", assettag: "T1" },
  ] as never);
  mockPrisma.statusType.findMany.mockResolvedValue([
    { statustypeid: "s1", statustypename: "Active" },
    { statustypeid: "s2", statustypename: "Retired" },
  ] as never);
});

describe("dispatchAssetEvents", () => {
  it("starts the status change rules with the old and new status", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([change(1, "s1", "s2")]);

    const results = await dispatchAssetEvents();

    expect(process_).toHaveBeenCalledWith(
      "asset_status_change",
      {
        assetId: "asset-1",
        assetName: "Laptop",
        assetTag: "T1",
        oldStatus: "Active",
        newStatus: "Retired",
      },
      ORG,
      expect.anything(),
    );
    expect(Object.keys(process_.mock.calls[0][1]).sort()).toEqual(
      [...PLACEHOLDERS.asset_status_change].sort(),
    );
    expect(results).toHaveLength(1);
  });

  it("takes several changes of one asset as one, in their order", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      change(2, null, "s2"),
      change(1, "s1", null),
    ]);

    await dispatchAssetEvents();

    expect(process_).toHaveBeenCalledTimes(1);
    expect(process_.mock.calls[0][1]).toMatchObject({
      oldStatus: "Active",
      newStatus: "Retired",
    });
  });

  it("does nothing when the status ends where it started", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      change(1, "s1", "s2"),
      change(2, "s2", "s1"),
    ]);

    await dispatchAssetEvents();

    expect(process_).not.toHaveBeenCalled();
  });
});

describe("writesAssetEvents", () => {
  it.each([
    ["asset", "update", { data: { statustypeid: "s" } }, true],
    ["asset", "updateMany", { data: { statustypeid: null } }, true],
    ["asset", "upsert", { update: { statusType: {} } }, true],
    ["asset", "update", { data: { assetname: "x" } }, false],
    ["asset", "create", { data: { statustypeid: "s" } }, false],
    ["asset", "findMany", {}, false],
  ])("%s.%s -> %j", (model, operation, args, expected) => {
    expect(writesAssetEvents(model, operation, args)).toBe(expected);
  });
});
