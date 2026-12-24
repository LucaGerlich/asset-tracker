import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Static guard: public/openapi.json only documents handlers that exist. A
 * route that is renamed or removed has to leave the spec as well.
 */

const ROOT = path.resolve(__dirname, "../../..");
const METHODS = ["get", "post", "put", "patch", "delete", "options"];

interface Spec {
  info: { version: string };
  paths: Record<string, Record<string, { security?: unknown }>>;
}

const spec = JSON.parse(
  readFileSync(path.join(ROOT, "public/openapi.json"), "utf8"),
) as Spec;

const operations = Object.entries(spec.paths).flatMap(([route, item]) =>
  Object.entries(item)
    .filter(([method]) => METHODS.includes(method))
    .map(([method, operation]) => ({
      route,
      method: method.toUpperCase(),
      operation,
    })),
);

function routeFile(route: string): string {
  const segments = route.replace(/\{([^}]+)\}/g, "[$1]");
  return path.join(ROOT, "src/app/api", segments, "route.ts");
}

describe("public/openapi.json", () => {
  it("documents at least one operation", () => {
    expect(operations.length).toBeGreaterThan(0);
  });

  it.each(operations)(
    "$method $route has an exported handler",
    ({ route, method }) => {
      const file = routeFile(route);
      expect(existsSync(file)).toBe(true);

      const handler = new RegExp(
        `^export\\s+(?:(?:async\\s+)?function|const)\\s+${method}\\b`,
        "m",
      );
      expect(readFileSync(file, "utf8")).toMatch(handler);
    },
  );

  it.each(operations)(
    "$method $route has a security entry",
    ({ operation }) => {
      expect(Array.isArray(operation.security)).toBe(true);
    },
  );

  it("has a semver info.version", () => {
    expect(spec.info.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  });
});
