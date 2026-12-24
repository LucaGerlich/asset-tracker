import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import {
  hasEffectivePermission,
  requireApiAuth,
  requireEffectivePermission,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";
import { isGuid } from "@/lib/validation";
import { canViewLicenceKey, presentLicenceRow } from "@/lib/licence-key";
import {
  RESTRICTED_SEARCH_FIELDS,
  SEARCHABLE_FIELDS,
  ENTITY_ID_FIELD,
  SEARCH_VIEW_PERMISSION,
  type SearchableEntity,
  type SearchableField,
  type SearchFilter,
  type FilterOperator,
} from "@/lib/search-fields";

const VALID_ENTITIES: SearchableEntity[] = [
  "asset",
  "accessory",
  "consumable",
  "licence",
  "component",
];

// Shape of one parsed filter. Scalar values are accepted as the client may
// send numbers or booleans; they are handled as text from here on.
const filterSchema = z.object({
  field: z
    .union([z.string(), z.number()])
    .transform((field) => String(field))
    .pipe(z.string().min(1)),
  op: z.string().min(1),
  value: z
    .union([z.string(), z.number(), z.boolean()])
    .transform((value) => String(value)),
  isCustom: z.boolean().optional(),
});
const filtersSchema = z.array(filterSchema);

const VALID_OPS: FilterOperator[] = [
  "eq",
  "neq",
  "gt",
  "lt",
  "gte",
  "lte",
  "contains",
];

type FieldType = SearchableField["type"];

/**
 * The UTC day of a date value, as [start, start of the next day). Both have to
 * lie in the years the database takes, 1 to 9999.
 */
function utcDay(rawValue: string): [Date, Date] | undefined {
  const start = new Date(rawValue);
  start.setUTCHours(0, 0, 0, 0);
  const next = new Date(start);
  next.setUTCDate(next.getUTCDate() + 1);
  // An unreadable value has the year NaN, which fails both comparisons.
  const inRange = start.getUTCFullYear() >= 1 && next.getUTCFullYear() <= 9999;
  return inRange ? [start, next] : undefined;
}

/** The where clause of one filter on a standard field. */
function buildClause(
  field: string,
  fieldType: FieldType,
  op: FilterOperator,
  rawValue: string,
): Record<string, unknown> | undefined {
  const on = (condition: unknown) => ({ [field]: condition });

  if (fieldType === "number") {
    const num = parseFloat(rawValue);
    // Larger values, Infinity included, do not fit a number column.
    if (!(Math.abs(num) <= Number.MAX_SAFE_INTEGER)) return undefined;
    if (op === "eq" || op === "contains") return on(num);
    return on(op === "neq" ? { not: num } : { [op]: num });
  }

  if (fieldType === "date") {
    const day = utcDay(rawValue);
    if (!day) return undefined;
    const [start, next] = day;
    switch (op) {
      case "eq":
      case "contains":
        return on({ gte: start, lt: next });
      case "neq":
        return { OR: [on({ lt: start }), on({ gte: next })] };
      case "gt":
        return on({ gte: next });
      case "gte":
        return on({ gte: start });
      case "lt":
        return on({ lt: start });
      case "lte":
        return on({ lt: next });
    }
  }

  if (op === "eq") return on(rawValue);
  if (op === "neq") return on({ not: rawValue });
  if (op === "contains") {
    return on({ contains: rawValue, mode: "insensitive" });
  }
  return on({ [op]: rawValue });
}

/** A stored number or date as a comparable number; undefined when it is none. */
function comparable(
  fieldType: "number" | "date",
  value: string,
): number | undefined {
  const result =
    fieldType === "number"
      ? parseFloat(value)
      : (utcDay(value)?.[0].getTime() ?? NaN);
  return isNaN(result) ? undefined : result;
}

const COMPARE: Record<FilterOperator, (a: number, b: number) => boolean> = {
  eq: (a, b) => a === b,
  contains: (a, b) => a === b,
  neq: (a, b) => a !== b,
  gt: (a, b) => a > b,
  gte: (a, b) => a >= b,
  lt: (a, b) => a < b,
  lte: (a, b) => a <= b,
};

/**
 * The ids of the records whose value of one custom field matches. Values are
 * stored as text, so numbers and dates are compared here and not as text.
 */
async function customFieldMatches(
  fieldId: string,
  fieldType: string,
  { op, value }: SearchFilter,
): Promise<string[]> {
  if (fieldType !== "number" && fieldType !== "date") {
    const condition =
      op === "eq"
        ? value
        : op === "neq"
          ? { not: value }
          : op === "contains"
            ? { contains: value, mode: "insensitive" as const }
            : { [op]: value };
    const rows = await prisma.custom_field_values.findMany({
      where: { fieldId, value: condition },
      select: { entityId: true },
    });
    return rows.map((row) => row.entityId);
  }

  const wanted = comparable(fieldType, value);
  if (wanted === undefined) return [];
  const rows = await prisma.custom_field_values.findMany({
    where: { fieldId },
    select: { entityId: true, value: true },
  });
  return rows
    .filter((row) => {
      const stored = comparable(fieldType, row.value ?? "");
      return stored !== undefined && COMPARE[op](stored, wanted);
    })
    .map((row) => row.entityId);
}

/**
 * Look up the field type from SEARCHABLE_FIELDS for a standard field.
 */
function getFieldType(
  entity: SearchableEntity,
  fieldKey: string,
): FieldType | null {
  const fields = SEARCHABLE_FIELDS[entity];
  const found = fields.find((f) => f.key === fieldKey);
  return found ? found.type : null;
}

/**
 * Get the Prisma model delegate for a given entity.
 */
function getPrismaDelegate(entity: SearchableEntity) {
  switch (entity) {
    case "asset":
      return prisma.asset;
    case "accessory":
      return prisma.accessories;
    case "consumable":
      return prisma.consumable;
    case "licence":
      return prisma.licence;
    case "component":
      return prisma.component;
  }
}

/**
 * The types of those requested custom fields that are definitions of the
 * organization, by id. A user without an organization owns none: the lookup is
 * skipped so an undefined organizationId can never reach Prisma, where it would
 * drop the filter and match every org.
 */
async function getOrgCustomFields(
  orgId: string | undefined,
  entityType: SearchableEntity,
  requestedFieldIds: unknown[],
): Promise<Map<string, string>> {
  if (!orgId) return new Map();
  const wellFormed = requestedFieldIds.filter(isGuid);
  if (wellFormed.length === 0) return new Map();

  const definitions = await prisma.custom_field_definitions.findMany({
    where: { id: { in: wellFormed }, organizationId: orgId, entityType },
    select: { id: true, fieldType: true },
  });
  return new Map(definitions.map((d) => [d.id, d.fieldType]));
}

// GET /api/search/advanced?entity=asset&filters=[...]&page=1&pageSize=25
export async function GET(req: NextRequest) {
  try {
    const user = await requireApiAuth();
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    const entityParam = searchParams.get("entity");
    if (
      !entityParam ||
      !VALID_ENTITIES.includes(entityParam as SearchableEntity)
    ) {
      return NextResponse.json(
        {
          error: `Invalid entity. Must be one of: ${VALID_ENTITIES.join(", ")}`,
        },
        { status: 400 },
      );
    }
    const entity = entityParam as SearchableEntity;
    await requireEffectivePermission(user, SEARCH_VIEW_PERMISSION[entity]);

    const filtersParam = searchParams.get("filters");
    let filters: unknown = [];
    if (filtersParam) {
      try {
        filters = JSON.parse(filtersParam);
      } catch {
        return NextResponse.json(
          { error: "Invalid filters JSON" },
          { status: 400 },
        );
      }
    }

    if (!Array.isArray(filters)) {
      return NextResponse.json(
        { error: "Filters must be an array" },
        { status: 400 },
      );
    }

    const parsedFilters = filtersSchema.safeParse(filters);
    if (!parsedFilters.success) {
      return NextResponse.json(
        { error: "Each filter must have field, op, and value" },
        { status: 400 },
      );
    }
    const validFilters: SearchFilter[] = parsedFilters.data as SearchFilter[];
    for (const f of validFilters) {
      if (!VALID_OPS.includes(f.op)) {
        return NextResponse.json(
          {
            error: `Invalid operator "${f.op}". Must be one of: ${VALID_OPS.join(", ")}`,
          },
          { status: 400 },
        );
      }
    }

    // Restricted fields are neither filtered on nor returned without the right.
    const closedFields: string[] = [];
    for (const [field, permissions] of Object.entries(
      RESTRICTED_SEARCH_FIELDS,
    )) {
      if (!getFieldType(entity, field)) continue;
      const allowed = await Promise.all(
        permissions.map((p) => hasEffectivePermission(user, p)),
      );
      if (allowed.includes(true)) continue;
      closedFields.push(field);
      if (validFilters.some((f) => !f.isCustom && f.field === field)) {
        await requireEffectivePermission(user, ...permissions);
      }
    }

    // Separate standard and custom field filters
    const standardFilters = validFilters.filter((f) => !f.isCustom);
    const customFilters = validFilters.filter((f) => f.isCustom);

    const where: Record<string, unknown> = scopeToOrganization({}, orgId);
    // Every filter is its own clause, so two on one field both apply.
    const clauses: Record<string, unknown>[] = [];

    for (const f of standardFilters) {
      const fieldType = getFieldType(entity, f.field);
      if (!fieldType) {
        return NextResponse.json(
          {
            error: `Unknown field "${f.field}" for entity "${entity}"`,
          },
          { status: 400 },
        );
      }
      const clause = buildClause(f.field, fieldType, f.op, f.value);
      if (!clause) {
        return NextResponse.json(
          {
            error: `Invalid value "${f.value}" for field "${f.field}"`,
          },
          { status: 400 },
        );
      }
      clauses.push(clause);
    }
    if (clauses.length > 0) where.AND = clauses;

    if (customFilters.length > 0) {
      const idField = ENTITY_ID_FIELD[entity];
      let matchingEntityIds: string[] | null = null;

      // Only the organization's own definitions may be searched. A filter on
      // any other field matches nothing, and its values are never read.
      const fieldTypes = await getOrgCustomFields(
        orgId,
        entity,
        customFilters.map((f) => f.field),
      );

      for (const f of customFilters) {
        const fieldType = fieldTypes.get(f.field);
        if (fieldType === undefined) {
          matchingEntityIds = [];
          break;
        }

        const ids = await customFieldMatches(f.field, fieldType, f);
        if (matchingEntityIds === null) {
          matchingEntityIds = ids;
        } else {
          // Intersect with previous filter results
          const idSet = new Set(ids);
          matchingEntityIds = matchingEntityIds.filter((id) => idSet.has(id));
        }
      }

      // Apply the custom field constraint to the main query
      where[idField] = {
        in: matchingEntityIds ?? [],
      };
    }

    // Pagination
    const delegate = getPrismaDelegate(entity) as {
      findMany: (args: Record<string, unknown>) => Promise<unknown[]>;
      count: (args: Record<string, unknown>) => Promise<number>;
    };

    const page = parseInt(searchParams.get("page") ?? "1", 10);
    const pageSize = Math.min(
      Math.max(parseInt(searchParams.get("pageSize") ?? "25", 10), 1),
      100,
    );
    const skip = (Math.max(page, 1) - 1) * pageSize;

    const [results, total] = await Promise.all([
      delegate.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [
          {
            [ENTITY_ID_FIELD[entity] === "id" ? "createdAt" : "creation_date"]:
              "desc" as const,
          },
          { [ENTITY_ID_FIELD[entity]]: "asc" as const },
        ],
      }),
      delegate.count({ where }),
    ]);

    // Licence keys are stored encrypted; show them only to licence editors.
    const presented =
      entity === "licence"
        ? (results as { licencekey: string | null }[]).map((row) =>
            presentLicenceRow(row, orgCtx ? canViewLicenceKey(orgCtx) : false),
          )
        : results;

    const visible = (presented as Record<string, unknown>[]).map((row) =>
      Object.fromEntries(
        Object.entries(row).filter(([key]) => !closedFields.includes(key)),
      ),
    );

    return NextResponse.json(
      buildPaginatedResponse(
        visible,
        total,
        parsePaginationParams(searchParams),
      ),
      { status: 200 },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/search/advanced error", { error });
    return NextResponse.json(
      { error: "Advanced search failed" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
