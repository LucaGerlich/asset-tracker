"use client";

import { Clock, MessageSquare, User } from "lucide-react";
import { Ticket } from "@/types/ticket";

interface TicketListProps {
  tickets: Ticket[];
  onTicketClick: (ticket: Ticket) => void;
}

const STATUS_CONFIG = {
  new: {
    label: "New",
    color: "bg-secondary text-secondary-foreground dot-blue",
  },
  in_progress: {
    label: "In Progress",
    color: "bg-secondary text-secondary-foreground dot-amber",
  },
  completed: {
    label: "Completed",
    color: "bg-secondary text-secondary-foreground dot-green",
  },
  cancelled: {
    label: "Cancelled",
    color: "bg-secondary text-secondary-foreground dot-gray",
  },
};

const PRIORITY_CONFIG = {
  low: { color: "bg-secondary text-secondary-foreground dot-gray" },
  medium: { color: "bg-secondary text-secondary-foreground dot-blue" },
  high: { color: "bg-secondary text-secondary-foreground dot-amber" },
  urgent: { color: "bg-secondary text-secondary-foreground dot-red" },
};

export function TicketList({ tickets, onTicketClick }: TicketListProps) {
  if (tickets.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center">
        <p className="text-muted-foreground">
          No tickets yet. Create your first ticket to get started.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {tickets.map((ticket) => {
        const status =
          STATUS_CONFIG[ticket.status as keyof typeof STATUS_CONFIG] ||
          STATUS_CONFIG.new;
        const priority =
          PRIORITY_CONFIG[ticket.priority as keyof typeof PRIORITY_CONFIG] ||
          PRIORITY_CONFIG.medium;

        return (
          <button
            type="button"
            key={ticket.id}
            onClick={() => onTicketClick(ticket)}
            className="focus-ring bg-card hover:bg-accent/50 shadow-border cursor-pointer rounded-lg p-4 text-left transition-all"
          >
            <div className="mb-2 flex items-start justify-between">
              <h3 className="text-lg font-semibold">{ticket.title}</h3>
              <div className="flex gap-2">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${priority.color}`}
                >
                  {ticket.priority}
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${status.color}`}
                >
                  {status.label}
                </span>
              </div>
            </div>

            {ticket.description && (
              <p className="text-muted-foreground mb-3 line-clamp-2 text-sm">
                {ticket.description}
              </p>
            )}

            <div className="text-muted-foreground flex items-center justify-between text-xs">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  <span>{new Date(ticket.createdAt).toLocaleDateString()}</span>
                </div>
                {ticket.comments.length > 0 && (
                  <div className="flex items-center gap-1">
                    <MessageSquare className="h-3 w-3" />
                    <span>
                      {ticket.comments.length} comment
                      {ticket.comments.length !== 1 ? "s" : ""}
                    </span>
                  </div>
                )}
              </div>
              {ticket.assignee && (
                <div className="flex items-center gap-1">
                  <User className="h-3 w-3" />
                  <span>
                    Assigned to: {ticket.assignee.firstname}{" "}
                    {ticket.assignee.lastname}
                  </span>
                </div>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
