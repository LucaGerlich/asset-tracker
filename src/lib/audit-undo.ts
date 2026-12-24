/** Undoes one recorded update of an item, under the same rules as an edit. */
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "@/lib/prisma";
import type { RecordedChange, UndoEntity } from "@/lib/audit-change";
import { computeDiff, createAuditLog, toRecord } from "@/lib/audit-log";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { componentStock } from "@/lib/component-stock";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { lockItem } from "@/lib/item-lock";
import { checkHolderAndSeats } from "@/lib/licence-edit";
import { logCatchError } from "@/lib/logger";
import {
  assetReferences,
  findForeignReference,
  foreignReferenceError,
  type ReferenceKind,
} from "@/lib/org-references";
import { closeLostRequests, refuse } from "@/lib/request-items";
import {
  isStatusChangeAllowed,
  TRANSITION_NOT_ALLOWED_MESSAGE,
} from "@/lib/status-transitions";
import {
  updateAccessorySchema,
  updateAssetSchema,
  updateComponentSchema,
  updateConsumableSchema,
  updateLicenseSchema,
} from "@/lib/validation";
import { triggerWebhook } from "@/lib/webhooks";

type Tx = Prisma.TransactionClient;
type Values = Record<string, unknown>;
type Row = Record<string, unknown> & { organizationId?: string | null };

interface UndoTarget {
  /** The values an edit accepts; anything else is never written back. */
  schema: z.ZodObject;
  references: (values: Values) => Partial<Record<ReferenceKind, unknown>>;
  find: (tx: Tx, id: string, organizationId: string) => Promise<Row | null>;
  write: (
    tx: Tx,
    id: string,
    organizationId: string,
    data: Values,
  ) => Promise<Row>;
  caches: string[];
}

const TARGETS: Record<UndoEntity, UndoTarget> = {
  asset: {
    schema: updateAssetSchema.omit({ assetid: true, _expectedVersion: true }),
    references: assetReferences,
    find: (tx, assetid, organizationId) =>
      tx.asset.findFirst({ where: { assetid, organizationId } }),
    write: (tx, assetid, organizationId, data) =>
      tx.asset.update({
        where: { assetid, organizationId },
        data: { ...data, change_date: new Date() },
      }),
    caches: ["assets_all", "asset_status_distribution"],
  },
  accessory: {
    schema: updateAccessorySchema,
    references: (v) => ({
      manufacturer: v.manufacturerid,
      statusType: v.statustypeid,
      accessoryCategory: v.accessoriecategorytypeid,
      location: v.locationid,
      supplier: v.supplierid,
      model: v.modelid,
    }),
    find: (tx, accessorieid, organizationId) =>
      tx.accessories.findFirst({ where: { accessorieid, organizationId } }),
    write: (tx, accessorieid, organizationId, data) =>
      tx.accessories.update({
        where: { accessorieid, organizationId },
        data: { ...data, change_date: new Date() },
      }),
    caches: ["accessories_all"],
  },
  license: {
    schema: updateLicenseSchema.omit({ licencekey: true }),
    references: (v) => ({
      licenceCategory: v.licencecategorytypeid,
      manufacturer: v.manufacturerid,
      supplier: v.supplierid,
      user: v.licenceduserid,
    }),
    find: (tx, licenceid, organizationId) =>
      tx.licence.findFirst({ where: { licenceid, organizationId } }),
    write: (tx, licenceid, organizationId, data) =>
      tx.licence.update({
        where: { licenceid, organizationId },
        data: { ...data, change_date: new Date() },
      }),
    caches: ["licences_all"],
  },
  consumable: {
    schema: updateConsumableSchema,
    references: (v) => ({
      consumableCategory: v.consumablecategorytypeid,
      manufacturer: v.manufacturerid,
      supplier: v.supplierid,
    }),
    find: (tx, consumableid, organizationId) =>
      tx.consumable.findFirst({ where: { consumableid, organizationId } }),
    write: (tx, consumableid, organizationId, data) =>
      tx.consumable.update({
        where: { consumableid, organizationId },
        data: { ...data, change_date: new Date() },
      }),
    caches: ["consumables_all"],
  },
  component: {
    schema: updateComponentSchema.omit({ _expectedVersion: true }),
    references: (v) => ({
      componentCategory: v.categoryId,
      manufacturer: v.manufacturerId,
      supplier: v.supplierId,
      location: v.locationId,
    }),
    find: (tx, id, organizationId) =>
      tx.component.findFirst({ where: { id, organizationId } }),
    write: (tx, id, organizationId, data) =>
      tx.component.update({ where: { id, organizationId }, data }),
    caches: ["components_all"],
  },
};

const DATE_FIELDS = new Set([
  "purchasedate",
  "purchaseDate",
  "warrantyExpires",
  "expirationdate",
]);

/** Names for people, where the column name does not read as one. */
const FIELD_NAMES: Record<string, string> = {
  assetname: "name",
  accessoriename: "name",
  consumablename: "name",
  assettag: "asset tag",
  accessorietag: "tag",
  serialnumber: "serial number",
  statustypeid: "status",
  modelid: "model",
  locationid: "location",
  supplierid: "supplier",
  manufacturerid: "manufacturer",
  assetcategorytypeid: "category",
  accessoriecategorytypeid: "category",
  consumablecategorytypeid: "category",
  licencecategorytypeid: "category",
  licenceduserid: "assigned user",
  licensedtoemail: "licensed email",
  purchaseprice: "purchase price",
  purchasedate: "purchase date",
  expirationdate: "expiry date",
  warrantyExpires: "warranty expiry",
  warrantyMonths: "warranty months",
};

