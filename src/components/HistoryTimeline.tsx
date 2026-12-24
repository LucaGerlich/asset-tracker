"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  changesByField,
  changeSides,
  customFieldKeys,
} from "@/lib/audit-change";
import { LocalDate } from "@/components/LocalDate";
import {
  UserPlus,
  UserMinus,
  Edit,
  Plus,
  Trash2,
  History,
  ArrowRightLeft,
  Undo2,
  User,
  Clock,
} from "lucide-react";

export interface HistoryEntry {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  details: string | null;
  createdAt: Date | string;
  user: {
    userid: string;
    username: string | null;
    firstname: string;
    lastname: string;
  } | null;
}

interface HistoryTimelineProps {
  entries: HistoryEntry[];
  entityType: string;
}

function getActionIcon(action: string) {
  switch (action.toUpperCase()) {
    case "CREATE":
      return <Plus className="h-4 w-4" />;
    case "UPDATE":
      return <Edit className="h-4 w-4" />;
    case "DELETE":
      return <Trash2 className="h-4 w-4" />;
    case "ASSIGN":
      return <UserPlus className="h-4 w-4" />;
    case "UNASSIGN":
      return <UserMinus className="h-4 w-4" />;
    case "REVERT":
      return <Undo2 className="h-4 w-4" />;
    case "LOGIN":
    case "LOGOUT":
      return <ArrowRightLeft className="h-4 w-4" />;
    default:
      return <History className="h-4 w-4" />;
  }
}

function getActionColor(action: string) {
  switch (action.toUpperCase()) {
    case "CREATE":
      return "bg-secondary text-secondary-foreground dot-green";
    case "UPDATE":
      return "bg-secondary text-secondary-foreground dot-blue";
    case "DELETE":
      return "bg-secondary text-secondary-foreground dot-red";
    case "ASSIGN":
      return "bg-secondary text-secondary-foreground dot-purple";
    case "UNASSIGN":
      return "bg-secondary text-secondary-foreground dot-amber";
    case "REVERT":
      return "bg-secondary text-secondary-foreground dot-amber";
    default:
      return "bg-secondary text-secondary-foreground dot-gray";
  }
}

function formatAction(
  action: string,
  entity: string,
  details: ParsedDetails | null,
) {
  // Check-outs, check-ins and transfers are stored as changes to the asset.
  if (details?.action === "check_in") return `${entity} checked in`;
  if (details?.transferType) return `${entity} transferred`;
  if (details?.checkedOutToType) return `${entity} checked out`;
  // Stored as a new entry on the ticket.
  if (details?.commentId) return `Commented on ${entity}`;
  const toPerson = typeof details?.userId === "string";
  switch (action.toUpperCase()) {
    case "CREATE":
      return `${entity} created`;
    case "UPDATE":
      return `${entity} updated`;
    case "DELETE":
      return `${entity} deleted`;
    case "ASSIGN":
      return toPerson ? "Assigned to user" : "Assigned";
    case "UNASSIGN":
      return toPerson ? "Unassigned from user" : "Unassigned";
    case "REVERT":
      return `Change reverted`;
    case "LOGIN":
      return "User logged in";
    case "LOGOUT":
      return "User logged out";
    default:
      return `${action} - ${entity}`;
  }
}

/** Fields that clutter the diff and should be hidden */
const HIDDEN_FIELDS = new Set([
  "creation_date",
  "createdAt",
  "updatedAt",
  "change_date",
  "organizationId",
  "before",
  "after",
  "changes",
  "comment",
  "statusIds",
  "customFields",
  "keyChanged",
  // Named where the author stands.
  "automationRule",
  // Ids: the entry names what they stand for.
  "userId",
  "fromUserId",
  "assetId",
  "assetIds",
  "checkoutId",
  "commentId",
]);

function formatFieldName(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/_/g, " ")
    .replace(/id$/i, "")
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * A calendar day as the audit log stores it: at midnight UTC for a date column,
 * without a time for a custom field.
 */
