"use client";

import { usePathname } from "next/navigation";
import Sidebar from "./Sidebar";
import Navigation from "./Navigation";
import MobileNav from "./MobileNav";
import KeyboardShortcuts from "./KeyboardShortcuts";
import DemoBanner from "./DemoBanner";
import OnboardingWizard from "./OnboardingWizard";
import OfflineSyncIndicator from "./OfflineSyncIndicator";
import PageTransition from "./PageTransition";
import { IdleLogout } from "./IdleLogout";
import { isActivePath } from "@/lib/nav-config";
import type { GatedFeature } from "@/lib/entitlements-shared";

const PUBLIC_ROUTES = [
  "/login",
  "/register",
  "/setup",
  "/forgot-password",
  "/reset-password",
  "/set-password",
  "/mfa-verify",
  "/offline",
  "/suspended",
];

interface AppShellProps {
  children: React.ReactNode;
  initialSidebarCollapsed: boolean;
  isDemo: boolean;
  permissions: string[];
  /** Features of the signed-in user's organization. */
  features: GatedFeature[];
  /** Idle logout in minutes for the signed-in user's organization; 0 is off. */
  autoLogoutMinutes?: number;
  /** Start of the current session in ms; the idle timer never looks further back. */
  sessionStartedAt?: number | null;
  initialPathname?: string;
}

export default function AppShell({
  children,
  initialSidebarCollapsed,
  isDemo,
  permissions,
  features,
  autoLogoutMinutes = 0,
  sessionStartedAt = null,
  initialPathname,
}: AppShellProps) {
  const clientPathname = usePathname();
  const pathname = clientPathname || initialPathname || "/";

  const isPublicRoute =
    pathname === "/" ||
    PUBLIC_ROUTES.some((route) => isActivePath(pathname, route));

  if (isPublicRoute) {
    return <>{children}</>;
  }

  return (
    <>
      <KeyboardShortcuts />
      {autoLogoutMinutes > 0 && (
        <IdleLogout
          minutes={autoLogoutMinutes}
          sessionStartedAt={sessionStartedAt}
        />
      )}
      <DemoBanner isDemo={isDemo} />
      <div className="bg-background flex h-screen overflow-hidden">
        <Sidebar
          initialCollapsed={initialSidebarCollapsed}
          permissions={permissions}
          features={features}
        />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Navigation />
          <OfflineSyncIndicator />
          <main
            id="main-content"
            className="flex-1 overflow-y-auto p-4 pb-20 md:p-8 md:pb-8"
          >
            <PageTransition>{children}</PageTransition>
          </main>
          <MobileNav permissions={permissions} features={features} />
        </div>
      </div>
      <OnboardingWizard />
    </>
  );
}
