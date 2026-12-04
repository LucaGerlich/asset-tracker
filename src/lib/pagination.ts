export interface PaginationParams {
  page: number;
  pageSize: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  search?: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  /** Present (true) when a capped full-text search left matches out. */
  truncated?: boolean;
}

/** Longest search text and word count that reach a query. */
export const SEARCH_MAX_LENGTH = 200;
export const SEARCH_MAX_WORDS = 10;

/**
 * Cap the search text before any query is built from it: at most
 * SEARCH_MAX_LENGTH characters and SEARCH_MAX_WORDS words.
 */
export function capSearch(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const words = raw.slice(0, SEARCH_MAX_LENGTH).trim().split(/\s+/);
  const capped = words.slice(0, SEARCH_MAX_WORDS).join(" ");
  return capped.length > 0 ? capped : undefined;
}

/**
 * Parse pagination-related query parameters from a URLSearchParams object.
 * Defaults: page=1, pageSize=25, sortOrder="asc".
 * pageSize is clamped between 1 and 100. page is clamped to >= 1.
 */
export function parsePaginationParams(
  searchParams: URLSearchParams,
): PaginationParams {
  let page = parseInt(searchParams.get("page") ?? "1", 10);
  if (isNaN(page) || page < 1) page = 1;

  let pageSize = parseInt(searchParams.get("pageSize") ?? "25", 10);
  if (isNaN(pageSize) || pageSize < 1) pageSize = 1;
  if (pageSize > 100) pageSize = 100;

  const sortBy = searchParams.get("sortBy") ?? undefined;

  const rawSortOrder = searchParams.get("sortOrder");
  const sortOrder: "asc" | "desc" = rawSortOrder === "desc" ? "desc" : "asc";

  const search = capSearch(searchParams.get("search"));

  return { page, pageSize, sortBy, sortOrder, search };
}

export type SortDirection = "asc" | "desc";
export type OrderByEntry = Record<string, SortDirection>;

/**
 * Append the model's id as the last sort key. Rows with equal sort values
 * would otherwise come back in an undefined order, so consecutive pages could
 * repeat or skip rows. Accepts a single entry, a list, or nothing.
 */
export function withIdTiebreaker(
  orderBy: OrderByEntry | OrderByEntry[] | undefined,
  idField: string,
): OrderByEntry[] {
  const entries = orderBy ? (Array.isArray(orderBy) ? orderBy : [orderBy]) : [];
  if (entries.some((entry) => idField in entry)) return entries;
  return [...entries, { [idField]: "asc" }];
}

/**
 * Build Prisma query args (skip, take, orderBy) from pagination params.
 * Only allows sorting by fields listed in `allowedSortFields` to prevent
 * injection of arbitrary field names.
 *
 * `idField` is the model's unique id column. It is always the last `orderBy`
 * entry so that paging is stable. `defaultOrder` applies when no valid sort
 * was requested.
 */
export function buildPrismaArgs(
  params: PaginationParams,
  allowedSortFields: string[],
  idField: string,
  defaultOrder?: OrderByEntry | OrderByEntry[],
): { skip: number; take: number; orderBy: OrderByEntry[] } {
  const skip = (params.page - 1) * params.pageSize;
  const take = params.pageSize;

  const requested =
    params.sortBy && allowedSortFields.includes(params.sortBy)
      ? { [params.sortBy]: params.sortOrder ?? "asc" }
      : defaultOrder;

  return { skip, take, orderBy: withIdTiebreaker(requested, idField) };
}

/**
 * Build a standardised paginated response envelope.
 */
export function buildPaginatedResponse<T>(
  data: T[],
  total: number,
  params: PaginationParams,
  extra: { truncated?: boolean } = {},
): PaginatedResponse<T> {
  return {
    data,
    total,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.ceil(total / params.pageSize),
    ...(extra.truncated ? { truncated: true } : {}),
  };
}
