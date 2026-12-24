import type { Prisma } from "@prisma/client";

/** Entities whose entries can say that somebody got or returned an item. */
const ITEM_ENTITIES = [
  "asset",
  "accessory",
  "license",
  "consumable",
  "component",
];

/**
 * A person's history: entries about them, entries they made, and the items
 * handed to or taken back from them.
 */
export function personHistoryWhere(
  userId: string,
): Prisma.audit_logsWhereInput {
  return {
    OR: [
      { entity: "user", entityId: userId },
      { userId },
      {
        entity: { in: ITEM_ENTITIES },
        OR: [
          { details: { contains: `"userId":"${userId}"` } },
          { details: { contains: `"fromUserId":"${userId}"` } },
        ],
      },
    ],
  };
}
