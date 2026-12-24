/** user.sso_login, for a session that an identity provider's sign-in created. */

import prisma from "@/lib/prisma";
import { triggerWebhook } from "@/lib/webhooks";

export async function announceSsoLogin(
  userId: string,
  path: string | undefined,
  provider: string | undefined,
): Promise<void> {
  if (!path?.startsWith("/oauth2/callback/")) return;
  const user = await prisma.user.findUnique({
    where: { userid: userId },
    select: { organizationId: true },
  });
  if (!user) return;
  await triggerWebhook(
    "user.sso_login",
    { userId, provider },
    user.organizationId,
  );
}
