import type { Prisma } from "@prisma/client";

export type RecipientRefusal = "foreign_user" | "inactive_user";

/**
 * Whether a person may receive items: an active member of the organization.
 * Every hand-out checks this inside its transaction, whatever the item type.
 * Returns the reason when not; `REFUSAL_MESSAGES` and `refusalStatus` in
 * `asset-assignment.ts` turn it into the answer.
 */
export async function checkRecipient(
  tx: Pick<Prisma.TransactionClient, "user">,
  userId: string,
  organizationId: string | null,
): Promise<RecipientRefusal | null> {
  const user = await tx.user.findFirst({
    where: { userid: userId, organizationId },
    select: { isActive: true },
  });
  if (!user) return "foreign_user";
  return user.isActive ? null : "inactive_user";
}
