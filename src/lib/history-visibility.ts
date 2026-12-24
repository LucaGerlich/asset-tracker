/** Which details of an audit entry a history timeline shows to a viewer. */

import { LICENCE_HOLDER_PERMISSIONS } from "@/lib/licence-key-markers";

export interface HistoryViewer {
  userId: string;
  permissions: ReadonlySet<string>;
}

interface Entry {
  entity: string;
  entityId: string | null;
  details: string | null;
  user: { userid: string } | null;
}

/**
 * Per kind of record: the right to view it, and the right to hand it out, which
 * also shows who has or had it. Kinds not listed need audit:view.
 */
const RIGHTS: Record<string, { view: string; handOut?: string }> = {
  asset: { view: "asset:view", handOut: "asset:assign" },
  accessory: { view: "accessory:view" },
  license: { view: "license:view", handOut: "license:assign" },
  licence: { view: "license:view", handOut: "license:assign" },
  licence_seat: { view: "license:view", handOut: "license:assign" },
  consumable: { view: "consumable:view", handOut: "consumable:edit" },
  component: { view: "component:view", handOut: "component:edit" },
  kit: { view: "kit:view", handOut: "kit:checkout" },
  maintenance: { view: "asset:edit", handOut: "asset:edit" },
  user: { view: "user:view" },
};

/** Addresses and browser data. */
const CLIENT_KEYS = [
  "ip",
  "ipAddress",
  "userAgent",
  "deviceName",
  // A sign-in alert's reasons are sentences with the addresses in them.
  "reasons",
];

/** Who got an item; `results` is what older kit entries list per person. */
const RECIPIENT_KEYS = [
  "userId",
  "user",
  "transferredTo",
  "targetLabel",
  "targetUser",
  "results",
];

const without = (record: object, keys: string[]) =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key)),
  );

function parse(details: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(details);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { ...parsed }
      : null;
  } catch {
    return null;
  }
}

function withoutPeople(details: Record<string, unknown>, viewerId: string) {
  const { changes } = details;
  return {
    ...without(details, [
      "fromUserId",
      ...(details.userId === viewerId ? [] : RECIPIENT_KEYS),
    ]),
    ...(changes && typeof changes === "object" && !Array.isArray(changes)
      ? { changes: without(changes, ["licenceduserid"]) }
      : {}),
  };
}

/** A licence label with the holder's address, as older entries hold it. */
const ADDRESS_LABEL = /Licence \([^()"\\]*@[^()"\\]*\)/g;

/** The entry without the address a licence is registered to. */
function withoutHolderAddress(details: Record<string, unknown>) {
  const { changes } = details;
  return {
    ...without(details, ["licensedtoemail"]),
    ...(changes && typeof changes === "object" && !Array.isArray(changes)
      ? { changes: without(changes, ["licensedtoemail"]) }
      : {}),
  };
}

export const mayViewMaintenance = ({ permissions }: HistoryViewer) =>
  permissions.has("audit:view") || permissions.has("asset:edit");

export function visibleDetails(
  entry: Entry,
  { userId, permissions }: HistoryViewer,
): string | null {
  if (!entry.details || permissions.has("audit:view")) return entry.details;
  const details = parse(entry.details);
  if (!details) return null;

  const rights = RIGHTS[entry.entity];
  const isOwn =
    entry.user?.userid === userId ||
    (entry.entity === "user" && entry.entityId === userId);
  if (!isOwn) {
    if (!rights || !permissions.has(rights.view)) return null;
    // Filed under assets, but only administrators may read them.
    if (details.type === "automation_rule") return null;
  }

  const seesPeople =
    entry.user?.userid === userId ||
    permissions.has("user:view") ||
    (rights?.handOut !== undefined && permissions.has(rights.handOut));
  const shown = without(
    seesPeople ? details : withoutPeople(details, userId),
    CLIENT_KEYS,
  );
  return LICENCE_HOLDER_PERMISSIONS.some((p) => permissions.has(p))
    ? JSON.stringify(shown)
    : JSON.stringify(withoutHolderAddress(shown)).replace(
        ADDRESS_LABEL,
        "Licence",
      );
}
