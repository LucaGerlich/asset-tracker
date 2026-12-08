import { NextResponse } from "next/server";
import { getAuthUser, isAdminActor, rejectApiKey } from "@/lib/api-auth";
import { getAppOrigin } from "@/lib/app-origin";
import {
  renderHandoffPage,
  signHandoffToken,
} from "@/lib/control-plane/handoff";
import { getBillingOrigin } from "@/lib/csp";
import { isCloudMode } from "@/lib/deployment-mode";
import { apiErrorResponse, ForbiddenError } from "@/lib/errors";
import { logger } from "@/lib/logger";

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "strict-origin",
} as const;

function notFound(): NextResponse {
  return NextResponse.json(
    { error: "Not found", code: "not_found" },
    { status: 404 },
  );
}

/**
 * Starts "Manage billing": answers with a page that posts a short-lived signed
 * token to the control plane. Only a browser session of an admin may start it,
 * from the app's own origin.
 */
export async function POST(req: Request) {
  try {
    // Without a control plane (or a valid BILLING_URL) this route does not exist.
    const billingOrigin = isCloudMode() ? getBillingOrigin() : null;
    if (!billingOrigin) return notFound();

    // getAuthUser (not requireApiAuth) on purpose: admins of a read-only or
    // locked-out organization must still be able to reach billing and pay.
    const user = await getAuthUser();
    rejectApiKey(user);
    if (!isAdminActor(user)) {
      throw new ForbiddenError("not_admin", "Admin access required");
    }
    // Defence in depth next to the SameSite cookie: a missing Origin is refused too.
    if (req.headers.get("origin") !== getAppOrigin()) {
      throw new ForbiddenError("bad_origin", "Request origin not allowed");
    }
    if (!user.organizationId) {
      throw new ForbiddenError(
        "organization_required",
        "An organization is required",
      );
    }
    if (!user.id || !user.email) {
      throw new ForbiddenError(
        "not_admin",
        "An admin email address is required",
      );
    }

    const token = await signHandoffToken({
      userId: user.id,
      orgId: user.organizationId,
      email: user.email,
    });
    const html = renderHandoffPage({
      action: `${billingOrigin}/handoff`,
      token,
      nonce: req.headers.get("x-nonce"),
    });
    return new NextResponse(html, { status: 200, headers: HTML_HEADERS });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Billing handoff error", { error });
    return NextResponse.json(
      { error: "Failed to start the billing handoff", code: "internal_error" },
      { status: 500 },
    );
  }
}
