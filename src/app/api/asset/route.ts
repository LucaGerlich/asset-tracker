import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../lib/prisma";
import { searchIdsByFullText } from "@/lib/fulltext-search";
import { Prisma } from "@prisma/client";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import {
  DUPLICATE_ASSET_MESSAGE,
  isUniqueViolation,
} from "@/lib/asset-duplicate";
import { apiErrorResponse } from "@/lib/errors";
import { customFieldsToSave, saveCustomFields } from "@/lib/custom-fields";
import type { CustomFieldChange } from "@/lib/audit-change";
import {
  assetReferences,
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { parseCursorParams, cursorPaginate } from "@/lib/cursor-pagination";
import {
  validateBody,
  createAssetSchema,
  updateAssetSchema,
  invalidDateMessage,
} from "@/lib/validation";
import { triggerWebhook } from "@/lib/webhooks";
import {
  isStatusChangeAllowed,
  TRANSITION_NOT_ALLOWED_MESSAGE,
} from "@/lib/status-transitions";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { withCapacity } from "@/lib/tenant-limits";
import { logger, logCatchError } from "@/lib/logger";
import { conflictResponse } from "@/lib/concurrency";
import { lockItem } from "@/lib/item-lock";
import {
  createAuditLog,
  createAuditLogWithDiff,
  toRecord,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
} from "@/lib/audit-log";

const ASSET_SORT_FIELDS = [
  "assetname",
  "assettag",
  "serialnumber",
  "creation_date",
  "change_date",
  "purchaseprice",
];

// Optional query: ?id=<assetid>
// Pagination: ?page=1&pageSize=25&sortBy=assetname&sortOrder=asc&search=keyword&statusId=<id>
export async function GET(req: NextRequest) {
  try {
    await requirePermission("asset:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;
    const id = searchParams.get("id");

    if (id) {
      const asset = await prisma.asset.findFirst({
        where: scopeToOrganization({ assetid: id }, orgId),
      });
      if (!asset) {
        return NextResponse.json(
          { error: `Asset with id ${id} not found` },
          { status: 404 },
        );
      }
      return NextResponse.json(asset, { status: 200 });
    }

    const where: Record<string, unknown> = scopeToOrganization({}, orgId);

    // Status filter
    const statusId = searchParams.get("statusId");
    if (statusId) {
      where.statustypeid = statusId;
    }

    let searchTruncated = false;
    // Full-text search using tsvector GIN index (falls back to ILIKE if needed)
    const search = searchParams.get("search") ?? undefined;
    if (search) {
      // Use PostgreSQL full-text search via the generated search_vector column
      const fullText = await searchIdsByFullText("asset", orgId, search);
      const matchingIds = fullText?.ids ?? null;
      searchTruncated = fullText?.truncated ?? false;

      if (matchingIds && matchingIds.length > 0) {
        where.assetid = { in: matchingIds };
      } else {
        // Fallback to ILIKE when tsvector found nothing or the query failed (e.g. migration not applied yet)
        where.OR = [
          { assetname: { contains: search, mode: "insensitive" } },
          { assettag: { contains: search, mode: "insensitive" } },
          { serialnumber: { contains: search, mode: "insensitive" } },
        ];
      }
    }

    const cursorParams = parseCursorParams(searchParams);
    if (cursorParams) {
      const sortBy = searchParams.get("sortBy");
      const sortOrder =
        searchParams.get("sortOrder") === "desc"
          ? ("desc" as const)
          : ("asc" as const);
      const orderBy =
        sortBy && ASSET_SORT_FIELDS.includes(sortBy)
          ? { [sortBy]: sortOrder }
          : { creation_date: "desc" as const };

      const result = await cursorPaginate(prisma.asset, {
        where,
        orderBy,
        cursorField: "assetid",
        limit: cursorParams.limit,
        cursor: cursorParams.cursor,
        direction: cursorParams.direction,
      });

      return NextResponse.json(result, { status: 200 });
    }

    if (!searchParams.has("page")) {
      const assets = await prisma.asset.findMany({ where });
      return NextResponse.json(assets, { status: 200 });
    }

    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, ASSET_SORT_FIELDS, "assetid", {
      creation_date: "desc",
    });

    const [assets, total] = await Promise.all([
      prisma.asset.findMany({ where, ...prismaArgs }),
      prisma.asset.count({ where }),
    ]);

    return NextResponse.json(
      buildPaginatedResponse(assets, total, params, {
        truncated: searchTruncated,
      }),
      {
        status: 200,
      },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/asset error", { error });
    return NextResponse.json(
      { error: "Failed to fetch assets" },
      { status: 500 },
    );
  }
}

// POST /api/asset
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("asset:create");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const body = await req.json();
    const dateError = invalidDateMessage(body);
    if (dateError) {
      return NextResponse.json({ error: dateError }, { status: 400 });
    }
    const d = validateBody(createAssetSchema, body);
    if (d instanceof NextResponse) return d;

    const foreign = await findForeignReference(orgId, assetReferences(d));
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const customFields = await customFieldsToSave(user, d.customFields);

    // The limit is counted and the asset written under one organization lock.
    const created = await withCapacity(orgId ?? null, "assets", async (tx) => {
      const asset = await tx.asset.create({
        data: {
          assetname: d.assetname,
          assettag: d.assettag,
          serialnumber: d.serialnumber,
          modelid: d.modelid ?? null,
          specs: d.specs ?? null,
          notes: d.notes ?? null,
          purchaseprice: d.purchaseprice ?? null,
          purchasedate: d.purchasedate ? new Date(d.purchasedate) : null,
          mobile: d.mobile ?? null,
          requestable: d.requestable ?? null,
          assetcategorytypeid: d.assetcategorytypeid ?? null,
          statustypeid: d.statustypeid ?? null,
          supplierid: d.supplierid ?? null,
          locationid: d.locationid ?? null,
          manufacturerid: d.manufacturerid ?? null,
          warrantyMonths: d.warrantyMonths ?? null,
          warrantyExpires: d.warrantyExpires
            ? new Date(d.warrantyExpires)
            : null,
          organizationId: orgId || null,
          creation_date: new Date(),
        } as Prisma.assetUncheckedCreateInput,
      });
      await saveCustomFields(tx, {
        orgId,
        entityType: "asset",
        entityId: asset.assetid,
        values: customFields,
        requireAll: true,
      });
      return asset;
    });

    invalidateCacheByPrefix("assets_all").catch(() => {});
    invalidateCacheByPrefix("asset_count").catch(() => {});
    createAuditLog({
      userId: orgCtx?.userId ?? null,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.ASSET,
      entityId: created.assetid,
      details: { assetname: created.assetname, assettag: created.assettag },
    }).catch(logCatchError("Audit log failed"));
    triggerWebhook(
      "asset.created",
      {
        assetId: created.assetid,
        assetName: created.assetname,
        assetTag: created.assettag,
      },
      created.organizationId,
    ).catch(() => {});
    notifyIntegrations("asset.created", {
      assetName: created.assetname,
      assetTag: created.assettag,
    }).catch(logCatchError("Integration notification failed"));

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: DUPLICATE_ASSET_MESSAGE },
        { status: 409 },
      );
    }
    logger.error("POST /api/asset error", { error });
    return NextResponse.json(
      { error: "Failed to create asset" },
      { status: 500 },
    );
  }
}

