import type { Prisma } from "@prisma/client";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import { checkRecipient } from "@/lib/item-recipient";
import {
  NO_FREE_SEAT_MESSAGE,
  countSeatsInUse,
  holderExceedsSeats,
} from "@/lib/licence-seats";
import { refuse } from "@/lib/request-items";

/**
 * Whether a new named holder or seat count fits the licence. Call while the
 * licence row is locked. Throws a request refusal when it does not.
 */
export async function checkHolderAndSeats(
  tx: Prisma.TransactionClient,
  licence: {
    licenceid: string;
    seatCount: number;
    licenceduserid: string | null;
  },
  change: { licenceduserid?: string | null; seatCount?: number },
  organizationId: string | null,
): Promise<void> {
  const { licenceduserid, seatCount } = change;
  const holder =
    licenceduserid !== undefined ? licenceduserid : licence.licenceduserid;
  if (licenceduserid && licenceduserid !== licence.licenceduserid) {
    const refusal = await checkRecipient(tx, licenceduserid, organizationId);
    if (refusal) {
      throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
    }
  }
  if (seatCount !== undefined && seatCount < licence.seatCount) {
    const inUse = await countSeatsInUse(tx, licence.licenceid, holder);
    if (seatCount < inUse) {
      throw refuse(
        409,
        `${inUse} seats are in use. The seat count cannot be lower than that.`,
      );
    }
  } else if (
    await holderExceedsSeats(
      tx,
      { ...licence, seatCount: seatCount ?? licence.seatCount },
      holder,
    )
  ) {
    throw refuse(409, NO_FREE_SEAT_MESSAGE);
  }
}
