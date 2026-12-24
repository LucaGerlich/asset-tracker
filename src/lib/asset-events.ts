/**
 * What happened to assets, processed after the change is committed. Database
 * triggers write asset_events inside the changing transaction, whatever path
 * the change takes; a rolled-back change leaves no row. Each row is taken by
 * exactly one run.
 */

import type { AssetEvent } from "@prisma/client";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { triggerWebhook } from "@/lib/webhooks";
import { newWorkflowRun, processWorkflowTrigger } from "@/lib/workflow-engine";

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

async function runStatusRules(events: AssetEvent[]): Promise<Results> {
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

  const run = newWorkflowRun();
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
  if (changes.length === 0) return;
  const assets = await prisma.asset.findMany({
    where: { assetid: { in: changes.map((c) => c.assetId) } },
    select: { assetid: true, assetname: true, assettag: true },
  });
  for (const change of changes) {
    const asset = assets.find((a) => a.assetid === change.assetId);
    await triggerWebhook(
      change.kind === "assigned" ? "asset.assigned" : "asset.unassigned",
      {
        assetId: change.assetId,
        assetName: asset?.assetname,
        assetTag: asset?.assettag,
        userId: change.userId,
      },
      change.organizationId,
    );
  }
}

export async function dispatchAssetEvents(): Promise<Results> {
  try {
    const events = await prisma.$queryRaw<AssetEvent[]>`
      DELETE FROM "public"."asset_events" RETURNING *`;
    events.sort((a, b) => a.id - b.id);
    await sendAssignmentEvents(events);
    return await runStatusRules(events);
  } catch (error) {
    logger.error("Processing asset events failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}
