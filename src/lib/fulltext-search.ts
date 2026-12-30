import { qualifiedTable } from "@/lib/db-schema";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { capSearch } from "@/lib/pagination";

/** Upper bound for ids returned by one full-text lookup. */
export const FULLTEXT_RESULT_LIMIT = 1000;

/** Tables with a `search_vector` column, mapped to their primary-key column. */
const FULLTEXT_ID_COLUMNS = {
  asset: "assetid",
  accessories: "accessorieid",
  consumable: "consumableid",
  components: "id",
  licence: "licenceid",
  user: "userid",
} as const;

export type FullTextTable = keyof typeof FULLTEXT_ID_COLUMNS;

/**
 * Ids of the rows in `table` matching `search` through the tsvector index,
 * scoped to one organization and capped at FULLTEXT_RESULT_LIMIT.
 *
 * Table and column names come from the closed map above; the search text and
 * the organization id are bound parameters. Without the organization filter
 * another tenant's matches would fill the result list. A null/undefined
 * `organizationId` matches only org-less rows, like `scopeToOrganization`.
 *
 * `truncated` is true when more rows matched than the cap, so callers can tell
 * the user the list is incomplete instead of truncating silently.
 *
 * Resolves to null when the query fails (e.g. the migration adding
 * `search_vector` has not been applied). An empty `ids` list means nothing
 * matched. In both cases callers fall back to ILIKE.
 */
export interface FullTextResult {
  ids: string[];
  truncated: boolean;
}

/**
 * Turn user text into a `to_tsquery` string of prefix terms, e.g.
 * "mac book" -> "mac:* & book:*". Each whitespace-separated word keeps only
 * letters (any script), digits and hyphens; words with nothing left are
 * dropped. A hyphenated word such as "LAP-00" is kept whole: `to_tsquery`
 * expands it into the compound term plus its parts, all as prefixes, which is
 * how the `english` parser also indexes a tag like "LAP-0042".
 *
 * Returns null when no usable word remains. The result is only ever passed to
 * Postgres as a bound parameter.
 */
export function buildPrefixTsQuery(search: string): string | null {
  const terms = (capSearch(search) ?? "")
    .split(/\s+/)
    .map((word) =>
      word
        .replace(/[^\p{L}\p{M}\p{N}-]/gu, "")
        .replace(/-{2,}/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter((word) => word.length > 0)
    .map((word) => `${word}:*`);
  return terms.length > 0 ? terms.join(" & ") : null;
}

export async function searchIdsByFullText(
  table: FullTextTable,
  organizationId: string | null | undefined,
  search: string,
): Promise<FullTextResult | null> {
  const idColumn = FULLTEXT_ID_COLUMNS[table];
  const tsQuery = buildPrefixTsQuery(search);
  // Nothing searchable in the text: no match, so callers use their ILIKE path.
  if (!tsQuery) return { ids: [], truncated: false };
  const orgFilter = organizationId
    ? `"organizationId" = $2`
    : `"organizationId" IS NULL`;
  const params = organizationId ? [tsQuery, organizationId] : [tsQuery];

  try {
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, string>>>(
      `SELECT "${idColumn}" FROM ${qualifiedTable(table)} WHERE "search_vector" @@ to_tsquery('english', $1) AND ${orgFilter} LIMIT ${FULLTEXT_RESULT_LIMIT + 1}`,
      ...params,
    );
    // One extra row is requested only to learn whether the cap was exceeded.
    const truncated = rows.length > FULLTEXT_RESULT_LIMIT;
    return {
      ids: rows.slice(0, FULLTEXT_RESULT_LIMIT).map((row) => row[idColumn]),
      truncated,
    };
  } catch (error) {
    logger.warn("Full-text search failed, falling back to ILIKE", {
      table,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
