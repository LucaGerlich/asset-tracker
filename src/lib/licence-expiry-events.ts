/**
 * license.expiring, once per licence and expiry date. Sent by the daily job for
 * licences that run out within 30 days.
 */

import { getCachedOrgAccess, type OrgAccessCache } from "@/lib/org-access";
import prisma from "@/lib/prisma";
import { triggerWebhook } from "@/lib/webhooks";

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export async function announceExpiringLicences(): Promise<void> {
  const licences = await prisma.licence.findMany({
    where: {
      expirationdate: {
        gte: new Date(),
        lte: new Date(Date.now() + WINDOW_MS),
      },
    },
    select: {
      licenceid: true,
      expirationdate: true,
      expiringNotifiedFor: true,
      organizationId: true,
      licenceCategoryType: { select: { licencecategorytypename: true } },
    },
  });

  const access: OrgAccessCache = new Map();
  for (const licence of licences) {
    const { licenceid, expirationdate, organizationId } = licence;
    if (
      !expirationdate ||
      licence.expiringNotifiedFor?.getTime() === expirationdate.getTime()
    ) {
      continue;
    }
    // A locked-out organization gets no events, as its rules do not run.
    if (
      organizationId &&
      (await getCachedOrgAccess(organizationId, access)).status === "locked_out"
    ) {
      continue;
    }
    // Not marked while nobody listens, so a webhook added later still hears.
    const listener = await prisma.webhook.findFirst({
      where: {
        isActive: true,
        events: { has: "license.expiring" },
        OR: [{ organizationId }, { organizationId: null }],
      },
      select: { id: true },
    });
    if (!listener) continue;

    const { count } = await prisma.licence.updateMany({
      where: {
        licenceid,
        organizationId,
        OR: [
          { expiringNotifiedFor: null },
          { expiringNotifiedFor: { not: expirationdate } },
        ],
      },
      data: { expiringNotifiedFor: expirationdate },
    });
    if (count === 0) continue;

    await triggerWebhook(
      "license.expiring",
      {
        licenseId: licenceid,
        licenseName: licence.licenceCategoryType.licencecategorytypename,
        expirationDate: expirationdate.toISOString().slice(0, 10),
      },
      organizationId,
    );
  }
}
