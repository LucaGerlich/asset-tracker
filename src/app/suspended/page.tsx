import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { OrganizationExportCard } from "@/components/OrganizationExportCard";
import { Button } from "@/components/ui/button";
import { getBillingOrigin } from "@/lib/csp";
import { isCloudMode } from "@/lib/deployment-mode";
import { isLegacyBillingActive } from "@/lib/legacy-billing";
import SignOutButton from "./SignOutButton";

export const metadata = {
  title: "Organization Suspended",
};

type BillingAction = "handoff" | "portal" | "contact";

/**
 * What an admin can do about a suspended organization. The control plane's
 * handoff (BILLING_URL) wins over the legacy Stripe portal while both exist;
 * everyone else is told to contact an administrator.
 */
function resolveBillingAction(isAdmin: boolean): BillingAction {
  if (!isAdmin || !isCloudMode()) return "contact";
  if (getBillingOrigin() !== null) return "handoff";
  return isLegacyBillingActive() ? "portal" : "contact";
}

export default async function SuspendedPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  const billingAction = resolveBillingAction(!!session?.user?.isadmin);
  // The route enforces this again; here it only decides what to show.
  const mayExport =
    !!session?.user?.isadmin &&
    !!session.user.organizationId &&
    process.env.DEMO_MODE !== "true";

  return (
    <div className="bg-background flex min-h-screen items-center justify-center px-4 py-6">
      <div className="w-full max-w-md space-y-6 text-center">
        <div className="bg-card shadow-raised rounded-xl p-8">
          <div className="bg-muted mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full">
            <svg
              className="text-signal-red size-6"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.5}
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"
              />
            </svg>
          </div>

          <h1 className="text-heading text-foreground mb-2">
            Organization Suspended
          </h1>

          <p className="text-muted-foreground mb-6 text-sm">
            Access to your organization is currently restricted. It stays
            restricted until the subscription is reactivated.
            {mayExport && " You can still download your data below."}
          </p>

          <div className="space-y-3">
            {billingAction === "handoff" && (
              <form method="post" action="/api/billing/handoff">
                <Button type="submit" className="w-full">
                  Manage billing
                </Button>
              </form>
            )}
            {billingAction === "portal" && (
              <form method="post" action="/api/billing/portal">
                <Button type="submit" className="w-full">
                  Manage subscription
                </Button>
              </form>
            )}
            {billingAction === "contact" && (
              <p className="text-muted-foreground text-sm">
                Contact your administrator or support to reactivate this
                organization.
              </p>
            )}

            <SignOutButton />
          </div>

          <p className="text-muted-foreground mt-6 text-xs">
            If you believe this is an error, please contact support.
          </p>
        </div>

        {mayExport && <OrganizationExportCard showRetention={isCloudMode()} />}
      </div>
    </div>
  );
}
