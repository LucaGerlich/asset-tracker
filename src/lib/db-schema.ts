/**
 * Table names for raw SQL.
 *
 * The generated client qualifies its tables with the schema that
 * prisma/set-schema.mjs wrote into schema.prisma, but the pg adapter sets no
 * search_path. Raw SQL therefore has to name the schema itself: a hardcoded
 * one breaks every deployment with another DB_SCHEMA.
 */

const SCHEMA = process.env.DB_SCHEMA || "assettool";
if (!/^[a-zA-Z0-9_]+$/.test(SCHEMA)) {
  throw new Error(
    `Invalid DB_SCHEMA: "${SCHEMA}". Only alphanumeric and underscores allowed.`,
  );
}

/** `"schema"."table"`. The table comes from the code, never from input. */
export function qualifiedTable(table: string): string {
  return `"${SCHEMA}"."${table}"`;
}
