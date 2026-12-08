import Link from "next/link";
import { Lock } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FEATURE_LABELS, type GatedFeature } from "@/lib/entitlements-shared";

/** The neutral denial copy. It never names a plan or a price. */
export function featureUnavailableMessage(feature: GatedFeature): string {
  return `${FEATURE_LABELS[feature]} is not available for your organization.`;
}

interface FeatureUnavailableProps {
  feature: GatedFeature;
  /** Links to the billing tab when the viewer can manage billing. */
  billingEnabled: boolean;
}

/**
 * The panel shown in place of a feature the organization may not use. Plain
 * markup with no hooks, so server pages and client components can render it.
 */
export function FeatureUnavailable({
  feature,
  billingEnabled,
}: FeatureUnavailableProps) {
  return (
    <Card className="border-dashed">
      <CardHeader className="text-center">
        <div className="bg-muted mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full">
          <Lock className="text-muted-foreground h-5 w-5" aria-hidden="true" />
        </div>
        <CardTitle className="text-lg">{FEATURE_LABELS[feature]}</CardTitle>
        <CardDescription>{featureUnavailableMessage(feature)}</CardDescription>
      </CardHeader>
      {billingEnabled && (
        <CardContent className="flex justify-center">
          <Button asChild size="sm" variant="outline">
            <Link href="/admin/settings?tab=billing">Manage billing</Link>
          </Button>
        </CardContent>
      )}
    </Card>
  );
}
