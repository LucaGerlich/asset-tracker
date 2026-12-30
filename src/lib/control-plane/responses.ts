// src/lib/control-plane/responses.ts
import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { purgeMessage } from "@/lib/organization-purge/errors";

/**
 * JSON bodies of the internal API. Every error is `{ error, code, ...extras }`.
 * None of them carries a stack trace or the message of an unexpected error.
 */
export function controlPlaneError(
  status: number,
  error: string,
  code: string,
  extras: Record<string, unknown> = {},
): NextResponse {
  return NextResponse.json({ error, code, ...extras }, { status });
}

export function invalidOrgId(): NextResponse {
  return controlPlaneError(400, "Invalid organization id", "invalid_id");
}

export function orgNotFound(): NextResponse {
  return controlPlaneError(404, "Organization not found", "org_not_found");
}

export function purgeStarted(): NextResponse {
  return controlPlaneError(409, purgeMessage("purge_started"), "purge_started");
}

export function validationFailed(error: ZodError): NextResponse {
  return controlPlaneError(400, "Validation failed", "validation_failed", {
    issues: error.issues,
  });
}

export function internalFailure(): NextResponse {
  return controlPlaneError(500, "Internal server error", "internal_error");
}

export type JsonBody =
  { ok: true; data: unknown } | { ok: false; response: NextResponse };

/**
 * Reads a JSON request body. Callers test `body.ok === false`: narrowing on a
 * bare boolean does not work with the repo's non-strict tsconfig.
 */
export async function readJsonBody(req: Request): Promise<JsonBody> {
  try {
    return { ok: true, data: await req.json() };
  } catch {
    return {
      ok: false,
      response: controlPlaneError(
        400,
        "Request body must be valid JSON",
        "invalid_json",
      ),
    };
  }
}