function fieldName(column: string): string {
  return (
    FIELD_NAMES[column] ??
    column
      .replace(/Id$/, "")
      .replace(/([A-Z])/g, " $1")
      .toLowerCase()
  );
}

/** A value as the audit log stores it, for comparing. */
const stored = (value: unknown) => JSON.stringify(value ?? null);

/** The old values, checked like the body of an edit. */
function oldValues(
  target: UndoTarget,
  changes: [string, RecordedChange][],
): Values {
  const from = Object.fromEntries(changes.map(([f, c]) => [f, c.from]));
  const parsed = target.schema.safeParse(from);
  if (!parsed.success) {
    const column = String(parsed.error.issues[0].path[0]);
    throw refuse(
      400,
      `Nothing was undone. The earlier ${fieldName(column)} is not a valid value any more.`,
    );
  }
  return Object.fromEntries(
    Object.entries(parsed.data as Values).map(([field, value]) => [
      field,
      DATE_FIELDS.has(field)
        ? value
          ? new Date(value as string)
          : null
        : value,
    ]),
  );
}

/** The rules an edit has beyond its values. The item is locked. */
async function applyEditRules(
  tx: Tx,
  entity: UndoEntity,
  id: string,
  organizationId: string,
  current: Row,
  data: Values,
): Promise<Values> {
  if (entity === "asset" && data.statustypeid !== undefined) {
    const allowed = await isStatusChangeAllowed(
      tx,
      organizationId,
      current.statustypeid as string | null,
      data.statustypeid as string | null,
    );
    if (!allowed) throw refuse(400, TRANSITION_NOT_ALLOWED_MESSAGE);
  }
  if (entity === "license") {
    await checkHolderAndSeats(
      tx,
      current as Parameters<typeof checkHolderAndSeats>[1],
      data,
      organizationId,
    );
  }
  if (entity === "component") {
    const stock = await componentStock(tx, id, organizationId, data);
    return { ...data, ...stock };
  }
  return data;
}

export interface UndoRequest {
  logId: string;
  entity: UndoEntity;
  entityId: string;
  changes: [string, RecordedChange][];
  organizationId: string;
  userId: string | null;
}

/**
 * Sets the fields of an update back, unless one of them was changed again
 * since. Throws a request refusal when nothing can be written.
 */
export async function undoUpdate(request: UndoRequest): Promise<void> {
  const { entity, entityId, organizationId } = request;
  const target = TARGETS[entity];
  // The remaining stock of a component follows from its total.
  const totalChanged = request.changes.some(([f]) => f === "totalQuantity");
  const changes = request.changes.filter(
    ([field]) =>
      Object.hasOwn(target.schema.shape, field) &&
      !(totalChanged && field === "remainingQuantity"),
  );
  if (changes.length === 0) {
    throw refuse(400, "This entry records nothing that can be undone.");
  }

  const data = oldValues(target, changes);
  const foreign = await findForeignReference(
    organizationId,
    target.references(data) as Parameters<typeof findForeignReference>[1],
  );
  if (foreign) throw refuse(400, foreignReferenceError(foreign).error);

  const { before, after, row } = await prisma.$transaction(async (tx) => {
    const locked = await lockItem(
      tx,
      entity === "license" ? "licence" : entity,
      entityId,
      organizationId,
    );
    const current = locked
      ? await target.find(tx, entityId, organizationId)
      : null;
    if (!current) throw refuse(404, "The item no longer exists.");

    const changedSince = changes
      .filter(([field, c]) => stored(current[field]) !== stored(c.to))
      .map(([field]) => fieldName(field));
    if (changedSince.length > 0) {
      throw refuse(
        409,
        `Nothing was undone. Changed again since: ${changedSince.join(", ")}.`,
      );
    }

    const write = await applyEditRules(
      tx,
      entity,
      entityId,
      organizationId,
      current,
      data,
    );
    const updated = await target.write(tx, entityId, organizationId, write);
    if (entity === "license" && data.licenceduserid !== undefined) {
      await closeLostRequests(tx, "licence", entityId);
    }
    const fields = Object.keys(write);
    const pick = (row: Row) =>
      toRecord(Object.fromEntries(fields.map((f) => [f, row[f]])));
    return { before: pick(current), after: pick(updated), row: updated };
  });

  for (const cache of target.caches) {
    invalidateCacheByPrefix(cache).catch(() => {});
  }
  await createAuditLog({
    userId: request.userId,
    action: "REVERT",
    entity,
    entityId,
    details: {
      changes: computeDiff(before, after),
      revertedAuditLogId: request.logId,
    },
  });
  announce(entity, entityId, organizationId, row, Object.keys(data));
}

/** The notices an edit of the same item sends. */
function announce(
  entity: UndoEntity,
  id: string,
  organizationId: string,
  row: Row,
  changes: string[],
): void {
  if (entity === "asset") {
    triggerWebhook(
      "asset.updated",
      { assetId: id, assetName: row.assetname, changes },
      organizationId,
    ).catch(() => {});
    notifyIntegrations("asset.updated", {
      assetName: row.assetname as string,
      assetTag: row.assettag as string,
    }).catch(logCatchError("Integration notification failed"));
  }
  if (entity === "component") {
    triggerWebhook(
      "component.updated",
      { componentId: id, componentName: row.name, changes },
      organizationId,
    ).catch(() => {});
    notifyIntegrations("component.updated", {
      componentName: row.name as string,
    }).catch(logCatchError("Integration notification failed"));
  }
  if (entity === "license" && changes.includes("licenceduserid")) {
    triggerWebhook(
      "license.assigned",
      { licenceId: id, userId: row.licenceduserid },
      organizationId,
    ).catch(() => {});
  }
}
