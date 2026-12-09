"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Settings, UserPen, LogOut, ScanLine } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { useSession, signOut, type SessionUser } from "@/lib/auth-client";
import { clearIdleActivity } from "@/lib/idle-logout";
import { clearQueueOnSignOut } from "@/lib/offline-queue";
import {
  navSections,
  primaryNavItems,
  isActivePath,
  filterSectionsForUser,
  filterNavItemsForUser,
} from "@/lib/nav-config";
import type { GatedFeature } from "@/lib/entitlements-shared";

interface MobileNavProps {
  permissions: string[];
  features: GatedFeature[];
}

export default function MobileNav({ permissions, features }: MobileNavProps) {
  const pathname = usePathname();
  const [sheetOpen, setSheetOpen] = useState(false);
  const { data: session, isPending } = useSession();
  const user = session?.user as SessionUser | undefined;
  const isAdmin = !!user?.isadmin;

  const access = useMemo(
    () => ({
      isAdmin,
      permissions: new Set(permissions),
      features: new Set(features),
    }),
    [isAdmin, permissions, features],
  );

  const filteredSections = useMemo(
    () => (isPending ? [] : filterSectionsForUser(navSections, access)),
    [access, isPending],
  );

  const visiblePrimaryItems = useMemo(
    () => (isPending ? [] : filterNavItemsForUser(primaryNavItems, access)),
    [access, isPending],
  );

  return (
    <nav
      className="border-border bg-background/95 supports-[backdrop-filter]:bg-background/80 pb-safe fixed right-0 bottom-0 left-0 z-50 border-t backdrop-blur md:hidden"
      aria-label="Mobile navigation"
    >
      <div className="flex items-center justify-around px-1">
        {visiblePrimaryItems.map((item) => {
          const Icon = item.icon;
          const active = isActivePath(pathname, item.href, item.exact);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focus-ring touch-target flex flex-col items-center justify-center gap-0.5 rounded-md px-2 py-2 text-[10px] font-medium transition-colors",
                active
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className={cn("h-5 w-5", active && "text-primary")} />
              <span>{item.label}</span>
            </Link>
          );
        })}

        {/* Scan button */}
        <Link
          href="/scanner"
          className={cn(
            "focus-ring touch-target flex flex-col items-center justify-center gap-0.5 rounded-md px-2 py-2 text-[10px] font-medium transition-colors",
            isActivePath(pathname, "/scanner")
              ? "text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <ScanLine
            className={cn(
              "h-5 w-5",
              isActivePath(pathname, "/scanner") && "text-primary",
            )}
          />
          <span>Scan</span>
        </Link>

        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger asChild>
            <Button
              variant="ghost"
              className="text-muted-foreground hover:text-foreground touch-target flex h-auto flex-col items-center justify-center gap-0.5 rounded-none px-2 py-2 text-[10px] font-medium transition-colors hover:bg-transparent"
              aria-label="Open full navigation menu"
            >
              <Menu className="h-5 w-5" />
              <span>More</span>
            </Button>
          </SheetTrigger>
          <SheetContent
            side="right"
            className="w-[280px] overflow-y-auto p-0 pb-16"
          >
            <SheetHeader className="px-4 pt-4 pb-2">
              <SheetTitle>Asset Tracker</SheetTitle>
            </SheetHeader>
            <div className="px-2 py-2">
              {filteredSections.map((section) => (
                <div key={section.title} className="mb-4">
                  <p className="text-muted-foreground px-3 pb-1.5 text-xs font-semibold tracking-wide uppercase">
                    {section.title}
                  </p>
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      const active = isActivePath(
                        pathname,
                        item.href,
                        item.exact,
                      );
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          onClick={() => setSheetOpen(false)}
                          className={cn(
                            "focus-ring touch-target flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors",
                            active
                              ? "bg-accent text-foreground shadow-[inset_2px_0_0_var(--selection)]"
                              : "text-muted-foreground hover:bg-accent hover:text-foreground",
                          )}
                        >
                          <Icon className="h-5 w-5 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {user && (
              <>
                <Separator className="mx-3" />
                <div className="px-2 py-3">
                  <p className="text-muted-foreground px-3 pb-2 text-xs font-semibold tracking-wide uppercase">
                    Account
                  </p>
                  <div className="mb-2 px-3">
                    <p className="text-sm font-medium">
                      {user.firstname} {user.lastname}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {user.email || user.username}
                    </p>
                  </div>
                  <div className="space-y-0.5">
                    <Link
                      href={`/user/${user.id}/settings`}
                      onClick={() => setSheetOpen(false)}
                      className="touch-target text-muted-foreground hover:bg-accent hover:text-foreground flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors"
                    >
                      <Settings className="h-5 w-5 shrink-0" />
                      Settings
                    </Link>
                    <Link
                      href={`/user/${user.id}/edit`}
                      onClick={() => setSheetOpen(false)}
                      className="touch-target text-muted-foreground hover:bg-accent hover:text-foreground flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors"
                    >
                      <UserPen className="h-5 w-5 shrink-0" />
                      Edit Profile
                    </Link>
                    <button
                      onClick={async () => {
                        setSheetOpen(false);
                        await clearQueueOnSignOut();
                        await signOut();
                        clearIdleActivity();
                        // A full load drops all client state of the previous user.
                        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                        window.location.assign("/login");
                      }}
                      className="focus-ring touch-target text-destructive hover:bg-destructive/10 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors"
                    >
                      <LogOut className="h-5 w-5 shrink-0" />
                      Sign Out
                    </button>
                  </div>
                </div>
              </>
            )}
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  );
}
