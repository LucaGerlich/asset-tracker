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
  const { data, update } = (args ?? {}) as WriteArgs;
  if (model !== "asset") return false;
  return (
    ["update", "updateMany", "upsert"].includes(operation) &&
    (touchesStatus(data) || touchesStatus(update))
  );
}
