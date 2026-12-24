import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

const CONFLICT = {
  draft: "This request is no longer a draft",
  pending_approval: "This request is no longer awaiting approval",
} as const;

/**
 * Moves a purchase request on from the expected status. The database checks the
 * status, so of two concurrent decisions only one succeeds. Returns the 409
 * response for the other one, or null when the request was moved.
 */
export async function moveRequest(
  where: { id: string; organizationId?: string | null },
  from: keyof typeof CONFLICT,
  data: Prisma.PurchaseRequestUncheckedUpdateManyInput,
): Promise<NextResponse | null> {
  const { count } = await prisma.purchaseRequest.updateMany({
    where: { ...where, status: from },
    data,
  });
  return count === 1
    ? null
    : NextResponse.json({ error: CONFLICT[from] }, { status: 409 });
}
