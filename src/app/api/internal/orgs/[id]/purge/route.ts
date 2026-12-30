import { NextResponse } from "next/server";
import { z } from "zod";
import { isGuid } from "@/lib/validation";
import { logger } from "@/lib/logger";
import { requireControlPlane } from "@/lib/control-plane/auth";
import {
  controlPlaneError,
  internalFailure,
  invalidOrgId,
  readJsonBody,
  validationFailed,
} from "@/lib/control-plane/responses";
import { PurgeError } from "@/lib/organization-purge/errors";
import { previewPurge } from "@/lib/organization-purge/preview";
import { purgeOrganization } from "@/lib/organization-purge/purge";

export const maxDuration = 300;

const purgeSchema = z.strictObject({
  confirm: z.string(),
  dryRun: z.boolean(),
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

function failure(organizationId: string, error: unknown): NextResponse {
  const code = error instanceof PurgeError ? error.code : "internal_error";
  // The logger writes an error's message and stack, but not its cause.
  const cause = error instanceof PurgeError ? error.cause : undefined;
  logger.error("Organization purge request failed", {
    organizationId,
    code,
    error: cause ?? error,
  });
  if (!(error instanceof PurgeError)) return internalFailure();
  return controlPlaneError(error.status, error.message, error.code, {
    details: error.details,
  });
}

/**
 * Deletes an organization with its files, or says what that would delete. A
 * repeated call goes on where the last one stopped.
 */
export async function POST(
  req: Request,
  { params }: RouteParams,
): Promise<NextResponse> {
  const denied = requireControlPlane(req);
  if (denied) return denied;

  let organizationId = "";
  try {
    const { id } = await params;
    if (!isGuid(id)) return invalidOrgId();
    organizationId = id;

    const body = await readJsonBody(req);
    if (body.ok === false) return body.response;
    const parsed = purgeSchema.safeParse(body.data);
    if (!parsed.success) return validationFailed(parsed.error);
    const { confirm, dryRun } = parsed.data;

    const act = dryRun ? previewPurge : purgeOrganization;
    return NextResponse.json(await act(organizationId, confirm));
  } catch (error) {
    return failure(organizationId, error);
  }
}
