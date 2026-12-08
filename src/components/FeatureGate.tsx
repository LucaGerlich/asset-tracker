"use client";

import { type ReactNode } from "react";
import type { GatedFeature } from "@/lib/entitlements-shared";
import { FeatureUnavailable } from "@/components/FeatureUnavailable";

interface FeatureGateProps {
  feature: GatedFeature;
  /** The features of the viewer's organization, passed down by the server page. */
  features: readonly GatedFeature[];
  billingEnabled: boolean;
  children: ReactNode;
  /** Rendered instead of the default panel; `null` renders nothing. */
  fallback?: ReactNode;
}

/**
 * Renders its children only when the organization has the feature. This hides
 * UI only; every server route enforces the feature on its own.
 */
export function FeatureGate({
  feature,
  features,
  billingEnabled,
  children,
  fallback,
}: FeatureGateProps) {
  if (features.includes(feature)) return <>{children}</>;
  if (fallback !== undefined) return <>{fallback}</>;
  return (
    <FeatureUnavailable feature={feature} billingEnabled={billingEnabled} />
  );
}
