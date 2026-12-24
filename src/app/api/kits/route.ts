import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  findForeignReference,
  foreignReferenceError,
  kitItemReferences,
} from "@/lib/org-references";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import {
  validateBody,
  createKitSchema,
  updateKitSchema,
  uuidSchema,
  idSchema,
} from "@/lib/validation";
import { logger } from "@/lib/logger";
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

const KIT_SORT_FIELDS = ["name", "createdAt"];

// Pagination: ?page=1&pageSize=25&sortBy=name&sortOrder=asc&search=keyword
export async function GET(req: Request) {
  try {
    await requirePermission("kit:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const { searchParams } = new URL(req.url);

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const where = scopeToOrganization({}, orgId);
      const items = await prisma.kit.findMany({
        where,
        orderBy: { name: "asc" },
        include: { items: true },
      });
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, KIT_SORT_FIELDS, "id", {
      name: "asc",
    });

    const where: Record<string, unknown> = scopeToOrganization({}, orgId);

    // Search filter (name)
    if (params.search) {
      where.name = { contains: params.search, mode: "insensitive" };
    }

    const [items, total] = await Promise.all([
      prisma.kit.findMany({
        where,
        ...prismaArgs,
        include: { items: true },
      }),
      prisma.kit.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(items, total, params), {
      status: 200,
    });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/kits error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch kits" },
      { status: 500 },
    );
  }
}

// POST /api/kits
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("kit:create");
    await requireWritableOrg(authUser);

    const body = await req.json();
    const validated = validateBody(createKitSchema, body);
    if (validated instanceof NextResponse) return validated;

    const { name, description, isActive, items } = validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const foreign = await findForeignReference(orgId, kitItemReferences(items));
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const kit = await prisma.$transaction(async (tx) => {
      const created = await tx.kit.create({
        data: {
          name,
          description: description ?? null,
          isActive: isActive ?? true,
          organizationId: orgId ?? null,
        },
      });

      if (items?.length) {
        await tx.kitItem.createMany({
          data: items.map(
            (item: {
              entityType: string;
              entityId: string;
              quantity?: number;
              isRequired?: boolean;
              notes?: string | null;
            }) => ({
              kitId: created.id,
              entityType: item.entityType,
              entityId: item.entityId,
              quantity: item.quantity ?? 1,
              isRequired: item.isRequired ?? true,
              notes: item.notes ?? null,
            }),
          ),
        });
      }

      return tx.kit.findUnique({
        where: { id: created.id },
        include: { items: true },
      });
    });

    await createAuditLog({
      userId: authUser.id ?? null,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.KIT,
      entityId: kit?.id ?? null,
      details: { name },
    });

    await invalidateCacheByPrefix("kits_all").catch(() => {});

    return NextResponse.json(kit, { status: 201 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/kits error", { error: e });

    return NextResponse.json(
      { error: "Failed to create kit" },
      { status: 500 },
    );
  }
}

// PUT /api/kits
export async function PUT(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("kit:edit");
    await requireWritableOrg(authUser);

    const validated = validateBody(
      updateKitSchema.extend({ id: uuidSchema }),
      await req.json(),
    );
    if (validated instanceof NextResponse) return validated;
    const { id, ...changes } = validated;

    const { name, description, isActive, items } = changes;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const foreign = await findForeignReference(orgId, kitItemReferences(items));
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const kit = await prisma.$transaction(async (tx) => {
      // Verify the kit belongs to the caller's organization before mutating.
      const existing = await tx.kit.findFirst({
        where: scopeToOrganization({ id }, orgId),
        select: { id: true },
      });
      if (!existing) {
        throw new Error("KIT_NOT_FOUND");
      }

      const updateData: Record<string, unknown> = {};
      if (name !== undefined) updateData.name = name;
      if (description !== undefined) updateData.description = description;
      if (isActive !== undefined) updateData.isActive = isActive;

      const updated = await tx.kit.update({
        where: scopeToOrganization({ id: existing.id }, orgId),
        data: updateData,
      });

      // Replace items if provided
      if (items !== undefined) {
        await tx.kitItem.deleteMany({ where: { kitId: existing.id } });

        if (items?.length) {
          await tx.kitItem.createMany({
            data: items.map(
              (item: {
                entityType: string;
                entityId: string;
                quantity?: number;
                isRequired?: boolean;
                notes?: string | null;
              }) => ({
                kitId: updated.id,
                entityType: item.entityType,
                entityId: item.entityId,
                quantity: item.quantity ?? 1,
                isRequired: item.isRequired ?? true,
                notes: item.notes ?? null,
              }),
            ),
          });
        }
      }

      return tx.kit.findUnique({
        where: { id: updated.id },
        include: { items: true },
      });
    });

    await createAuditLog({
      userId: authUser.id ?? null,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.KIT,
      entityId: kit?.id ?? null,
      details: { name: kit?.name, changes: Object.keys(changes) },
    });

    await invalidateCacheByPrefix("kits_all").catch(() => {});

    return NextResponse.json(kit, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/kits error", { error: e });

    if (e.message === "KIT_NOT_FOUND" || e.code === "P2025") {
      return NextResponse.json({ error: "Kit not found" }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to update kit" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("kit:delete");
    await requireWritableOrg(authUser);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const data = validateBody(idSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { id } = data;

    // Scope the lookup to the caller's org so foreign kits read as "not found".
    const kit = await prisma.kit.findFirst({
      where: scopeToOrganization({ id }, orgId),
      select: { id: true, name: true },
    });

    if (!kit) {
      return NextResponse.json({ error: "Kit not found" }, { status: 404 });
    }

    await prisma.kit.delete({
      where: scopeToOrganization({ id: kit.id }, orgId),
    });

    await createAuditLog({
      userId: authUser.id ?? null,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.KIT,
      entityId: id,
      details: { name: kit.name },
    });

    await invalidateCacheByPrefix("kits_all").catch(() => {});

    return NextResponse.json(
      { message: "Kit deleted successfully" },
      { status: 200 },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/kits error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json({ error: "Kit not found" }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to delete kit" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
