import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/workflow-engine", () => ({
  newWorkflowRun: vi.fn(() => ({})),
  processWorkflowTrigger: vi.fn(async () => ({ executed: 1, errors: [] })),
}));

import prisma from "@/lib/prisma";
import { newWorkflowRun, processWorkflowTrigger } from "@/lib/workflow-engine";
import { logger } from "@/lib/logger";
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

/** The table: the newest id, then the rows of one asset per statement. */
function waiting(...rows: { id: number; assetId: string }[]) {
  let table = [...rows].sort((a, b) => a.id - b.id);
  mockPrisma.$queryRaw.mockImplementation((async (
    sql: readonly string[],
    ...values: unknown[]
  ) => {
    // The table name is a value of the statement too.
    const last = values.find((value) => typeof value === "number") ?? 0;
    if (sql.join("").includes("max(")) {
      return [{ last: table.at(-1)?.id ?? null }];
    }
    const assetId = table.find((r) => r.id <= last)?.assetId;
    const taken = table.filter((r) => r.assetId === assetId);
    table = table.filter((r) => r.assetId !== assetId);
    return taken.reverse();
  }) as never);
  return { add: (row: (typeof rows)[number]) => table.push(row) };
}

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
    waiting(change(1, "s1", "s2"));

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
    waiting(change(2, null, "s2"), change(1, "s1", null));

    await dispatchAssetEvents();

    expect(process_).toHaveBeenCalledTimes(1);
    expect(process_.mock.calls[0][1]).toMatchObject({
      oldStatus: "Active",
      newStatus: "Retired",
    });
  });

  it("does nothing when the status ends where it started", async () => {
    waiting(change(1, "s1", "s2"), change(2, "s2", "s1"));

    await dispatchAssetEvents();

    expect(process_).not.toHaveBeenCalled();
  });

  it("takes the next asset only after the one before is processed", async () => {
    waiting(change(1, "s1", "s2"), {
      ...change(2, "s1", "s2"),
      assetId: "asset-2",
    });
    mockPrisma.asset.findMany.mockImplementation((async () => [
      { assetid: "asset-1", assetname: "Laptop", assettag: "T1" },
      { assetid: "asset-2", assetname: "Screen", assettag: "T2" },
    ]) as never);
    const takenAtRun: number[] = [];
    process_.mockImplementation(async () => {
      takenAtRun.push(mockPrisma.$queryRaw.mock.calls.length);
      return { executed: 1, errors: [] };
    });

    await dispatchAssetEvents();

    // One statement for the newest id, then one per asset.
    expect(takenAtRun).toEqual([2, 3]);
    expect(process_.mock.calls[1][3]).toBe(process_.mock.calls[0][3]);
  });

  it("goes on with the other assets when one fails", async () => {
    waiting(change(1, "s1", "s2"), {
      ...change(2, "s1", "s2"),
      assetId: "asset-2",
    });
    mockPrisma.asset.findMany.mockImplementation((async () => [
      { assetid: "asset-1", assetname: "Laptop", assettag: "T1" },
      { assetid: "asset-2", assetname: "Screen", assettag: "T2" },
    ]) as never);
    process_.mockRejectedValueOnce(new Error("boom"));

    const results = await dispatchAssetEvents();

    expect(results).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("runs one at a time, so the changes of a request share one rule run", async () => {
    waiting(change(1, "s1", "s2"), {
      ...change(2, "s1", "s2"),
      assetId: "asset-2",
    });
    mockPrisma.asset.findMany.mockImplementation((async () => [
      { assetid: "asset-1", assetname: "Laptop", assettag: "T1" },
      { assetid: "asset-2", assetname: "Screen", assettag: "T2" },
    ]) as never);

    await Promise.all([dispatchAssetEvents(), dispatchAssetEvents()]);

    expect(process_).toHaveBeenCalledTimes(2);
    expect(newWorkflowRun).toHaveBeenCalledTimes(1);
  });

  it("leaves rows written while it runs to the next run", async () => {
    const table = waiting(change(1, "s1", "s2"));
    let written = 1;
    process_.mockImplementation(async () => {
      written += 1;
      table.add(change(written, "s1", "s2"));
      return { executed: 1, errors: [] };
    });

    await dispatchAssetEvents();

    expect(process_).toHaveBeenCalledTimes(1);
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
