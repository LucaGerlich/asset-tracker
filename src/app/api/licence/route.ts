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
  isMaskedLicenceKey,
  MASKED_LICENCE_KEY_MESSAGE,
  maskLicenceKey,
  presentLicenceKey,
  presentLicenceRow,
  sealLicenceKey,
} from "@/lib/licence-key";
import { apiLicenceRights } from "@/lib/licence-access";
import { licenceKeyExists } from "@/lib/licence-key-duplicate";
import { apiErrorResponse } from "@/lib/errors";
import { customFieldsToSave, saveCustomFields } from "@/lib/custom-fields";
import type { CustomFieldChange } from "@/lib/audit-change";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  createLicenseSchema,
  licenceUpdateRequestSchema,
  uuidSchema,
  validateBody,
} from "@/lib/validation";
import {
  createAuditLog,
  createAuditLogWithDiff,
  toRecord,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
} from "@/lib/audit-log";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { checkRecipient } from "@/lib/item-recipient";
import { logHolderChange } from "@/lib/hand-over-audit";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { checkHolderAndSeats } from "@/lib/licence-edit";
import { lockItem } from "@/lib/item-lock";
import { isTransactionConflict } from "@/lib/db-errors";
import { logger } from "@/lib/logger";
import { triggerWebhook } from "@/lib/webhooks";
import { conflictResponse } from "@/lib/concurrency";
import { closeLostRequests } from "@/lib/request-items";

const LICENCE_SORT_FIELDS = ["creation_date"];

