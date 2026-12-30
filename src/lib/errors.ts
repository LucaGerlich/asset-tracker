/**
 * Typed application errors.
 *
 * Use these instead of throwing plain Error with magic string messages.
 * Catch blocks can use `instanceof` instead of string matching:
 *
 *   } catch (error) {
 *     const denied = apiErrorResponse(error);
 *     if (denied) return denied;
 *     ...
 */

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { logger } from "@/lib/logger";
import type { GatedFeature } from "@/lib/entitlements-shared";

export type ForbiddenCode =
  | "org_locked"
  | "org_read_only"
  | "not_admin"
  | "not_super_admin"
  | "insufficient_permission"
  | "api_key_scope"
  | "request_permission"
  | "feature_not_entitled"
  | "limit_reached"
  | "organization_required"
  | "session_required"
  | "bad_origin";

export class AppError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
  }
}

/** 401: no valid session or API key */
export class UnauthorizedError extends AppError {
  readonly code = "unauthorized";

  constructor(message = "Unauthorized") {
    super(message, 401);
  }
}

/**
 * 403: authenticated but not allowed. The message keeps the historic
 * "Forbidden: " prefix so existing `message.startsWith("Forbidden")`
 * catch blocks keep mapping it to 403.
 */
export class ForbiddenError extends AppError {
  readonly code: ForbiddenCode;

  constructor(code: ForbiddenCode, message: string) {
    super(`Forbidden: ${message}`, 403);
    this.code = code;
  }

  /** Machine-readable fields added to the 403 body next to `error` and `code`. */
  responseFields(): Record<string, string | number | null> {
    return {};
  }
}

/**
 * 403: the organization's entitlements do not include this feature. The
 * message is neutral on purpose: it never names a plan or a price.
 */
export class EntitlementError extends ForbiddenError {
  readonly feature: GatedFeature;

  constructor(feature: GatedFeature) {
    super(
      "feature_not_entitled",
      "This feature is not available for your organization",
    );
    this.feature = feature;
  }

  override responseFields(): Record<string, string | number | null> {
    return { feature: this.feature };
  }
}

export type LimitResource = "assets" | "users";

/** 403: creating one more record would exceed the organization's limit. */
export class LimitError extends ForbiddenError {
  readonly resource: LimitResource;
  /** The limit that was hit; null means unlimited (never hit in practice). */
  readonly max: number | null;

  constructor(resource: LimitResource, max: number | null) {
    super(
      "limit_reached",
      `Your organization has reached its ${resource === "assets" ? "asset" : "user"} limit`,
    );
    this.resource = resource;
    this.max = max;
  }

  override responseFields(): Record<string, string | number | null> {
    return { resource: this.resource, max: this.max };
  }
}

/** 429: the same expensive work is already running. */
export class BusyError extends AppError {
  readonly code = "busy";

  constructor(message: string) {
    super(message, 429);
  }
}

/** 404 — Resource not found */
export class NotFoundError extends AppError {
  constructor(resource?: string, id?: string) {
    super(
      resource && id ? `${resource} with ID ${id} not found` : "Not found",
      404,
    );
  }
}

/** 422 — Validation failed */
export class ValidationError extends AppError {
  constructor(message = "Validation failed") {
    super(message, 422);
  }
}

/** 400: custom field values that cannot be saved, with a sentence per field. */
export class CustomFieldError extends AppError {
  /** By field id. */
  readonly fields: Record<string, string>;

  constructor(fields: Record<string, string>) {
    super(Object.values(fields).join(" "), 400);
    this.fields = fields;
  }
}

/** 429 — Rate limited */
export class RateLimitError extends AppError {
  constructor(message = "Too many requests") {
    super(message, 429);
  }
}

// Prisma codes for a value the database cannot accept: too long, wrong type,
// malformed id, out of range. P2002 and P2025 are deliberately absent: routes
// answer those themselves (409 / 404) after apiErrorResponse returns null.
const INVALID_INPUT_PRISMA_CODES = new Set([
  "P2000",
  "P2007",
  "P2019",
  "P2020",
  "P2023",
]);

// Postgres SQLSTATEs: 22P02 invalid text representation (malformed uuid or
// number), 22007 invalid datetime format, 22008 datetime field overflow,
// 22021 invalid byte sequence (a NUL character in text), 22P05 untranslatable
// character.
const INVALID_INPUT_SQLSTATES = new Set([
  "22P02",
  "22007",
  "22008",
  "22021",
  "22P05",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * SQLSTATE from a driver adapter error. @prisma/adapter-pg throws a
 * DriverAdapterError whose `cause.originalCode` is the Postgres code. Prisma
 * wraps most of them into a PrismaClientKnownRequestError (P2039, or P2010 for
 * raw queries) that keeps it at `meta.driverAdapterError.cause`.
 */
function driverAdapterSqlState(error: unknown): string | null {
  let cause: unknown;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const wrapped = error.meta?.driverAdapterError;
    cause = isRecord(wrapped) ? wrapped.cause : undefined;
  } else if (error instanceof Error && error.name === "DriverAdapterError") {
    cause = (error as { cause?: unknown }).cause;
  }
  if (!isRecord(cause)) return null;
  return typeof cause.originalCode === "string" ? cause.originalCode : null;
}

/**
 * Code of a database error that means "the client sent a value the database
 * cannot accept", or null. PrismaClientValidationError is deliberately not
 * included: it means a route built a malformed query, which is a server bug
 * that must stay a logged 500 and be fixed at the route.
 */
function invalidInputCode(error: unknown): string | null {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    INVALID_INPUT_PRISMA_CODES.has(error.code)
  ) {
    return error.code;
  }
  const sqlState = driverAdapterSqlState(error);
  return sqlState !== null && INVALID_INPUT_SQLSTATES.has(sqlState)
    ? sqlState
    : null;
}

/**
 * Map guard errors and malformed JSON request bodies (the SyntaxError that
 * `req.json()` throws) to a JSON response. Returns null for anything else, so
 * the caller keeps its own 404/409/500 handling:
 *
 *   } catch (error) {
 *     const denied = apiErrorResponse(error);
 *     if (denied) return denied;
 *     ...
 */
export function apiErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof ForbiddenError) {
    // Extra fields go first so they can never shadow `error` or `code`.
    return NextResponse.json(
      { ...error.responseFields(), error: error.message, code: error.code },
      { status: error.statusCode },
    );
  }
  if (error instanceof UnauthorizedError || error instanceof BusyError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.statusCode },
    );
  }
  if (error instanceof CustomFieldError) {
    return NextResponse.json(
      { error: error.message, fieldErrors: error.fields },
      { status: error.statusCode },
    );
  }
  // `req.json()` rejects with a SyntaxError for an empty or malformed body.
  // That is a client error, not a server fault. All engines mention "JSON".
  if (error instanceof SyntaxError && error.message.includes("JSON")) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  // A malformed id, date or number that reached the database is a client
  // error. It is logged at warn level; the message sent is fixed: Prisma's own text names tables and columns.
  const invalidCode = invalidInputCode(error);
  if (invalidCode !== null) {
    logger.warn("Rejected invalid input at the database", {
      code: invalidCode,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  return null;
}
