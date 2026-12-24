import prisma from "@/lib/prisma";
import type { CustomFieldChange } from "@/lib/audit-change";
import { headers } from "next/headers";
import { logger } from "@/lib/logger";
import { getClientIp } from "@/lib/client-ip";

interface AuditLogParams {
  userId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  details?: Record<string, unknown>;
  /** The organization of an entry without an author; an author brings theirs. */
  organizationId?: string | null;
  /** What the application does by itself: no author, no request. */
  system?: { organizationId: string };
}

interface GetAuditLogsOptions {
  limit?: number;
  userId?: string;
  entity?: string;
  action?: string;
}

interface AuditLogWhereInput {
  userId?: string;
  entity?: string;
  action?: string;
}

export const REDACTED = "[redacted]";

const SENSITIVE_KEY_PATTERN =
  /secret|password|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|licen[cs]e[-_]?key/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Return a copy of `value` in which everything under a sensitive key is
 * replaced by a placeholder, so secrets never reach the audit log. The whole
 * value is replaced, also when it is an object such as `{ from, to }`.
 */
export function redactSensitive<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item)) as T;
  }
  if (isPlainObject(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      copy[key] = isSensitiveKey(key) ? REDACTED : redactSensitive(item);
    }
    return copy as T;
  }
  return value;
}

const SYSTEM_CLIENT = { ipAddress: "system", userAgent: "system" };

/** Address and browser of the request the entry is written in. */
async function requestClient() {
  const headersList = await headers();
  return {
    ipAddress: getClientIp(headersList),
    // Truncated if too long
    userAgent: (headersList.get("user-agent") || "unknown").slice(0, 255),
  };
}

/**
 * Create an audit log entry
 */
export async function createAuditLog({
  userId,
  action,
  entity,
  entityId,
  details,
  organizationId,
  system,
}: AuditLogParams): Promise<void> {
  try {
    const author = system ? null : userId || null;
    const client = system ? SYSTEM_CLIENT : await requestClient();

    await prisma.audit_logs.create({
      data: {
        userId: author,
        organizationId: author
          ? null
          : (system?.organizationId ?? organizationId ?? null),
        action,
        entity,
        entityId: entityId || null,
        details: details ? JSON.stringify(redactSensitive(details)) : null,
        ...client,
      },
    });
  } catch (error) {
    // Log error but don't throw - audit logging shouldn't break the application
    logger.error("Failed to create audit log", { error });
  }
}

/**
 * Get recent audit logs
 */
export async function getAuditLogs({
  limit = 50,
  userId,
  entity,
  action,
}: GetAuditLogsOptions = {}) {
  const where: AuditLogWhereInput = {};

  if (userId) where.userId = userId;
  if (entity) where.entity = entity;
  if (action) where.action = action;

  return await prisma.audit_logs.findMany({
    where,
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      user: {
        select: {
          userid: true,
          username: true,
          firstname: true,
          lastname: true,
        },
      },
    },
  });
}

/**
 * Compute the diff between two objects, returning only the fields that changed.
 * Uses JSON.stringify for deep equality comparison.
 */
export function computeDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const diff: Record<string, { from: unknown; to: unknown }> = {};

  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);

  for (const key of allKeys) {
    const fromVal = before[key];
    const toVal = after[key];

    if (JSON.stringify(fromVal) !== JSON.stringify(toVal)) {
      diff[key] = { from: fromVal ?? null, to: toVal ?? null };
    }
  }

  return diff;
}

/**
 * The changes of a record together with those of its custom fields, each
 * listed under the field's name. `customFields` keeps the field ids, so the
 * change can be undone.
 */
export function diffWithCustomFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  customFields: CustomFieldChange[] = [],
) {
  const changes = computeDiff(before, after);
  if (customFields.length === 0) return { changes };
  const used = new Set<string>();
  const listed = customFields.map((field) => {
    // A field may be named like a column of the record, or like another field.
    const taken = field.name in after || field.name === "status";
    const base = taken ? `${field.name} (custom field)` : field.name;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base} (${n})`;
    used.add(key);
    return { ...field, key };
  });
  return {
    changes: {
      ...changes,
      ...Object.fromEntries(
        listed.map(({ key, from, to }) => [key, { from, to }]),
      ),
    },
    customFields: Object.fromEntries(
      listed.map(({ key, fieldId }) => [key, fieldId]),
    ),
  };
}

interface AuditLogWithDiffParams extends AuditLogParams {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  customFields?: CustomFieldChange[];
}

/**
 * Convert a Prisma model instance to a plain record for audit logging.
 * Avoids double type assertions (`as unknown as Record<string, unknown>`) at call sites.
 */
export function toRecord(obj: object): Record<string, unknown> {
  return obj as Record<string, unknown>;
}

/**
 * Create an audit log entry that includes a diff of changed fields.
 * The diff is stored in the `details` JSON field under the `changes` key.
 */
export async function createAuditLogWithDiff({
  before,
  after,
  customFields,
  details,
  ...rest
}: AuditLogWithDiffParams): Promise<void> {
  await createAuditLog({
    ...rest,
    details: {
      ...diffWithCustomFields(before, after, customFields),
      ...details,
    },
  });
}

/**
 * Common audit actions
 */
export const AUDIT_ACTIONS = {
  CREATE: "CREATE",
  UPDATE: "UPDATE",
  DELETE: "DELETE",
  LOGIN: "LOGIN",
  LOGOUT: "LOGOUT",
  LOGIN_FAILED: "LOGIN_FAILED",
  PASSWORD_CHANGE: "PASSWORD_CHANGE",
  ASSIGN: "ASSIGN",
  UNASSIGN: "UNASSIGN",
  REQUEST: "REQUEST",
  APPROVE: "APPROVE",
  REJECT: "REJECT",
  SECURITY_ALERT: "SECURITY_ALERT",
  EXPIRE: "EXPIRE",
  EXPORT: "EXPORT",
} as const;

/**
 * Common entity types
 */
export const AUDIT_ENTITIES = {
  USER: "user",
  ASSET: "asset",
  ACCESSORY: "accessory",
  LICENSE: "license",
  MANUFACTURER: "manufacturer",
  SUPPLIER: "supplier",
  LOCATION: "location",
  CONSUMABLE: "consumable",
  COMPONENT: "component",
  COMPONENT_CATEGORY: "component_category",
  ASSET_CATEGORY: "asset_category",
  ACCESSORY_CATEGORY: "accessory_category",
  CONSUMABLE_CATEGORY: "consumable_category",
  LICENCE_CATEGORY: "licence_category",
  MODEL: "model",
  STATUS_TYPE: "status_type",
  LICENCE_SEAT: "licence_seat",
  EULA_TEMPLATE: "eula_template",
  KIT: "kit",
  TICKET: "ticket",
  MAINTENANCE: "maintenance",
  AUDIT_CAMPAIGN: "audit_campaign",
  REPORT_SCHEDULE: "report_schedule",
  INTUNE_SYNC: "intune_sync",
  // Capitalised on purpose: it is the spelling existing audit rows already use.
  ORGANIZATION: "Organization",
  DEPRECIATION_SETTINGS: "depreciation_settings",
  TEAM_INVITATION: "team_invitation",
  SETTINGS: "settings",
  API_KEY: "api_key",
  GDPR: "gdpr",
} as const;