// Pagination: ?page=1&pageSize=25&sortBy=creation_date&sortOrder=asc&search=keyword
export async function GET(req: NextRequest) {
  try {
    // Require license:view permission to view licences
    const viewer = await requirePermission("license:view");
    const rights = await apiLicenceRights(viewer);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const where = scopeToOrganization({}, orgId);
      const items = await prisma.licence.findMany({
        where,
        orderBy: { creation_date: "desc" },
        include: {
          _count: {
            select: {
              seatAssignments: {
                where: { unassignedAt: null },
              },
            },
          },
        },
      });
      const itemsWithAvailability = items.map((item) => ({
        ...presentLicenceRow(item, rights),
        assignedSeats: item._count.seatAssignments,
        availableSeats: item.seatCount - item._count.seatAssignments,
      }));
      return NextResponse.json(itemsWithAvailability, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(
      params,
      LICENCE_SORT_FIELDS,
      "licenceid",
      { creation_date: "desc" },
    );

    const where: Record<string, unknown> = scopeToOrganization({}, orgId);

    let searchTruncated = false;
    // Full-text search using tsvector GIN index (falls back to ILIKE if needed)
    // The address is all the text search reads: without the right to it,
    // nothing matches.
    if (params.search && !rights.holder) {
      where.licenceid = { in: [] };
    } else if (params.search) {
      const fullText = await searchIdsByFullText(
        "licence",
        orgId,
        params.search,
      );
      const matchingIds = fullText?.ids ?? null;
      searchTruncated = fullText?.truncated ?? false;

      if (matchingIds && matchingIds.length > 0) {
        where.licenceid = { in: matchingIds };
      } else {
        // Fallback to ILIKE when tsvector found nothing or the query failed (e.g. migration not applied yet)
        where.OR = [
          { licensedtoemail: { contains: params.search, mode: "insensitive" } },
        ];
      }
    }

    const [items, total] = await Promise.all([
      prisma.licence.findMany({
        where,
        ...prismaArgs,
        include: {
          _count: {
            select: {
              seatAssignments: {
                where: { unassignedAt: null },
              },
            },
          },
        },
      }),
      prisma.licence.count({ where }),
    ]);

    const itemsWithAvailability = items.map((item) => ({
      ...presentLicenceRow(item, rights),
      assignedSeats: item._count.seatAssignments,
      availableSeats: item.seatCount - item._count.seatAssignments,
    }));

    return NextResponse.json(
      buildPaginatedResponse(itemsWithAvailability, total, params, {
        truncated: searchTruncated,
      }),
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/licence error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch licences" },
      { status: 500 },
    );
  }
}

/** The seat count has its own sentence; other fields keep the general one. */
function validationMessage(
  issues: { path: PropertyKey[]; message: string }[],
): string {
  const seats = issues.find((issue) => issue.path[0] === "seatCount");
  return seats?.message ?? "Validation failed";
}

const DUPLICATE_LICENCE_KEY_MESSAGE =
  "A licence with this key already exists in your organization";

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

// POST /api/licence
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Require license:create permission to create licences
    const admin = await requirePermission("license:create");
    await requireWritableOrg(admin);

    const body = await req.json();

    const validationResult = createLicenseSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: validationMessage(validationResult.error.issues),
          details: validationResult.error.issues,
        },
        { status: 400 },
      );
    }

    const {
      licencekey,
      licenceduserid,
      licensedtoemail,
      purchaseprice,
      purchasedate,
      expirationdate,
      notes,
      requestable,
      licencecategorytypeid,
      manufacturerid,
      supplierid,
      seatCount = 1,
    } = validationResult.data;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id ?? null;

    const foreign = await findForeignReference(orgId, {
      licenceCategory: licencecategorytypeid,
      manufacturer: manufacturerid,
      supplier: supplierid,
      user: licenceduserid,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const trimmedKey = licencekey?.trim() ? licencekey.trim() : null;
    if (trimmedKey && isMaskedLicenceKey(trimmedKey)) {
      return NextResponse.json(
        { error: MASKED_LICENCE_KEY_MESSAGE },
        { status: 400 },
      );
    }
    if (trimmedKey && (await licenceKeyExists(orgId, trimmedKey))) {
      return NextResponse.json(
        { error: DUPLICATE_LICENCE_KEY_MESSAGE },
        { status: 409 },
      );
    }
    const sealed = trimmedKey ? sealLicenceKey(trimmedKey) : null;

    const customFields = await customFieldsToSave(
      admin,
      validationResult.data.customFields,
    );

    const created = await prisma.$transaction(async (tx) => {
      if (licenceduserid) {
        const refusal = await checkRecipient(tx, licenceduserid, orgId);
        if (refusal) {
          throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
        }
      }
      const licence = await tx.licence.create({
        data: {
          licencekey: sealed?.licencekey ?? null,
          licencekeyHash: sealed?.licencekeyHash ?? null,
          licenceduserid: licenceduserid ?? null,
          licensedtoemail: licensedtoemail ?? null,
          purchaseprice: purchaseprice ?? null,
          purchasedate: purchasedate ? new Date(purchasedate) : null,
          expirationdate: expirationdate ? new Date(expirationdate) : null,
          notes: notes ?? null,
          requestable: requestable ?? null,
          licencecategorytypeid,
          manufacturerid,
          supplierid,
          seatCount,
          creation_date: new Date(),
          organizationId: orgId,
        } as Prisma.licenceUncheckedCreateInput,
      });
      await saveCustomFields(tx, {
        orgId,
        entityType: "licence",
        entityId: licence.licenceid,
        values: customFields,
        requireAll: true,
      });
      return licence;
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.LICENSE,
      entityId: created.licenceid,
      details: { hasKey: sealed !== null },
    });
    await logHolderChange({
      entityId: created.licenceid,
      actorId: admin.id,
      organizationId: orgId,
      from: null,
      to: created.licenceduserid,
    });

    if (created.licenceduserid) {
      triggerWebhook(
        "license.assigned",
        {
          licenceId: created.licenceid,
          userId: created.licenceduserid,
          licenceKey: maskLicenceKey(trimmedKey),
        },
        created.organizationId,
      ).catch(() => {});
    }

    invalidateCacheByPrefix("licences_all").catch(() => {});
    return NextResponse.json(
      presentLicenceRow(created, await apiLicenceRights(admin)),
      { status: 201 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isUniqueViolation(e)) {
      return NextResponse.json(
        { error: DUPLICATE_LICENCE_KEY_MESSAGE },
        { status: 409 },
      );
    }
    if (isRequestRefusal(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    logger.error("POST /api/licence error", { error: e });

    return NextResponse.json(
      { error: "Failed to create licence" },
      { status: 500 },
    );
  }
}

// PUT /api/licence
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Require license:edit permission to update licences
    const admin = await requirePermission("license:edit");
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};
    const parsed = licenceUpdateRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: validationMessage(parsed.error.issues),
          details: parsed.error.issues,
        },
        { status: 400 },
      );
    }

    const {
      licenceid,
      licencekey,
      licenceduserid,
      licensedtoemail,
      purchaseprice,
      purchasedate,
      expirationdate,
      notes,
      requestable,
      licencecategorytypeid,
      manufacturerid,
      supplierid,
      seatCount,
      _expectedVersion,
    } = parsed.data;

    // Fetch existing licence with org scoping for concurrency check
    const putOrgCtx = await getOrganizationContext();
    const putOrgId = putOrgCtx?.organization?.id;
    const existingLicence = await prisma.licence.findFirst({
      where: scopeToOrganization({ licenceid }, putOrgId),
    });
    if (!existingLicence) {
      return NextResponse.json({ error: "Licence not found" }, { status: 404 });
    }

    // Optimistic concurrency check
    const conflict = conflictResponse(
      _expectedVersion ?? undefined,
      existingLicence.change_date,
    );
    if (conflict) return conflict;

    const foreign = await findForeignReference(putOrgId, {
      licenceCategory: licencecategorytypeid,
      manufacturer: manufacturerid,
      supplier: supplierid,
      user: licenceduserid,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const trimmedKey = licencekey?.trim() || null;
    if (trimmedKey && isMaskedLicenceKey(trimmedKey)) {
      return NextResponse.json(
        { error: MASKED_LICENCE_KEY_MESSAGE },
        { status: 400 },
      );
    }
    if (
      trimmedKey &&
      (await licenceKeyExists(putOrgId, trimmedKey, existingLicence.licenceid))
    ) {
      return NextResponse.json(
        { error: DUPLICATE_LICENCE_KEY_MESSAGE },
        { status: 409 },
      );
    }
    const sealed = trimmedKey ? sealLicenceKey(trimmedKey) : null;

    const customFields = await customFieldsToSave(
      admin,
      parsed.data.customFields,
    );

    // Seat writers queue on the licence row, so a seat taken meanwhile cannot
    // slip under a lower count.
    let customChanges: CustomFieldChange[] = [];
    const result = await prisma.$transaction(async (tx) => {
      const where = scopeToOrganization(
        { licenceid: existingLicence.licenceid },
        putOrgId,
      );
      const current = (await lockItem(
        tx,
        "licence",
        existingLicence.licenceid,
        existingLicence.organizationId,
      ))
        ? await tx.licence.findFirst({ where })
        : null;
      if (!current) throw refuse(404, "Licence not found");

      await checkHolderAndSeats(
        tx,
        current,
        { licenceduserid, seatCount },
        putOrgId ?? null,
      );
      const saved = await tx.licence.update({
        where,
        data: {
          ...(licencekey !== undefined && {
            licencekey: sealed?.licencekey ?? null,
            licencekeyHash: sealed?.licencekeyHash ?? null,
          }),
          ...(licenceduserid !== undefined && {
            licenceduserid: licenceduserid ?? null,
          }),
          ...(licensedtoemail !== undefined && {
            licensedtoemail: licensedtoemail ?? null,
          }),
          ...(purchaseprice !== undefined && {
            purchaseprice: purchaseprice ?? null,
          }),
          ...(purchasedate !== undefined && {
            purchasedate: purchasedate ? new Date(purchasedate) : null,
          }),
          ...(expirationdate !== undefined && {
            expirationdate: expirationdate ? new Date(expirationdate) : null,
          }),
          ...(notes !== undefined && { notes: notes ?? null }),
          ...(requestable !== undefined && {
            requestable: requestable ?? null,
          }),
          ...(licencecategorytypeid !== undefined && {
            licencecategorytypeid,
          }),
          ...(manufacturerid !== undefined && { manufacturerid }),
          ...(supplierid !== undefined && { supplierid }),
          ...(seatCount !== undefined && { seatCount }),
          change_date: new Date(),
        },
      });
      customChanges = await saveCustomFields(tx, {
        orgId: putOrgId,
        entityType: "licence",
        entityId: existingLicence.licenceid,
        values: customFields,
        requireAll: true,
      });
      // A replaced or removed holder no longer has the licence on request.
      if (licenceduserid !== undefined) {
        await closeLostRequests(tx, "licence", existingLicence.licenceid);
      }
      return { before: current, saved };
    });
    const { before, saved: updated } = result;

    // The key is sealed anew on every save and only a new hash means a new key.
    const { licencekeyHash: oldKey, ...old } = before;
    const { licencekeyHash: newKey, ...now } = updated;
    await createAuditLogWithDiff({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.LICENSE,
      entityId: updated.licenceid,
      before: toRecord({ ...old, licencekey: oldKey }),
      after: toRecord({ ...now, licencekey: newKey }),
      customFields: customChanges,
      details: { keyChanged: licencekey !== undefined },
    });
    await logHolderChange({
      entityId: updated.licenceid,
      actorId: admin.id,
      organizationId: updated.organizationId,
      from: before.licenceduserid,
      to: updated.licenceduserid,
    });

    if (licenceduserid !== undefined) {
      triggerWebhook(
        "license.assigned",
        {
          licenceId: updated.licenceid,
          userId: updated.licenceduserid,
          licenceKey: presentLicenceKey(updated.licencekey, false),
        },
        updated.organizationId,
      ).catch(() => {});
    }

    invalidateCacheByPrefix("licences_all").catch(() => {});
    // The caller passed license:edit, so key and address are theirs to see.
    return NextResponse.json(
      presentLicenceRow(updated, { key: true, holder: true }),
      {
        status: 200,
      },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isUniqueViolation(e)) {
      return NextResponse.json(
        { error: DUPLICATE_LICENCE_KEY_MESSAGE },
        { status: 409 },
      );
    }
    if (isRequestRefusal(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    if (isTransactionConflict(e)) {
      return NextResponse.json(
        { error: "The licence changed while saving. Please retry." },
        { status: 409 },
      );
    }
    logger.error("PUT /api/licence error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json({ error: "Licence not found" }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to update licence" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Require license:delete permission to delete licences
    const admin = await requirePermission("license:delete");
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};
    const { licenceid } = body;

    const idValidation = uuidSchema.safeParse(licenceid);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: "Invalid licence ID" },
        { status: 400 },
      );
    }

    // Get licence details before deletion for audit log (with org scoping)
    const delOrgCtx = await getOrganizationContext();
    const delOrgId = delOrgCtx?.organization?.id;
    const licence = await prisma.licence.findFirst({
      where: scopeToOrganization({ licenceid }, delOrgId),
      select: { licenceid: true },
    });

    if (!licence) {
      return NextResponse.json({ error: "Licence not found" }, { status: 404 });
    }

    // The item first: a request filed at the same moment waits for its lock.
    await prisma.$transaction([
      prisma.licence.delete({ where: { licenceid: licence.licenceid } }),
      prisma.custom_field_values.deleteMany({
        where: { entityId: licence.licenceid },
      }),
      prisma.itemRequest.deleteMany({
        where: { entityType: "licence", entityId: licence.licenceid },
      }),
    ]);

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.LICENSE,
      entityId: licenceid,
      details: { licenceId: licence.licenceid },
    });

    await invalidateCacheByPrefix("licences_all").catch(() => {});

    return NextResponse.json(
      { message: "Licence deleted successfully" },
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/licence error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json({ error: "Licence not found" }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to delete licence" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
