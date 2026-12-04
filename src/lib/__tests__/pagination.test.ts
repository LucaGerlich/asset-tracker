import { describe, it, expect } from "vitest";
import {
  parsePaginationParams,
  buildPrismaArgs,
  withIdTiebreaker,
  buildPaginatedResponse,
} from "@/lib/pagination";

function params(entries: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams(entries);
}

describe("parsePaginationParams", () => {
  it("returns defaults when no params are provided", () => {
    const result = parsePaginationParams(params());
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(25);
    expect(result.sortOrder).toBe("asc");
  });

  it("parses a valid page number", () => {
    expect(parsePaginationParams(params({ page: "3" })).page).toBe(3);
  });

  it("defaults page to 1 when value is 0", () => {
    expect(parsePaginationParams(params({ page: "0" })).page).toBe(1);
  });

  it("defaults page to 1 when value is negative", () => {
    expect(parsePaginationParams(params({ page: "-5" })).page).toBe(1);
  });

  it("defaults page to 1 when value is NaN", () => {
    expect(parsePaginationParams(params({ page: "abc" })).page).toBe(1);
  });

  it("parses valid pageSize", () => {
    expect(parsePaginationParams(params({ pageSize: "50" })).pageSize).toBe(50);
  });

  it("clamps pageSize to 1 when value is 0", () => {
    expect(
      parsePaginationParams(params({ pageSize: "0" })).pageSize,
    ).toBeGreaterThanOrEqual(1);
  });

  it("clamps pageSize to 100 when value exceeds maximum", () => {
    expect(
      parsePaginationParams(params({ pageSize: "999" })).pageSize,
    ).toBeLessThanOrEqual(100);
  });

  it("allows pageSize at boundaries", () => {
    expect(parsePaginationParams(params({ pageSize: "1" })).pageSize).toBe(1);
    expect(parsePaginationParams(params({ pageSize: "100" })).pageSize).toBe(
      100,
    );
  });

  it("caps the search text at 200 characters and 10 words", () => {
    const words = Array.from({ length: 30 }, (_, i) => `w${i}`).join(" ");
    expect(
      parsePaginationParams(params({ search: words })).search?.split(" "),
    ).toHaveLength(10);
    expect(
      parsePaginationParams(params({ search: "x".repeat(900) })).search,
    ).toHaveLength(200);
    expect(
      parsePaginationParams(params({ search: "   " })).search,
    ).toBeUndefined();
  });

  it("parses sortBy, sortOrder, and search", () => {
    const result = parsePaginationParams(
      params({ sortBy: "name", sortOrder: "desc", search: "macbook" }),
    );
    expect(result.sortBy).toBe("name");
    expect(result.sortOrder).toBe("desc");
    expect(result.search).toBe("macbook");
  });

  it("defaults sortOrder to asc for unrecognized values", () => {
    expect(
      parsePaginationParams(params({ sortOrder: "random" })).sortOrder,
    ).toBe("asc");
  });
});

describe("buildPrismaArgs", () => {
  const allowedFields = ["name", "createdAt", "updatedAt"];
  const build = (
    params: Parameters<typeof buildPrismaArgs>[0],
    defaultOrder?: Parameters<typeof buildPrismaArgs>[3],
  ) => buildPrismaArgs(params, allowedFields, "id", defaultOrder);

  it("calculates correct skip and take for page 1", () => {
    const result = build({ page: 1, pageSize: 25 });
    expect(result.skip).toBe(0);
    expect(result.take).toBe(25);
  });

  it("calculates correct skip for page 3 with pageSize 10", () => {
    const result = build({ page: 3, pageSize: 10 });
    expect(result.skip).toBe(20);
    expect(result.take).toBe(10);
  });

  it("ends the sort with the id field", () => {
    const result = build({
      page: 1,
      pageSize: 10,
      sortBy: "name",
      sortOrder: "desc",
    });
    expect(result.orderBy).toEqual([{ name: "desc" }, { id: "asc" }]);
  });

  it("uses the id as default order when no sort is given", () => {
    expect(build({ page: 1, pageSize: 10 }).orderBy).toEqual([{ id: "asc" }]);
  });

  it("ignores a sort field that is not allowed", () => {
    const result = build({
      page: 1,
      pageSize: 10,
      sortBy: "malicious_field",
      sortOrder: "asc",
    });
    expect(result.orderBy).toEqual([{ id: "asc" }]);
  });

  it("applies the default order before the id", () => {
    const result = build({ page: 1, pageSize: 10 }, { createdAt: "desc" });
    expect(result.orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }]);
  });

  it("does not repeat the id when sorting by it", () => {
    const result = buildPrismaArgs(
      { page: 1, pageSize: 10, sortBy: "id", sortOrder: "desc" },
      ["id"],
      "id",
    );
    expect(result.orderBy).toEqual([{ id: "desc" }]);
  });

  it("uses the model's own id field name", () => {
    const result = buildPrismaArgs({ page: 1, pageSize: 10 }, [], "assetid");
    expect(result.orderBy).toEqual([{ assetid: "asc" }]);
  });
});

