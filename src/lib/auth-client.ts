/**
 * BetterAuth React client
 *
 * Client-side auth hooks and methods for use in React components.
 */

import { createAuthClient } from "better-auth/react";
import {
  twoFactorClient,
  genericOAuthClient,
} from "better-auth/client/plugins";

/** User fields available in BetterAuth session (includes additionalFields) */
export interface SessionUser {
  id: string;
  /** The first name: the session has no `firstname`. */
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  createdAt: Date;
  updatedAt: Date;
  twoFactorEnabled?: boolean;
  // Custom additionalFields
  lastname?: string;
  username?: string;
  isadmin?: boolean;
  canrequest?: boolean;
  organizationId?: string;
  departmentId?: string;
  authProvider?: string;
  isActive?: boolean;
}

export const authClient = createAuthClient({
  baseURL: typeof window !== "undefined" ? window.location.origin : undefined,
  plugins: [twoFactorClient(), genericOAuthClient()],
});

// Re-export commonly used methods for convenience
export const { signIn, signOut, useSession } = authClient;
