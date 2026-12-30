import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn } }));

import prisma from "@/lib/prisma";
import {
  FULLTEXT_RESULT_LIMIT,
  buildPrefixTsQuery,
  searchIdsByFullText,
} from "../fulltext-search";

const mockPrisma = vi.mocked(prisma, true);
const SCHEMA = process.env.DB_SCHEMA || "assettool";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("searchIdsByFullText", () => {
  it("filters by organization, limits the result and parameterises input", async () => {
    mockPrisma.$queryRawUnsafe.mockResolvedValue([{ assetid: "a-1" }]);

    const result = await searchIdsByFullText("asset", "org-1", "red laptop");

    expect(result).toEqual({ ids: ["a-1"], truncated: false });
    const [sql, ...params] = mockPrisma.$queryRawUnsafe.mock.calls[0] as [
      string,
      ...unknown[],
    ];
    expect(sql).toContain(`FROM "${SCHEMA}"."asset"`);
    expect(sql).toContain("to_tsquery('english', $1)");
    expect(sql).toContain('"organizationId" = $2');
    // One extra row is requested to detect that the cap was hit.
    expect(sql).toContain(`LIMIT ${FULLTEXT_RESULT_LIMIT + 1}`);
    expect(FULLTEXT_RESULT_LIMIT).toBe(1000);
    // The user's text never reaches the SQL string.
    expect(sql).not.toContain("laptop");
    expect(params).toEqual(["red:* & laptop:*", "org-1"]);
  });

  it("matches org-less records only for an org-less caller", async () => {
    mockPrisma.$queryRawUnsafe.mockResolvedValue([]);

    await searchIdsByFullText("licence", null, "key");

    const [sql, ...params] = mockPrisma.$queryRawUnsafe.mock.calls[0] as [
      string,
      ...unknown[],
    ];
    expect(sql).toContain('"organizationId" IS NULL');
    expect(sql).not.toContain("$2");
    expect(params).toEqual(["key:*"]);
  });

  it("maps each table to its id column", async () => {
    mockPrisma.$queryRawUnsafe.mockResolvedValue([{ id: "c-1" }]);
    expect(await searchIdsByFullText("components", "org-1", "ram")).toEqual({
      ids: ["c-1"],
      truncated: false,
    });
    const [sql] = mockPrisma.$queryRawUnsafe.mock.calls[0] as [string];
    expect(sql).toContain(`SELECT "id" FROM "${SCHEMA}"."components"`);
  });

  it("flags truncation and drops the probe row when the cap is exceeded", async () => {
    const rows = Array.from({ length: FULLTEXT_RESULT_LIMIT + 1 }, (_, i) => ({
      assetid: `a-${i}`,
    }));
    mockPrisma.$queryRawUnsafe.mockResolvedValue(rows);

    const result = await searchIdsByFullText("asset", "org-1", "laptop");

    expect(result?.truncated).toBe(true);
    expect(result?.ids).toHaveLength(FULLTEXT_RESULT_LIMIT);
  });

  it("does not flag a result that exactly fills the cap", async () => {
    const rows = Array.from({ length: FULLTEXT_RESULT_LIMIT }, (_, i) => ({
      assetid: `a-${i}`,
    }));
    mockPrisma.$queryRawUnsafe.mockResolvedValue(rows);

    const result = await searchIdsByFullText("asset", "org-1", "laptop");

    expect(result?.truncated).toBe(false);
  });

  it("returns null when the query fails so callers can fall back", async () => {
    mockPrisma.$queryRawUnsafe.mockRejectedValue(new Error("no such column"));
    expect(await searchIdsByFullText("user", "org-1", "bob")).toBeNull();
  });

  it("logs the failure at warn level before falling back", async () => {
    mockPrisma.$queryRawUnsafe.mockRejectedValue(new Error("no such column"));
    await searchIdsByFullText("user", "org-1", "bob");
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ table: "user", error: "no such column" }),
    );
  });
});

describe("buildPrefixTsQuery", () => {
  it("caps the number of words and the text length", () => {
    const many = Array.from({ length: 50 }, (_, i) => `w${i}`).join(" ");
    expect(buildPrefixTsQuery(many)?.split(" & ")).toHaveLength(10);
    const long = "a".repeat(5000);
    expect(buildPrefixTsQuery(long)).toBe(`${"a".repeat(200)}:*`);
  });

  it("turns a tag into prefix terms and keeps the hyphen", () => {
    expect(buildPrefixTsQuery("LAP-00")).toBe("LAP-00:*");
    expect(buildPrefixTsQuery("lap")).toBe("lap:*");
  });

  it("joins several words with &", () => {
    expect(buildPrefixTsQuery("mac book")).toBe("mac:* & book:*");
    expect(buildPrefixTsQuery("  mac \t book\n")).toBe("mac:* & book:*");
  });

  it("returns null when only special characters remain", () => {
    expect(buildPrefixTsQuery("'&|!:*()")).toBeNull();
    expect(buildPrefixTsQuery("   ")).toBeNull();
    expect(buildPrefixTsQuery("--- -")).toBeNull();
  });

  it("strips tsquery operators from words that also have letters", () => {
    expect(buildPrefixTsQuery("a&b | c:*")).toBe("ab:* & c:*");
    expect(buildPrefixTsQuery("o'brien (x)")).toBe("obrien:* & x:*");
  });

  it("trims and collapses hyphens", () => {
    expect(buildPrefixTsQuery("-lap--00-")).toBe("lap-00:*");
  });

  it("keeps Unicode letters", () => {
    expect(buildPrefixTsQuery("Müller")).toBe("Müller:*");
    expect(buildPrefixTsQuery("Łukasz 東京")).toBe("Łukasz:* & 東京:*");
  });
});

describe("searchIdsByFullText query text", () => {
  it("passes the built query as the only text parameter", async () => {
    mockPrisma.$queryRawUnsafe.mockResolvedValue([]);

    await searchIdsByFullText("asset", "org-1", "LAP-00'; DROP TABLE asset;--");

    const [sql, ...params] = mockPrisma.$queryRawUnsafe.mock.calls[0] as [
      string,
      ...unknown[],
    ];
    expect(sql).not.toContain("DROP");
    expect(sql).not.toContain("LAP-00");
    expect(params[0]).toBe("LAP-00:* & DROP:* & TABLE:* & asset:*");
  });

  it("skips the database when the text has no usable word", async () => {
    const result = await searchIdsByFullText("asset", "org-1", "'&|!:*()");
    expect(result).toEqual({ ids: [], truncated: false });
    expect(mockPrisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});
