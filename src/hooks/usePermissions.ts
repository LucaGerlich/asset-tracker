"use client";

import { useSession } from "@/lib/auth-client";

interface SessionUser {
  id?: string;
  isadmin?: boolean;
  canrequest?: boolean;
}

interface PermissionsHook {
  /** May ask for new items and bookings. Returns are always possible. */
  canRequest: () => boolean;
  /** Nobody but an administrator decides their own request. */
  mayDecide: (requesterId: string) => boolean;
}

/** What the signed-in user may start in the browser; the API decides. */
export function usePermissions(): PermissionsHook {
  const { data: session } = useSession();
  const user = session?.user as SessionUser | undefined;

  return {
    canRequest: () => Boolean(user?.isadmin || user?.canrequest),
    mayDecide: (requesterId) =>
      Boolean(user && (user.isadmin || requesterId !== user.id)),
  };
}
