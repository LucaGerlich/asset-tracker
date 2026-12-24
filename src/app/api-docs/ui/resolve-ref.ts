/**
 * Resolves a local `$ref` such as `#/components/parameters/page`. Anything
 * without a `$ref`, or with a target that does not exist, is returned as is.
 */
export function resolveRef<T>(root: unknown, value: T): T {
  const ref = (value as { $ref?: unknown } | null)?.$ref;
  if (typeof ref !== "string" || !ref.startsWith("#/")) return value;

  let target: unknown = root;
  for (const key of ref.slice(2).split("/")) {
    target = (target as Record<string, unknown> | undefined)?.[key];
  }
  return target === undefined ? value : (target as T);
}
