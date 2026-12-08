/**
 * Feature flags system
 * Simple feature flags for enabling/disabling functionality
 */

import { getBoolEnvVar } from "@/lib/env-validation";

/**
 * Feature flag definitions
 */
export interface FeatureFlags {
  /** Enable rate limiting on API endpoints */
  rateLimiting: boolean;
  /** Enable account lockout after failed login attempts */
  accountLockout: boolean;
  /** Enable demo mode features */
  demoMode: boolean;
  /** Enable audit logging */
  auditLogging: boolean;
  /** Enable email notifications */
  emailNotifications: boolean;
  /** Enable advanced search */
  advancedSearch: boolean;
  /** Enable maintenance mode */
  maintenanceMode: boolean;
}

/**
 * Default feature flag values
 */
const DEFAULT_FLAGS: FeatureFlags = {
  rateLimiting: true,
  accountLockout: true,
  demoMode: false,
  auditLogging: true,
  emailNotifications: false,
  advancedSearch: true,
  maintenanceMode: false,
};

/**
 * In-memory cache for feature flags
 * In production, this could be backed by a database or configuration service
 */
let cachedFlags: FeatureFlags | null = null;
let cacheTime: number = 0;
const CACHE_TTL = 60000; // 1 minute

/**
 * Load feature flags from environment variables
 */
function loadFromEnvironment(): Partial<FeatureFlags> {
  return {
    rateLimiting: getBoolEnvVar(
      "FEATURE_RATE_LIMITING",
      DEFAULT_FLAGS.rateLimiting,
    ),
    accountLockout: getBoolEnvVar(
      "FEATURE_ACCOUNT_LOCKOUT",
      DEFAULT_FLAGS.accountLockout,
    ),
    demoMode: getBoolEnvVar("DEMO_MODE", DEFAULT_FLAGS.demoMode),
    auditLogging: getBoolEnvVar(
      "FEATURE_AUDIT_LOGGING",
      DEFAULT_FLAGS.auditLogging,
    ),
    emailNotifications: getBoolEnvVar(
      "FEATURE_EMAIL_NOTIFICATIONS",
      DEFAULT_FLAGS.emailNotifications,
    ),
    advancedSearch: getBoolEnvVar(
      "FEATURE_ADVANCED_SEARCH",
      DEFAULT_FLAGS.advancedSearch,
    ),
    maintenanceMode: getBoolEnvVar(
      "MAINTENANCE_MODE",
      DEFAULT_FLAGS.maintenanceMode,
    ),
  };
}

/**
 * Get all feature flags
 */
export function getFeatureFlags(): FeatureFlags {
  const now = Date.now();

  if (cachedFlags && now - cacheTime < CACHE_TTL) {
    return cachedFlags;
  }

  const envFlags = loadFromEnvironment();
  cachedFlags = {
    ...DEFAULT_FLAGS,
    ...envFlags,
  };
  cacheTime = now;

  return cachedFlags;
}

/**
 * Check if a specific feature is enabled
 */
export function isFeatureEnabled(feature: keyof FeatureFlags): boolean {
  const flags = getFeatureFlags();
  return flags[feature];
}
