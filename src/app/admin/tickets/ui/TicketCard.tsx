"use client";

import { useDraggable } from "@dnd-kit/core";
import { Clock, User } from "lucide-react";
import { Ticket } from "@/types/ticket";
import { LocalDate } from "@/components/LocalDate";

interface TicketCardProps {
  ticket: Ticket;
  onClick: () => void;
}

const PRIORITY_COLORS = {
  low: "bg-secondary text-secondary-foreground dot-gray",
  medium: "bg-secondary text-secondary-foreground dot-blue",
  high: "bg-secondary text-secondary-foreground dot-amber",
  urgent: "bg-secondary text-secondary-foreground dot-red",
};

export function TicketCard({ ticket, onClick }: TicketCardProps) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: ticket.id,
    });

  const style = transform
    ? {
        transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
      }
    : undefined;

  const priorityColor =
    PRIORITY_COLORS[ticket.priority as keyof typeof PRIORITY_COLORS] ||
    PRIORITY_COLORS.medium;

  return (
    <button
      type="button"
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      onClick={onClick}
      className={`focus-ring bg-card cursor-pointer rounded-lg border p-4 text-left shadow-sm transition-all hover:shadow-md ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      <div className="mb-2 flex items-start justify-between">
        <h4 className="line-clamp-2 text-sm font-medium">{ticket.title}</h4>
        <span
          className={`ml-2 rounded-full border px-2 py-0.5 text-xs font-medium ${priorityColor}`}
        >
          {ticket.priority}
        </span>
      </div>

      {ticket.description && (
        <p className="text-muted-foreground mb-3 line-clamp-2 text-xs">
          {ticket.description}
        </p>
      )}

      <div className="text-muted-foreground flex items-center justify-between text-xs">
        <div className="flex items-center gap-1">
          <User className="h-3 w-3" />
          <span>
            {ticket.creator.firstname} {ticket.creator.lastname}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Clock className="h-3 w-3" />
          <span>
            <LocalDate value={ticket.createdAt} />
          </span>
        </div>
      </div>

      {ticket.assignee && (
        <div className="mt-2 flex items-center gap-1 text-xs">
          <span className="text-muted-foreground">Assigned to:</span>
          <span className="font-medium">
            {ticket.assignee.firstname} {ticket.assignee.lastname}
          </span>
        </div>
      )}
    </button>
  );
}
