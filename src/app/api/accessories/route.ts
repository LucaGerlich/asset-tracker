import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../lib/prisma";
import { searchIdsByFullText } from "@/lib/fulltext-search";
import { Prisma } from "@prisma/client";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { customFieldsToSave, saveCustomFields } from "@/lib/custom-fields";
import type { CustomFieldChange } from "@/lib/audit-change";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  createAccessorySchema,
  validateBody,
  accessoryTargetSchema,
} from "@/lib/validation";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger, logCatchError } from "@/lib/logger";
import {
  createAuditLog,
  createAuditLogWithDiff,
  toRecord,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
} from "@/lib/audit-log";
import { conflictResponse } from "@/lib/concurrency";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";

const ACCESSORY_SORT_FIELDS = ["accessoriename", "creation_date"];

const accessorySchema = createAccessorySchema.strict();

const updateSchema = accessorySchema.partial().strict();

const normalizeDateInput = (value: unknown) => {
  if (value === null || value === undefined) return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T00:00:00.000Z`;
  }
  return trimmed;
};

// Pagination: ?page=1&pageSize=25&sortBy=accessoriename&sortOrder=asc&search=keyword
export async function GET(req: NextRequest) {
  try {
    await requirePermission("accessory:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const where = scopeToOrganization({}, orgId);
      const items = await prisma.accessories.findMany({
        where,
        select: {
          accessorieid: true,
          accessoriename: true,
          accessorietag: true,
          manufacturerid: true,
          statustypeid: true,
          accessoriecategorytypeid: true,
          locationid: true,
          supplierid: true,
          modelid: true,
          purchaseprice: true,
          purchasedate: true,
          requestable: true,
          creation_date: true,
          change_date: true,
        },
      });
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(
      params,
      ACCESSORY_SORT_FIELDS,
      "accessorieid",
      { creation_date: "desc" },
    );

    const where: Record<string, unknown> = scopeToOrganization({}, orgId);

    let searchTruncated = false;
    // Full-text search using tsvector GIN index (falls back to ILIKE if needed)
    if (params.search) {
      const fullText = await searchIdsByFullText(
        "accessories",
        orgId,
        params.search,
      );
      const matchingIds = fullText?.ids ?? null;
      searchTruncated = fullText?.truncated ?? false;

      if (matchingIds && matchingIds.length > 0) {
        where.accessorieid = { in: matchingIds };
      } else {
        // Fallback to ILIKE when tsvector found nothing or the query failed (e.g. migration not applied yet)
        where.OR = [
          { accessoriename: { contains: params.search, mode: "insensitive" } },
          { accessorietag: { contains: params.search, mode: "insensitive" } },
        ];
      }
    }

    const [items, total] = await Promise.all([
      prisma.accessories.findMany({ where, ...prismaArgs }),
      prisma.accessories.count({ where }),
    ]);

    return NextResponse.json(
      buildPaginatedResponse(items, total, params, {
        truncated: searchTruncated,
      }),
      {
        status: 200,
      },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/accessories error", { error: e });
    return NextResponse.json(
      { error: "Failed to fetch accessories" },
      { status: 500 },
    );
  }
}

// POST /api/accessories
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("accessory:create");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const body = await req.json();
    const normalized = {
      ...body,
      // An empty field means no price, not 0.
      purchaseprice:
        body?.purchaseprice === "" ? undefined : body?.purchaseprice,
      purchasedate: normalizeDateInput(body?.purchasedate),
    };

    const validationResult = accessorySchema.safeParse(normalized);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues.map((i) => i.message),
        },
        { status: 400 },
      );
    }

    const {
      accessoriename,
      accessorietag,
      manufacturerid,
      statustypeid,
      accessoriecategorytypeid,
      locationid,
      supplierid,
      modelid,
      purchaseprice,
      purchasedate,
      requestable,
    } = validationResult.data;

    const foreign = await findForeignReference(orgId, {
      manufacturer: manufacturerid,
      statusType: statustypeid,
      accessoryCategory: accessoriecategorytypeid,
      location: locationid,
      supplier: supplierid,
      model: modelid,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const customFields = await customFieldsToSave(
      user,
      validationResult.data.customFields,
    );

    const created = await prisma.$transaction(async (tx) => {
      const accessory = await tx.accessories.create({
        data: {
          accessoriename,
          accessorietag,
          manufacturerid,
          statustypeid,
          accessoriecategorytypeid,
          locationid,
          supplierid,
          modelid,
          purchaseprice: purchaseprice ?? null,
          purchasedate: purchasedate ? new Date(purchasedate) : null,
          requestable: typeof requestable === "boolean" ? requestable : null,
          organizationId: orgId || null,
          creation_date: new Date(),
        } as Prisma.accessoriesUncheckedCreateInput,
      });
      await saveCustomFields(tx, {
        orgId,
        entityType: "accessory",
        entityId: accessory.accessorieid,
        values: customFields,
        requireAll: true,
      });
      return accessory;
    });

    invalidateCacheByPrefix("accessories_all").catch(() => {});
    invalidateCacheByPrefix("accessory_count").catch(() => {});
    createAuditLog({
      userId: orgCtx?.userId ?? null,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.ACCESSORY,
      entityId: created.accessorieid,
      details: {
        accessoriename: created.accessoriename,
        accessorietag: created.accessorietag,
      },
    }).catch(logCatchError("Audit log failed"));
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/accessories error", { error: e });
    return NextResponse.json(
      { error: "Failed to create accessory" },
      { status: 500 },
    );
  }
}

// PUT /api/accessories
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("accessory:edit");
    await requireWritableOrg(user);
    const body = await req.json();
    const {
      accessorieid: rawId,
      _expectedVersion: rawVersion,
      ...data
    } = body || {};
    const target = validateBody(accessoryTargetSchema, {
      accessorieid: rawId,
      _expectedVersion: rawVersion,
    });
    if (target instanceof NextResponse) return target;
    const { accessorieid, _expectedVersion } = target;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const existing = await prisma.accessories.findFirst({
      where: scopeToOrganization({ accessorieid }, orgId),
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Accessory not found" },
        { status: 404 },
      );
    }

    // Optimistic concurrency check
    const conflict = conflictResponse(
      _expectedVersion ?? undefined,
      existing.change_date,
    );
    if (conflict) return conflict;

    const normalized = {
      ...data,
      // null clears the price; an absent or empty field leaves it.
      purchaseprice:
        data?.purchaseprice === "" ? undefined : data?.purchaseprice,
      purchasedate: normalizeDateInput(data?.purchasedate),
    };

    const validationResult = updateSchema.safeParse(normalized);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues.map((i) => i.message),
        },
        { status: 400 },
      );
    }

    const refs = validationResult.data;
    const foreign = await findForeignReference(orgId, {
      manufacturer: refs.manufacturerid,
      statusType: refs.statustypeid,
      accessoryCategory: refs.accessoriecategorytypeid,
      location: refs.locationid,
      supplier: refs.supplierid,
      model: refs.modelid,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const { customFields: sentFields, ...changes } = validationResult.data;
    const customFields = await customFieldsToSave(user, sentFields);
    const updateData = { ...changes } as Record<string, unknown>;
    if (
      Object.prototype.hasOwnProperty.call(updateData, "purchasedate") &&
      updateData.purchasedate
    ) {
      updateData.purchasedate = new Date(updateData.purchasedate as string);
    }

    let customChanges: CustomFieldChange[] = [];
    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.accessories.update({
        where: scopeToOrganization(
          { accessorieid: existing.accessorieid },
          orgId,
        ),
        data: {
          ...updateData,
          change_date: new Date(),
        },
      });
      customChanges = await saveCustomFields(tx, {
        orgId,
        entityType: "accessory",
        entityId: existing.accessorieid,
        values: customFields,
        requireAll: true,
      });
      return saved;
    });

    invalidateCacheByPrefix("accessories_all").catch(() => {});
    createAuditLogWithDiff({
      userId: orgCtx?.userId ?? null,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.ACCESSORY,
      entityId: existing.accessorieid,
      before: toRecord(existing),
      after: toRecord(updated),
      customFields: customChanges,
    }).catch(logCatchError("Audit log failed"));
    return NextResponse.json(updated, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/accessories error", { error: e });
    return NextResponse.json(
      { error: "Failed to update accessory" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
