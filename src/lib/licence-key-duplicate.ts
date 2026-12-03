import prisma from "@/lib/prisma";
import { scopeToOrganization } from "@/lib/organization-context";
import { hashLicenceKey } from "@/lib/licence-key";

/**
 * Whether another licence of the organisation already holds this key. Rows
 * that are converted are found by hash, rows still stored as plaintext by
 * equality of the stored value.
 */
export async function licenceKeyExists(
  organizationId: string | null | undefined,
  plainKey: string,
  excludeLicenceId?: string,
): Promise<boolean> {
  const trimmed = plainKey.trim();
  const match = await prisma.licence.findFirst({
    where: {
      ...scopeToOrganization({}, organizationId),
      OR: [
        { licencekeyHash: hashLicenceKey(trimmed) },
        { licencekey: trimmed },
      ],
      ...(excludeLicenceId ? { NOT: { licenceid: excludeLicenceId } } : {}),
    },
    select: { licenceid: true },
  });
  return match !== null;
}
