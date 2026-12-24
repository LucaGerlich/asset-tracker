import { vi } from "vitest";

/**
 * Vitest automock for `@/lib/api-auth`.
 *
 * Routes gained new guards over time (requireFeature, requireWritableOrg,
 * …); a hand-written mock omitting one throws "No X export defined on mock" as
 * soon as a route calls it. This provides every export with a sensible default
 * (authenticated admin) that a test overrides as needed, e.g.:
 *
 *   vi.mocked(requirePermission).mockRejectedValue(new UnauthorizedError());
 */

const defaultAuthUser = {
  id: "admin-uuid-001",
  isAdmin: true,
  canRequest: true,
  name: "Admin User",
  email: "admin@test.com",
  username: "admin",
  firstname: "Admin",
  lastname: "User",
  organizationId: "org-uuid-001",
  departmentId: null,
  orgStatus: "active" as const,
};

// Mutations are not blocked in tests by default.
export const requireNotDemoMode = vi.fn(() => null);

export const getAuthUser = vi.fn().mockResolvedValue(defaultAuthUser);
export const requireApiAuth = vi.fn().mockResolvedValue(defaultAuthUser);
export const requireApiAdmin = vi.fn().mockResolvedValue(defaultAuthUser);
export const requireSuperAdmin = vi.fn().mockResolvedValue(defaultAuthUser);
export const requireApiCanRequest = vi.fn().mockResolvedValue(defaultAuthUser);
export const requirePermission = vi.fn().mockResolvedValue(defaultAuthUser);

export const assertOrgNotLocked = vi.fn();
export const rejectApiKey = vi.fn();
export const isAdminActor = (user: { apiKeyId?: string; isAdmin?: boolean }) =>
  user.apiKeyId === undefined && user.isAdmin === true;
export const hasEffectivePermission = vi.fn().mockResolvedValue(true);
export const requireEffectivePermission = vi.fn().mockResolvedValue(undefined);
export const requireWritableOrg = vi.fn().mockResolvedValue(undefined);
export const requireFeature = vi.fn().mockResolvedValue(undefined);
