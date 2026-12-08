import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn } }));
import {
  EntitlementError,
  ForbiddenError,
  LimitError,
  UnauthorizedError,
  apiErrorResponse,
} from "@/lib/errors";

describe("typed auth errors", () => {
  it("ForbiddenError keeps the 'Forbidden: ' prefix and carries a code", () => {
    const err = new ForbiddenError("org_locked", "Organization suspended");
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("Forbidden: Organization suspended");
    expect(err.code).toBe("org_locked");
    expect(err.statusCode).toBe(403);
  });

  it("UnauthorizedError defaults to 'Unauthorized'", () => {
    const err = new UnauthorizedError();
    expect(err.message).toBe("Unauthorized");
    expect(err.statusCode).toBe(401);
  });
});

describe("EntitlementError", () => {
  it("is a ForbiddenError with the feature and a neutral message", () => {
    const err = new EntitlementError("procurement");
    expect(err).toBeInstanceOf(ForbiddenError);
    expect(err.name).toBe("EntitlementError");
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe("feature_not_entitled");
    expect(err.feature).toBe("procurement");
    expect(err.message).toBe(
      "Forbidden: This feature is not available for your organization",
    );
    expect(err.message).not.toMatch(
      /plan|price|upgrade|professional|enterprise|starter/i,
    );
  });

  it("exposes the feature as a response field", () => {
    expect(new EntitlementError("scim").responseFields()).toEqual({
      feature: "scim",
    });
  });
});

describe("LimitError", () => {
  it("is a ForbiddenError for the asset limit", () => {
    const err = new LimitError("assets", 100);
    expect(err).toBeInstanceOf(ForbiddenError);
    expect(err.name).toBe("LimitError");
    expect(err.code).toBe("limit_reached");
    expect(err.resource).toBe("assets");
    expect(err.max).toBe(100);
    expect(err.message).toBe(
      "Forbidden: Your organization has reached its asset limit",
    );
  });

  it("words the user limit separately and never names a plan", () => {
    const err = new LimitError("users", 3);
    expect(err.message).toBe(
      "Forbidden: Your organization has reached its user limit",
    );
    expect(err.message).not.toMatch(/plan|price|upgrade/i);
  });

  it("exposes resource and max as response fields", () => {
    expect(new LimitError("users", 3).responseFields()).toEqual({
      resource: "users",
      max: 3,
    });
    expect(new LimitError("assets", null).responseFields()).toEqual({
      resource: "assets",
      max: null,
    });
  });
});

describe("apiErrorResponse typed denials", () => {
  it("adds no extra fields for a plain ForbiddenError", () => {
    expect(
      new ForbiddenError(
        "org_locked",
        "Organization suspended",
      ).responseFields(),
    ).toEqual({});
  });

  it("maps the new forbidden codes without extra fields", async () => {
    for (const code of [
      "organization_required",
      "session_required",
      "bad_origin",
    ] as const) {
      const res = apiErrorResponse(new ForbiddenError(code, "Denied"));
      expect(res?.status).toBe(403);
      await expect(res?.json()).resolves.toEqual({
        error: "Forbidden: Denied",
        code,
      });
    }
  });

  it("maps EntitlementError to 403 with the feature", async () => {
    const res = apiErrorResponse(new EntitlementError("tco_dashboard"));
    expect(res?.status).toBe(403);
    await expect(res?.json()).resolves.toEqual({
      error: "Forbidden: This feature is not available for your organization",
      code: "feature_not_entitled",
      feature: "tco_dashboard",
    });
  });

  it("maps LimitError to 403 with resource and max", async () => {
    const res = apiErrorResponse(new LimitError("assets", 100));
    expect(res?.status).toBe(403);
    await expect(res?.json()).resolves.toEqual({
      error: "Forbidden: Your organization has reached its asset limit",
      code: "limit_reached",
      resource: "assets",
      max: 100,
    });
  });

  it("keeps max in the body when the limit is null", async () => {
    const res = apiErrorResponse(new LimitError("users", null));
    await expect(res?.json()).resolves.toMatchObject({
      resource: "users",
      max: null,
    });
  });
});

