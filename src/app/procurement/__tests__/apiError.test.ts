import { describe, it, expect } from "vitest";
import { readApiError } from "../apiError";

const respond = (body: string) => new Response(body, { status: 400 });

describe("readApiError", () => {
  it("returns the server's sentence", async () => {
    await expect(
      readApiError(respond('{"error":"Not allowed"}'), "Failed"),
    ).resolves.toBe("Not allowed");
  });

  it("names the field that failed validation", async () => {
    const body = JSON.stringify({
      error: "Validation failed",
      fields: { "items.0.description": ["Too long"] },
    });
    await expect(readApiError(respond(body), "Failed")).resolves.toBe(
      "Validation failed: items.0.description: Too long",
    );
  });

  it.each([
    ['{"error":[{"code":"invalid_type"}]}'],
    ['{"error":{"message":"no"}}'],
    ["<html>too large</html>"],
    ["null"],
  ])("falls back to a sentence for %s", async (body) => {
    await expect(readApiError(respond(body), "Failed")).resolves.toBe("Failed");
  });
});
