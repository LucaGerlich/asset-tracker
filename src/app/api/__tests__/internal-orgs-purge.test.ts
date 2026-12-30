import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";
import {
  TEST_CONTROL_PLANE_SECRET,
  stubCloudMode,
} from "../../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/organization-purge/purge", () => ({
  purgeOrganization: vi.fn(),
}));
vi.mock("@/lib/organization-purge/preview", () => ({
  previewPurge: vi.fn(),
}));

import { POST, maxDuration } from "@/app/api/internal/orgs/[id]/purge/route";
import { purgeOrganization } from "@/lib/organization-purge/purge";
import { previewPurge } from "@/lib/organization-purge/preview";
import { PurgeError } from "@/lib/organization-purge/errors";
import { logger } from "@/lib/logger";

const purge = vi.mocked(purgeOrganization);
const preview = vi.mocked(previewPurge);

const ORG_ID = "3f6c1f0e-8b0a-4c63-9d1e-2f5a7c9b1a10";
const authorized = { authorization: `Bearer ${TEST_CONTROL_PLANE_SECRET}` };
const params = (id: string = ORG_ID) => ({ params: Promise.resolve({ id }) });

interface ErrorBody {
  error: string;
  code: string;
  details?: unknown;
}

const request = (body: unknown, headers: Record<string, string> = authorized) =>
  createMockRequest(`/api/internal/orgs/${ORG_ID}/purge`, {
    method: "POST",
    headers,
    body: body as Record<string, unknown>,
  });

const call = async (body: unknown, id?: string) =>
  parseResponse<ErrorBody>(await POST(request(body), params(id)));

beforeEach(() => {
  vi.clearAllMocks();
  stubCloudMode();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/internal/orgs/[id]/purge", () => {
  it("shows what a purge would do", async () => {
    preview.mockResolvedValue({ done: false, dryRun: true } as never);

    const { status, body } = await call({ confirm: "acme", dryRun: true });

    expect(status).toBe(200);
    expect(body).toEqual({ done: false, dryRun: true });
    expect(preview).toHaveBeenCalledWith(ORG_ID, "acme");
    expect(purge).not.toHaveBeenCalled();
  });

  it("purges", async () => {
    purge.mockResolvedValue({ done: true } as never);

    const { status, body } = await call({ confirm: "acme", dryRun: false });

    expect(status).toBe(200);
    expect(body).toEqual({ done: true });
    expect(purge).toHaveBeenCalledWith(ORG_ID, "acme");
    expect(preview).not.toHaveBeenCalled();
  });

  it("may take five minutes", () => {
    expect(maxDuration).toBe(300);
  });

  it.each([
    ["a missing dryRun", { confirm: "acme" }],
    ["a missing confirm", { dryRun: false }],
    ["a dryRun that is no boolean", { confirm: "acme", dryRun: "false" }],
    ["an unknown field", { confirm: "acme", dryRun: false, force: true }],
  ])("rejects %s", async (_what, input) => {
    const { status, body } = await call(input);

    expect(status).toBe(400);
    expect(body.code).toBe("validation_failed");
    expect(purge).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it("rejects an id that is none", async () => {
    const { status, body } = await call(
      { confirm: "acme", dryRun: false },
      "1; drop",
    );

    expect(status).toBe(400);
    expect(body.code).toBe("invalid_id");
    expect(purge).not.toHaveBeenCalled();
  });

  it("asks for the secret before reading anything", async () => {
    const res = await POST(
      request({ confirm: "acme", dryRun: false }, {}),
      params(),
    );

    expect(res.status).toBe(401);
    expect(purge).not.toHaveBeenCalled();
  });

  it("does not exist outside cloud mode", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");

    const { status } = await call({ confirm: "acme", dryRun: false });

    expect(status).toBe(404);
    expect(purge).not.toHaveBeenCalled();
  });

  it("says why it refuses, and logs the cause", async () => {
    const details = [{ table: "tickets", column: "assignedTo", rows: 1 }];
    const error = new PurgeError("foreign_references", details);
    purge.mockRejectedValue(error);

    const { status, body } = await call({ confirm: "acme", dryRun: false });

    expect(status).toBe(409);
    expect(body).toEqual({
      error: error.message,
      code: "foreign_references",
      details,
    });
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), {
      organizationId: ORG_ID,
      code: "foreign_references",
      error,
    });
  });

  it("answers a storage failure with 503 and logs its cause", async () => {
    const cause = new Error("bucket unreachable");
    purge.mockRejectedValue(
      new PurgeError("storage_failed", undefined, undefined, { cause }),
    );

    const { status, body } = await call({ confirm: "acme", dryRun: false });

    expect(status).toBe(503);
    expect(body.code).toBe("storage_failed");
    expect(body).not.toHaveProperty("details");
    // The logger writes nothing of a cause that is only attached to an error.
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), {
      organizationId: ORG_ID,
      code: "storage_failed",
      error: cause,
    });
  });

  it("says nothing about an unexpected error", async () => {
    purge.mockRejectedValue(new Error("password of the database"));

    const { status, body } = await call({ confirm: "acme", dryRun: false });

    expect(status).toBe(500);
    expect(body).toEqual({
      error: "Internal server error",
      code: "internal_error",
    });
    expect(logger.error).toHaveBeenCalled();
  });
});
