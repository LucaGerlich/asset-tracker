// src/app/api/internal/orgs/route.ts
import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { cursorPaginate } from "@/lib/cursor-pagination";
import { logger } from "@/lib/logger";
import { requireControlPlane } from "@/lib/control-plane/auth";
import {
  internalOrgSelect,
  toInternalOrgs,
  type InternalOrgRow,
} from "@/lib/control-plane/internal-org";
import {
  internalFailure,
  validationFailed,
} from "@/lib/control-plane/responses";

const MAX_LIMIT = 100;

const listQuerySchema = z.strictObject({
  createdAfter: z
    .union([z.iso.datetime({ offset: true }), z.iso.date()])
    .optional(),
  cursor: z.guid().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
});

/**
 * Lists organizations for the control plane's reconcile, oldest first.
 * `createdAfter` is inclusive, `cursor` is the id of the last organization of
 * the previous page, and `nextCursor` is null on the last page.
 */
export async function GET(req: Request) {
  const denied = requireControlPlane(req);
  if (denied) return denied;

  try {
    const query = listQuerySchema.safeParse(
      Object.fromEntries(new URL(req.url).searchParams),
    );
    if (!query.success) return validationFailed(query.error);
    const { createdAfter, cursor, limit = MAX_LIMIT } = query.data;

    const page = await cursorPaginate<InternalOrgRow>(prisma.organization, {
      where: createdAfter
        ? { createdAt: { gte: new Date(createdAfter) } }
        : undefined,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      cursorField: "id",
      limit,
      cursor,
      select: internalOrgSelect,
    });

    return NextResponse.json({
      orgs: await toInternalOrgs(page.items),
      nextCursor: page.nextCursor,
    });
  } catch (error) {
    logger.error("Internal organization list failed", { error });
    return internalFailure();
  }
}
