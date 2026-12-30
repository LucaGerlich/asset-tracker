import { NextResponse } from "next/server";
import {
  getAuthUser,
  isAdminActor,
  rejectApiKey,
  requireNotDemoMode,
} from "@/lib/api-auth";
import { purgeStarted } from "@/lib/control-plane/responses";
import { ForbiddenError } from "@/lib/errors";
import { hasPurgeStarted } from "@/lib/organization-purge/record";

export interface ExportActor {
  userId: string;
  organizationId: string;
}

/**
 * Who may export everything: an admin of an organization with a browser
 * session. Returns the refusals in demo mode and once the organization is being
 * deleted as a response; every other refusal throws.
 */
export async function requireExportAdmin(
  req: Request,
): Promise<ExportActor | NextResponse> {
  const demoBlock = requireNotDemoMode();
  if (demoBlock) return demoBlock;
  // getAuthUser (not requireApiAuth) on purpose: admins of a read-only or
  // locked-out organization must still be able to take their data with them.
  const user = await getAuthUser();
  rejectApiKey(user);
  if (!isAdminActor(user)) {
    throw new ForbiddenError("not_admin", "Admin access required");
  }
  // A download sends no Origin header, so the browser's own statement is what
  // keeps another site from starting one.
  if (req.headers.get("sec-fetch-site") === "cross-site") {
    throw new ForbiddenError("bad_origin", "Request origin not allowed");
  }
  if (!user.organizationId) {
    throw new ForbiddenError(
      "organization_required",
      "An organization is required",
    );
  }
  if (await hasPurgeStarted(user.organizationId)) return purgeStarted();
  return { userId: user.id, organizationId: user.organizationId };
}