const STORED_DAY =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(T00:00:00(\.000)?Z)?$/;
const STORED_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function formatValue(value: unknown): ReactNode {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string" && STORED_DAY.test(value)) {
    return <LocalDate value={value} format="day" />;
  }
  if (
    typeof value === "string" &&
    STORED_MOMENT.test(value) &&
    !Number.isNaN(Date.parse(value))
  ) {
    return <LocalDate value={value} format="datetime" />;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

interface ParsedDetails {
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  changes?: Record<string, { from: unknown; to: unknown }>;
  [key: string]: unknown;
}

function parseDetails(details: string | null): ParsedDetails | null {
  if (!details) return null;
  try {
    return JSON.parse(details);
  } catch {
    return null;
  }
}

/** Render field-level changes (before → after) */
function ChangesDisplay({ details }: { details: ParsedDetails }) {
  if (Array.isArray(details.changes)) return null;

  // Snapshot-style audit log with changes object
  const changes = changesByField(details.changes);
  if (changes) {
    // Custom fields are listed under the names their administrator gave them.
    const custom = customFieldKeys(details);
    const changeEntries = Object.entries(changes).filter(
      ([key]) => Object.hasOwn(custom, key) || !HIDDEN_FIELDS.has(key),
    );

    if (changeEntries.length === 0) return null;

    return (
      <div className="mt-3 space-y-2 border-t pt-3">
        <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
          Changes
        </p>
        {changeEntries.map(([field, change]) => {
          const { from, to } = changeSides(change);
          return (
            <div key={field} className="flex flex-col gap-0.5 text-sm">
              <span className="text-muted-foreground text-xs font-medium">
                {Object.hasOwn(custom, field) ? field : formatFieldName(field)}
              </span>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground bg-muted rounded px-1.5 py-0.5 font-mono text-xs line-through">
                  {formatValue(from)}
                </span>
                <span className="text-muted-foreground text-xs">&rarr;</span>
                <span className="text-foreground bg-muted rounded px-1.5 py-0.5 font-mono text-xs">
                  {formatValue(to)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // Flat details (older audit logs without snapshot)
  const flatEntries = Object.entries(details).filter(
    ([key]) => !HIDDEN_FIELDS.has(key),
  );
  if (flatEntries.length === 0) return null;

  return (
    <div className="mt-3 border-t pt-3">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {flatEntries.map(([key, value]) => (
          <div key={key} className="flex gap-2">
            <dt className="text-muted-foreground capitalize">
              {formatFieldName(key)}:
            </dt>
            <dd className="min-w-0 font-medium break-words">
              {formatValue(value)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Compact "Last edited by" badge — rendered above the timeline.
 * Shows the most recent UPDATE entry's author and date.
 */
function LastEditedSummary({ entries }: { entries: HistoryEntry[] }) {
  // Find the most recent UPDATE (or REVERT) entry
  const lastEdit = entries.find((e) =>
    ["UPDATE", "REVERT"].includes(e.action.toUpperCase()),
  );
  // Find the CREATE entry (earliest, so last in desc-sorted list)
  const createEntry = [...entries]
    .reverse()
    .find((e) => e.action.toUpperCase() === "CREATE");

  if (!lastEdit && !createEntry) return null;

  return (
    <div className="mb-4 flex flex-wrap gap-4 text-sm">
      {createEntry?.user && (
        <div className="bg-muted/50 shadow-border flex items-center gap-2 rounded-md px-3 py-1.5">
          <User className="text-signal-green h-3.5 w-3.5" />
          <span className="text-muted-foreground">Created by</span>
          <Link
            href={`/user/${createEntry.user.userid}`}
            className="text-primary font-medium hover:underline"
          >
            {createEntry.user.firstname} {createEntry.user.lastname}
          </Link>
          <span className="text-muted-foreground">&bull;</span>
          <time className="text-muted-foreground">
            <LocalDate value={createEntry.createdAt} />
          </time>
        </div>
      )}
      {lastEdit?.user && (
        <div className="bg-muted/50 shadow-border flex items-center gap-2 rounded-md px-3 py-1.5">
          <Clock className="text-signal-blue h-3.5 w-3.5" />
          <span className="text-muted-foreground">Last edited by</span>
          <Link
            href={`/user/${lastEdit.user.userid}`}
            className="text-primary font-medium hover:underline"
          >
            {lastEdit.user.firstname} {lastEdit.user.lastname}
          </Link>
          <span className="text-muted-foreground">&bull;</span>
          <time className="text-muted-foreground">
            <LocalDate value={lastEdit.createdAt} format="datetime" />
          </time>
        </div>
      )}
    </div>
  );
}

export default function HistoryTimeline({
  entries,
  entityType,
}: HistoryTimelineProps) {
  if (entries.length === 0) {
    return (
      <div className="py-8 text-center">
        <History className="text-muted-foreground mx-auto mb-3 h-12 w-12" />
        <p className="text-muted-foreground">No history available yet</p>
        <p className="text-muted-foreground text-sm">
          Changes to this {entityType} will appear here
        </p>
      </div>
    );
  }

  return (
    <div>
      <LastEditedSummary entries={entries} />

      <div className="relative">
        {/* Timeline line */}
        <div className="bg-border absolute top-0 bottom-0 left-4 w-0.5" />

        <div className="space-y-6">
          {entries.map((entry) => {
            const details = parseDetails(entry.details);

            return (
              <div key={entry.id} className="relative pl-10">
                {/* Timeline dot */}
                <div
                  className={`absolute left-2 flex h-5 w-5 items-center justify-center rounded-full border-2 ${getActionColor(
                    entry.action,
                  )}`}
                >
                  {getActionIcon(entry.action)}
                </div>

                {/* Content */}
                <div className="bg-card shadow-border rounded-lg p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-medium">
                        {formatAction(entry.action, entry.entity, details)}
                      </p>
                      <p className="text-muted-foreground mt-1 text-sm">
                        {entry.user ? (
                          <>
                            by{" "}
                            <Link
                              href={`/user/${entry.user.userid}`}
                              className="text-primary hover:underline"
                            >
                              {entry.user.firstname} {entry.user.lastname}
                            </Link>
                          </>
                        ) : typeof details?.automationRule === "string" ? (
                          `by the automation rule ${details.automationRule}`
                        ) : (
                          "by the system"
                        )}
                      </p>
                    </div>
                    <time className="text-muted-foreground text-sm whitespace-nowrap">
                      <LocalDate value={entry.createdAt} format="datetime" />
                    </time>
                  </div>

                  {typeof details?.comment === "string" && (
                    <p className="mt-2 text-sm break-words">
                      {details.comment}
                    </p>
                  )}

                  {/* Field-level changes */}
                  {details && <ChangesDisplay details={details} />}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