describe("stable paging", () => {
  type Row = { id: string; name: string };
  // Rows with many equal sort values, stored in a scrambled order.
  const rows: Row[] = ["e", "b", "h", "a", "g", "c", "f", "d", "i", "j"].map(
    (id, i) => ({ id, name: i % 2 === 0 ? "same" : "other" }),
  );

  // In-memory stand-in for the database: sorts by the orderBy list, and leaves
  // equal rows in a different (reversed) order on every call, like a database
  // that has no tie-break.
  function query(
    args: ReturnType<typeof buildPrismaArgs>,
    call: number,
  ): Row[] {
    const source = call % 2 === 0 ? rows : [...rows].reverse();
    const sorted = [...source].sort((a, b) => {
      for (const entry of args.orderBy) {
        const [[field, dir]] = Object.entries(entry);
        const left = a[field as keyof Row];
        const right = b[field as keyof Row];
        if (left === right) continue;
        return (left < right ? -1 : 1) * (dir === "desc" ? -1 : 1);
      }
      return 0;
    });
    return sorted.slice(args.skip, args.skip + args.take);
  }

  it("neither repeats nor skips a row across consecutive pages", () => {
    const seen: string[] = [];
    for (let page = 1; page <= 4; page++) {
      const args = buildPrismaArgs(
        { page, pageSize: 3, sortBy: "name", sortOrder: "asc" },
        ["name"],
        "id",
      );
      seen.push(...query(args, page).map((r) => r.id));
    }
    expect(seen).toHaveLength(rows.length);
    expect(new Set(seen).size).toBe(rows.length);
  });
});

describe("withIdTiebreaker", () => {
  it("accepts a single entry, a list or nothing", () => {
    expect(withIdTiebreaker({ a: "asc" }, "id")).toEqual([
      { a: "asc" },
      { id: "asc" },
    ]);
    expect(withIdTiebreaker([{ a: "desc" }], "id")).toEqual([
      { a: "desc" },
      { id: "asc" },
    ]);
    expect(withIdTiebreaker(undefined, "id")).toEqual([{ id: "asc" }]);
  });
});

describe("buildPaginatedResponse", () => {
  it("builds correct envelope", () => {
    const data = [{ id: 1 }, { id: 2 }];
    const result = buildPaginatedResponse(data, 50, {
      page: 1,
      pageSize: 25,
    });
    expect(result.total).toBe(50);
    expect(result.totalPages).toBe(2);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(25);
    expect(result.data).toEqual(data);
  });

  it("adds truncated only when the search hit its cap", () => {
    const base = { page: 1, pageSize: 25 };
    expect(buildPaginatedResponse([], 0, base)).not.toHaveProperty("truncated");
    expect(
      buildPaginatedResponse([], 0, base, { truncated: false }),
    ).not.toHaveProperty("truncated");
    expect(
      buildPaginatedResponse([], 0, base, { truncated: true }).truncated,
    ).toBe(true);
  });

  it("handles zero total", () => {
    const result = buildPaginatedResponse([], 0, { page: 1, pageSize: 25 });
    expect(result.totalPages).toBe(0);
    expect(result.data).toEqual([]);
  });

  it("handles non-even division (rounds up)", () => {
    const result = buildPaginatedResponse([{ id: 1 }], 26, {
      page: 1,
      pageSize: 25,
    });
    expect(result.totalPages).toBe(2);
  });

  it("calculates totalPages as 1 when total equals pageSize", () => {
    const result = buildPaginatedResponse([{ id: 1 }], 10, {
      page: 1,
      pageSize: 10,
    });
    expect(result.totalPages).toBe(1);
  });

  it("handles pageSize of 1", () => {
    const result = buildPaginatedResponse([{ id: 1 }], 7, {
      page: 4,
      pageSize: 1,
    });
    expect(result.totalPages).toBe(7);
  });
});
