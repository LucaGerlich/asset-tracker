"use client";

import { useSession } from "@/lib/auth-client";
import { userHasPermission, type Permission } from "@/lib/permissions";

interface SessionUser {
  id?: string;
  isadmin?: boolean;
  canrequest?: boolean;
  name?: string | null;
  email?: string | null;
  username?: string;
  firstname?: string;
  lastname?: string;
}

interface PermissionsHook {
  hasPermission: (permission: Permission) => boolean;
  isAdmin: () => boolean;
  /** May ask for new items and bookings. Returns are always possible. */
  canRequest: () => boolean;
  /** Nobody but an administrator decides their own request. */
  mayDecide: (requesterId: string) => boolean;
  user: SessionUser | undefined;
}

/**
 * Hook to check user permissions
 */
export function usePermissions(): PermissionsHook {
  const { data: session } = useSession();
  const user = session?.user as SessionUser | undefined;

  const hasPermission = (permission: Permission): boolean => {
    if (!user) return false;
    return userHasPermission(
      { ...user, isAdmin: user.isadmin, canRequest: user.canrequest },
      permission,
    );
  };

  const isAdmin = (): boolean => {
    return user?.isadmin || false;
  };

  const canRequestFn = (): boolean => {
    return Boolean(user?.isadmin || user?.canrequest);
  };

  const mayDecide = (requesterId: string): boolean =>
    Boolean(user && (user.isadmin || requesterId !== user.id));

  return {
    hasPermission,
    isAdmin,
    canRequest: canRequestFn,
    mayDecide,
    user,
  };
}
