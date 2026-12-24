/**
 * Which writes can leave a row in asset_events (see the database triggers), so
 * that the database client knows when to have them processed.
 */

type WriteArgs = {
  data?: Record<string, unknown>;
  update?: Record<string, unknown>;
};

const touchesStatus = (data?: Record<string, unknown>) =>
  data?.statustypeid !== undefined || data?.statusType !== undefined;

export function writesAssetEvents(
  model: string,
  operation: string,
  args: unknown,
): boolean {
  // Every write of an assignment; reads start with "find", "count" and so on.
  if (model === "userAssets")
    return /^(create|update|upsert|delete)/.test(operation);
  if (model !== "asset") return false;
  const { data, update } = (args ?? {}) as WriteArgs;
  return (
    ["update", "updateMany", "upsert"].includes(operation) &&
    (touchesStatus(data) || touchesStatus(update))
  );
}
