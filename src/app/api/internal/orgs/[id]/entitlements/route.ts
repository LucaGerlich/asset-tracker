// src/app/api/internal/orgs/[id]/entitlements/route.ts
import { NextResponse } from "next/server";
import { isGuid } from "@/lib/validation";
import { logger } from "@/lib/logger";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import {
  entitlementsSchema,
  featuresInOrder,
  type Entitlements,
} from "@/lib/entitlements-shared";
import { requireControlPlane } from "@/lib/control-plane/auth";
import {
  internalOrgSelect,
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

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Replaces an organization's stored entitlements. The body is strict (unknown
 * keys and unknown features are a 400); readers stay lenient. Last writer
 * wins: the control plane serialises its writes per organization.
 */
export async function PUT(req: Request, { params }: RouteParams) {
  const denied = requireControlPlane(req);
  if (denied) return denied;

  try {
    const { id } = await params;
    if (!isGuid(id)) return invalidOrgId();

    const body = await readJsonBody(req);
    if (body.ok === false) return body.response;
    const parsed = entitlementsSchema.safeParse(body.data);
    if (!parsed.success) return validationFailed(parsed.error);

    // Stored in canonical form: no duplicates, features in GATED_FEATURES order.
    const entitlements: Entitlements = {
      ...parsed.data,
      features: featuresInOrder(parsed.data.features),
    };
    const changed = await changeUnlessPurged(id, async (db) => {
      const before = await db.organization.findUnique({
        where: { id },
        select: internalOrgSelect,
      });
      if (!before) return null;
      const updated = await db.organization.update({
        where: { id },
        data: { entitlements },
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
        before: { entitlements: before.entitlements ?? null },
        after: { entitlements },
      },
    });

    const [org] = await toInternalOrgs([updated]);
    return NextResponse.json({ org });
  } catch (error) {
    if (error instanceof PurgeError) return purgeStarted();
    logger.error("Internal entitlements update failed", { error });
    return internalFailure();
  }
}
