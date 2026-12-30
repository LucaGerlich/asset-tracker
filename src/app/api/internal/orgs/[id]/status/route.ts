// src/app/api/internal/orgs/[id]/status/route.ts
import { NextResponse } from "next/server";
import { isGuid } from "@/lib/validation";
import { logger } from "@/lib/logger";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { requireControlPlane } from "@/lib/control-plane/auth";
import {
  internalOrgSelect,
  statusSnapshot,
  toInternalOrgs,
} from "@/lib/control-plane/internal-org";
import {
  internalFailure,
  invalidOrgId,
  orgNotFound,
  purgeStarted,
  readJsonBody,
  validationFailed,
} from "@/lib/control-plane/responses";
import { PurgeError } from "@/lib/organization-purge/errors";
import { changeUnlessPurged } from "@/lib/organization-purge/record";
import {
  statusActionPatch,
  statusActionSchema,
} from "@/lib/control-plane/status-actions";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Applies a status transition (suspend, lock, reactivate) to the current
 * state and answers with the resulting organization. A transition that
 * changes nothing writes nothing but is still audited.
 */
export async function POST(req: Request, { params }: RouteParams) {
  const denied = requireControlPlane(req);
  if (denied) return denied;

  try {
    const { id } = await params;
    if (!isGuid(id)) return invalidOrgId();

    const body = await readJsonBody(req);
    if (body.ok === false) return body.response;
    const parsed = statusActionSchema.safeParse(body.data);
    if (!parsed.success) return validationFailed(parsed.error);
    const { action } = parsed.data;

    const changed = await changeUnlessPurged(id, async (db) => {
      const before = await db.organization.findUnique({
        where: { id },
        select: internalOrgSelect,
      });
      if (!before) return null;
      const patch = statusActionPatch(before, action, new Date());
      const updated =
        Object.keys(patch).length === 0
          ? before
          : await db.organization.update({
              where: { id },
              data: patch,
              select: internalOrgSelect,
            });
      return { before, updated };
    });
    if (!changed) return orgNotFound();
    const { before, updated } = changed;

    await createAuditLog({
      userId: null,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.ORGANIZATION,
      entityId: id,
      details: {
        actor: "control-plane",
        action,
        before: statusSnapshot(before),
        after: statusSnapshot(updated),
      },
    });

    const [org] = await toInternalOrgs([updated]);
    return NextResponse.json({ org });
  } catch (error) {
    if (error instanceof PurgeError) return purgeStarted();
    logger.error("Internal status change failed", { error });
    return internalFailure();
  }
}