// PUT /api/asset
// Body must include assetid; any provided fields will be updated
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("asset:edit");
    await requireWritableOrg(user);
    const body = (await req.json()) ?? {};
    const dateError = invalidDateMessage(body);
    if (dateError) {
      return NextResponse.json({ error: dateError }, { status: 400 });
    }
    const validated = validateBody(updateAssetSchema, body);
    if (validated instanceof NextResponse) return validated;

    const {
      assetid,
      _expectedVersion,
      customFields: sentFields,
      ...data
    } = validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const existing = await prisma.asset.findFirst({
      where: scopeToOrganization({ assetid }, orgId),
    });
    if (!existing) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    // Optimistic concurrency check
    const conflict = conflictResponse(_expectedVersion, existing.change_date);
    if (conflict) return conflict;

    const foreign = await findForeignReference(orgId, assetReferences(data));
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const customFields = await customFieldsToSave(user, sentFields);

    // Normalize date types
    const updateData: Record<string, unknown> = { ...data };
    if (updateData.purchasedate) {
      updateData.purchasedate = new Date(updateData.purchasedate as string);
    }
    if (updateData.warrantyExpires) {
      updateData.warrantyExpires = new Date(
        updateData.warrantyExpires as string,
      );
    }

    // The status rule is checked while the asset is held, so two changes cannot
    // both start from the same status. Null means the workflow refuses.
    let customChanges: CustomFieldChange[] = [];
    const updated = await prisma.$transaction(async (tx) => {
      if (data.statustypeid !== undefined) {
        await lockItem(tx, "asset", existing.assetid, existing.organizationId);
        const current = await tx.asset.findUnique({
          where: { assetid: existing.assetid },
          select: { statustypeid: true },
        });
        const allowed = await isStatusChangeAllowed(
          tx,
          orgId,
          current?.statustypeid,
          data.statustypeid,
        );
        if (!allowed) return null;
      }
      const saved = await tx.asset.update({
        where: { assetid: existing.assetid },
        data: {
          ...updateData,
          change_date: new Date(),
        },
      });
      customChanges = await saveCustomFields(tx, {
        orgId,
        entityType: "asset",
        entityId: existing.assetid,
        values: customFields,
        requireAll: true,
      });
      return saved;
    });
    if (!updated) {
      return NextResponse.json(
        { error: TRANSITION_NOT_ALLOWED_MESSAGE },
        { status: 400 },
      );
    }

    invalidateCacheByPrefix("assets_all").catch(() => {});
    createAuditLogWithDiff({
      userId: orgCtx?.userId ?? null,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.ASSET,
      entityId: existing.assetid,
      before: toRecord(existing),
      after: toRecord(updated),
      customFields: customChanges,
    }).catch(logCatchError("Audit log failed"));
    triggerWebhook(
      "asset.updated",
      {
        assetId: updated.assetid,
        assetName: updated.assetname,
        changes: Object.keys(data),
      },
      updated.organizationId,
    ).catch(() => {});
    notifyIntegrations("asset.updated", {
      assetName: updated.assetname,
      assetTag: updated.assettag,
    }).catch(logCatchError("Integration notification failed"));

    return NextResponse.json(updated, { status: 200 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: DUPLICATE_ASSET_MESSAGE },
        { status: 409 },
      );
    }
    logger.error("PUT /api/asset error", { error });
    return NextResponse.json(
      { error: "Failed to update asset" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
