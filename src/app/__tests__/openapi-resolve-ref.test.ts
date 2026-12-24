import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { resolveRef } from "../api-docs/ui/resolve-ref";

interface Operation {
  parameters?: Array<{ name?: string; in?: string }>;
  responses?: Record<string, { description?: string }>;
}

const spec = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../../public/openapi.json"), "utf8"),
) as { paths: Record<string, Record<string, Operation>> };

describe("resolveRef", () => {
  it("returns values without a resolvable $ref unchanged", () => {
    const plain = { name: "id" };
    const dangling = { $ref: "#/components/parameters/missing" };
    expect(resolveRef(spec, plain)).toBe(plain);
    expect(resolveRef(spec, dangling)).toBe(dangling);
  });

  it("resolves every parameter and response the API docs page renders", () => {
    for (const item of Object.values(spec.paths)) {
      for (const operation of Object.values(item)) {
        for (const parameter of operation.parameters ?? []) {
          expect(resolveRef(spec, parameter).name).toBeTruthy();
          expect(resolveRef(spec, parameter).in).toBeTruthy();
        }
        for (const response of Object.values(operation.responses ?? {})) {
          expect(resolveRef(spec, response).description).toBeTruthy();
        }
      }
    }
  });
});
