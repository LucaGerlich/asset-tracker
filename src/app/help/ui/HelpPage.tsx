"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ChevronDown, Search } from "lucide-react";
import { isTabVisible } from "@/lib/settings-tabs";
import { getHelpSections } from "./help-content";
import type { HelpVisibility } from "./help-types";

interface HelpPageProps {
  isAdmin: boolean;
  userId: string;
  permissions: string[];
  isSuperAdmin: boolean;
  billingEnabled: boolean;
}

/** A settings link is useful only if the viewer can see the tab it opens. */
function opensVisibleTab(
  href: string,
  context: Parameters<typeof isTabVisible>[1],
): boolean {
  const tab = href.split("/admin/settings?tab=")[1];
  return !tab || isTabVisible(tab, context);
}

export default function HelpPage({
  isAdmin,
  userId,
  permissions,
  isSuperAdmin,
  billingEnabled,
}: HelpPageProps) {
  const [searchQuery, setSearchQuery] = useState("");

  const filteredSections = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();

    const canSee = (entry: HelpVisibility) =>
      isAdmin ||
      (!entry.adminOnly &&
        (!entry.permission || permissions.includes(entry.permission)));

    return getHelpSections(userId)
      .filter(canSee)
      .map((section) => ({
        ...section,
        items: section.items
          .filter(canSee)
          .filter(
            (item) =>
              !query ||
              item.question.toLowerCase().includes(query) ||
              item.answer.toLowerCase().includes(query),
          )
          .map((item) => ({
            ...item,
            links: item.links?.filter(
              (link) =>
                canSee(link) &&
                opensVisibleTab(link.href, { isSuperAdmin, billingEnabled }),
            ),
          })),
      }))
      .filter((section) => section.items.length > 0);
  }, [searchQuery, isAdmin, userId, permissions, isSuperAdmin, billingEnabled]);

  const totalItems = filteredSections.reduce(
    (sum, s) => sum + s.items.length,
    0,
  );

  return (
    <div className="mx-auto max-w-3xl pb-12">
      <div className="mb-8">
        <h1 className="text-title">Help & FAQ</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Find answers to common questions about Asset Tracker
        </p>
      </div>

      {/* Search */}
      <div className="relative mb-6">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
        <Input
          type="search"
          placeholder="Search help topics..."
          className="pl-10"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        {searchQuery && (
          <p className="text-muted-foreground mt-1.5 text-xs">
            {totalItems} result{totalItems !== 1 ? "s" : ""} found
          </p>
        )}
      </div>

      {/* Sections */}
      <div className="space-y-6">
        {filteredSections.map((section) => (
          <div key={section.title}>
            <div className="mb-3">
              <h2 className="text-base font-semibold">{section.title}</h2>
              <p className="text-muted-foreground text-xs">
                {section.description}
              </p>
            </div>

            <div className="shadow-border divide-y rounded-lg">
              {section.items.map((item) => (
                <Collapsible key={item.question}>
                  <CollapsibleTrigger className="group hover:bg-accent/50 flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium transition-colors">
                    {item.question}
                    <ChevronDown className="text-muted-foreground h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180" />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="border-t px-4 py-3">
                      <p className="text-muted-foreground text-sm leading-relaxed">
                        {item.answer}
                      </p>
                      {item.links && item.links.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {item.links.map((link) => (
                            <Link
                              key={link.href}
                              href={link.href}
                              className="text-primary text-xs font-medium hover:underline"
                            >
                              {link.label} &rarr;
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Footer */}
      <div className="shadow-border mt-8 rounded-lg p-4 text-center">
        <p className="text-sm font-medium">Still need help?</p>
        <p className="text-muted-foreground mt-1 text-xs">
          Create a support ticket and we&apos;ll get back to you.
        </p>
        <Link
          href="/user/tickets"
          className="text-primary mt-2 inline-block text-sm font-medium hover:underline"
        >
          Create Ticket &rarr;
        </Link>
      </div>
    </div>
  );
}