describe("apiErrorResponse", () => {
  it("maps ForbiddenError to 403 with error and code", async () => {
    const res = apiErrorResponse(
      new ForbiddenError("org_read_only", "Organization is in read-only mode"),
    );
    expect(res?.status).toBe(403);
    await expect(res?.json()).resolves.toEqual({
      error: "Forbidden: Organization is in read-only mode",
      code: "org_read_only",
    });
  });

  it("maps UnauthorizedError to 401", async () => {
    const res = apiErrorResponse(new UnauthorizedError());
    expect(res?.status).toBe(401);
    await expect(res?.json()).resolves.toEqual({
      error: "Unauthorized",
      code: "unauthorized",
    });
  });

  it("returns null for any other error so routes keep their own handling", () => {
    expect(apiErrorResponse(new Error("boom"))).toBeNull();
    expect(apiErrorResponse("string")).toBeNull();
    expect(apiErrorResponse(null)).toBeNull();
  });
});

describe("apiErrorResponse malformed JSON bodies", () => {
  const malformedBody = async () => {
    const req = new Request("http://localhost/api/x", {
      method: "POST",
      body: "{not json",
    });
    try {
      await req.json();
    } catch (error) {
      return error;
    }
    throw new Error("expected req.json() to reject");
  };

  it("maps the SyntaxError from req.json() to 400 Invalid JSON body", async () => {
    const res = apiErrorResponse(await malformedBody());
    expect(res?.status).toBe(400);
    await expect(res?.json()).resolves.toEqual({ error: "Invalid JSON body" });
  });

  it("maps an empty body the same way", async () => {
    const req = new Request("http://localhost/api/x", { method: "POST" });
    const error = await req.json().catch((e: unknown) => e);
    expect(apiErrorResponse(error)?.status).toBe(400);
  });

  it("leaves SyntaxErrors that are not about JSON to the caller", () => {
    expect(
      apiErrorResponse(new SyntaxError("Invalid regular expression")),
    ).toBeNull();
  });
});

describe("apiErrorResponse invalid database input", () => {
  beforeEach(() => {
    warn.mockClear();
  });

  const known = (code: string, meta?: Record<string, unknown>) =>
    new Prisma.PrismaClientKnownRequestError("db message", {
      code,
      clientVersion: "test",
      meta,
    });

  // What @prisma/adapter-pg throws for a Postgres error it has no dedicated kind for.
  const adapterCause = (originalCode: string) => ({
    kind: "postgres",
    originalCode,
    code: originalCode,
  });

  it.each(["P2000", "P2007", "P2019", "P2020", "P2023"])(
    "maps %s to 400 without echoing the database message",
    async (code) => {
      const res = apiErrorResponse(known(code));
      expect(res?.status).toBe(400);
      await expect(res?.json()).resolves.toEqual({ error: "Invalid input" });
    },
  );

  it("logs a mapped error at warn level with its code and message", () => {
    apiErrorResponse(known("P2023"));
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ code: "P2023", errorMessage: "db message" }),
    );
  });

  it("logs the SQLSTATE of a driver adapter error", () => {
    apiErrorResponse(
      known("P2039", { driverAdapterError: { cause: adapterCause("22P02") } }),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ code: "22P02" }),
    );
  });

  it("leaves a validation error (malformed query) to the route as a server error", () => {
    const error = new Prisma.PrismaClientValidationError(
      "Argument `x` is missing",
      { clientVersion: "test" },
    );
    expect(apiErrorResponse(error)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["22P02", "22007", "22008", "22021", "22P05"])(
    "maps SQLSTATE %s wrapped by Prisma (driverAdapterError meta) to 400",
    (sqlState) => {
      const res = apiErrorResponse(
        known("P2039", {
          driverAdapterError: { cause: adapterCause(sqlState) },
        }),
      );
      expect(res?.status).toBe(400);
    },
  );

  it.each(["22P02", "22007", "22008", "22021", "22P05"])(
    "maps a raw DriverAdapterError with SQLSTATE %s to 400",
    (sqlState) => {
      const error = Object.assign(new Error("DriverAdapterError"), {
        name: "DriverAdapterError",
        cause: adapterCause(sqlState),
      });
      expect(apiErrorResponse(error)?.status).toBe(400);
    },
  );

  it("leaves other SQLSTATEs to the caller", () => {
    const error = Object.assign(new Error("DriverAdapterError"), {
      name: "DriverAdapterError",
      cause: adapterCause("40001"),
    });
    expect(apiErrorResponse(error)).toBeNull();
  });

  it("leaves P2002 and P2025 to the route", () => {
    expect(apiErrorResponse(known("P2002"))).toBeNull();
    expect(apiErrorResponse(known("P2025"))).toBeNull();
  });

  it("leaves unrelated errors to the caller", () => {
    expect(apiErrorResponse(new Error("boom"))).toBeNull();
    expect(apiErrorResponse("P2000")).toBeNull();
  });
});
