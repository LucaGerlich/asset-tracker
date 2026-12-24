import { isTransactionConflict } from "@/lib/db-errors";

/**
 * Checkout statuses that mean the asset is still out. A checkout moves to
 * "returned" on check-in; "overdue" is an active checkout past its due date.
 */
export const ACTIVE_CHECKOUT_STATUSES = ["checked_out", "overdue"];

/** Thrown inside a checkout transaction when the asset is already out. */
export const ALREADY_CHECKED_OUT = "ASSET_ALREADY_CHECKED_OUT";

/** True when a concurrent writer won: the asset is out, or the transaction was aborted. */
export function isCheckoutConflict(error: unknown): boolean {
  if (error instanceof Error && error.message === ALREADY_CHECKED_OUT) {
    return true;
  }
  return isTransactionConflict(error);
}
