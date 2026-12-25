/**
 * What happened to assets, processed after the change is committed. Database
 * triggers write asset_events inside the changing transaction, whatever path
 * the change takes; a rolled-back change leaves no row. Each row is taken by
 * exactly one run.
 */

import { Prisma, type AssetEvent } from "@prisma/client";
import { qualifiedTable } from "@/lib/db-schema";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { triggerWebhook } from "@/lib/webhooks";
import { newWorkflowRun, processWorkflowTrigger } from "@/lib/workflow-engine";

const EVENTS_TABLE = Prisma.raw(qualifiedTable("asset_events"));

type Results = { trigger: string; executed: number; errors: string[] }[];

/** One change per asset: from before the first to after the last. */
function netStatusChanges(events: AssetEvent[]): AssetEvent[] {
  const changes = new Map<string, AssetEvent>();
  for (const event of events) {
    if (event.kind !== "status") continue;
    const first = changes.get(event.assetId);
    changes.set(
      event.assetId,
      first ? { ...first, toStatusId: event.toStatusId } : event,
    );
  }
  return [...changes.values()].filter((c) => c.fromStatusId !== c.toStatusId);
}

async function runStatusRules(
  events: AssetEvent[],
  run: ReturnType<typeof newWorkflowRun>,
): Promise<Results> {
  const changes = netStatusChanges(events);
  if (changes.length === 0) return [];

  const [assets, statuses] = await Promise.all([
    prisma.asset.findMany({
      where: { assetid: { in: changes.map((c) => c.assetId) } },
      select: { assetid: true, assetname: true, assettag: true },
    }),
    prisma.statusType.findMany({
      where: {
        statustypeid: {
          in: changes
            .flatMap((c) => [c.fromStatusId, c.toStatusId])
            .filter((id) => id !== null),
        },
      },
      select: { statustypeid: true, statustypename: true },
    }),
  ]);
  const statusName = (id: string | null) =>
    statuses.find((s) => s.statustypeid === id)?.statustypename ?? "";

  const results: Results = [];
  for (const change of changes) {
    const asset = assets.find((a) => a.assetid === change.assetId);
    if (!asset || !change.organizationId) continue;
    const result = await processWorkflowTrigger(
      "asset_status_change",
      {
        assetId: asset.assetid,
        assetName: asset.assetname,
        assetTag: asset.assettag,
        oldStatus: statusName(change.fromStatusId),
        newStatus: statusName(change.toStatusId),
      },
      change.organizationId,
      run,
    );
    results.push({ trigger: "asset_status_change", ...result });
  }
  return results;
}

async function sendAssignmentEvents(events: AssetEvent[]): Promise<void> {
  const changes = events.filter((e) => e.kind !== "status");
  for (const change of changes) {
    // Name and tag come with the event: the asset may have been deleted.
    await triggerWebhook(
      change.kind === "assigned" ? "asset.assigned" : "asset.unassigned",
      {
        assetId: change.assetId,
        assetName: change.assetName,
        assetTag: change.assetTag,
        userId: change.userId,
      },
      change.organizationId,
    );
  }
}

/**
 * Takes the waiting rows of one asset, the one with the oldest row. Another run
 * skips that asset instead of waiting: only the oldest row of an asset can be
 * chosen, and it stays locked until all of them are gone.
 */
async function takeNextAsset(last: number): Promise<AssetEvent[]> {
  const events = await prisma.$queryRaw<AssetEvent[]>`
    DELETE FROM ${EVENTS_TABLE}
    WHERE "assetId" = (
      SELECT e."assetId" FROM ${EVENTS_TABLE} e
      WHERE e."id" <= ${last}
        AND NOT EXISTS (
          SELECT 1 FROM ${EVENTS_TABLE} older
          WHERE older."assetId" = e."assetId" AND older."id" < e."id"
        )
      ORDER BY e."id"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *`;
  return events.sort((a, b) => a.id - b.id);
}

function logFailure(error: unknown, assetId?: string): void {
  logger.error("Processing asset events failed", {
    assetId,
    error: error instanceof Error ? error.message : String(error),
  });
}

/**
 * One asset at a time, so that a process that ends in between leaves the rest
 * for the next run.
 */
async function processWaitingAssets(): Promise<Results> {
  const results: Results = [];
  try {
    // Rows written from here on have a run of their own, so this one ends.
    const [{ last }] = await prisma.$queryRaw<[{ last: number | null }]>`
      SELECT max("id") AS last FROM ${EVENTS_TABLE}`;
    if (last === null) return results;

    const run = newWorkflowRun();
    for (
      let events = await takeNextAsset(last);
      events.length > 0;
      events = await takeNextAsset(last)
    ) {
      try {
        await sendAssignmentEvents(events);
        results.push(...(await runStatusRules(events, run)));
      } catch (error) {
        logFailure(error, events[0].assetId);
      }
    }
  } catch (error) {
    logFailure(error);
  }
  return results;
}

let previous: Promise<unknown> = Promise.resolve();

/**
 * Every write of a request asks for a run of its own. They take turns, so that
 * the first handles everything with one rule run and the others find nothing.
 */
export function dispatchAssetEvents(): Promise<Results> {
  const next = previous.then(processWaitingAssets);
  previous = next;
  return next;
}
