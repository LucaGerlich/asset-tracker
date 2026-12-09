"use client";

import { useState } from "react";
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { TicketColumn } from "./TicketColumn";
import { TicketCard } from "./TicketCard";
import { TicketModal } from "./TicketModal";
import { toast } from "sonner";
import { Ticket } from "@/types/ticket";

interface AdminUser {
  userid: string;
  username: string | null;
  firstname: string;
  lastname: string;
}

interface KanbanBoardProps {
  tickets: Ticket[];
  adminUsers: AdminUser[];
}

const STATUSES = [
  { id: "new", label: "New", color: "bg-signal-blue" },
  { id: "in_progress", label: "In Progress", color: "bg-signal-amber" },
  { id: "completed", label: "Completed", color: "bg-signal-green" },
];

export default function KanbanBoard({
  tickets: initialTickets,
  adminUsers,
}: KanbanBoardProps) {
  const [tickets, setTickets] = useState<Ticket[]>(initialTickets);
  const [activeTicket, setActiveTicket] = useState<Ticket | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
  );

  const handleDragStart = (event: DragStartEvent) => {
    const ticket = tickets.find((t) => t.id === event.active.id);
    setActiveTicket(ticket || null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveTicket(null);

    if (!over || active.id === over.id) return;

    const ticketId = active.id as string;
    const newStatus = over.id as string;

    setTickets((prevTickets) =>
      prevTickets.map((ticket) =>
        ticket.id === ticketId ? { ...ticket, status: newStatus } : ticket,
      ),
    );

    try {
      const response = await fetch(`/api/tickets/${ticketId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: newStatus }),
      });

      if (!response.ok) {
        throw new Error("Failed to update ticket");
      }

      const updatedTicket = await response.json();

      setTickets((prevTickets) =>
        prevTickets.map((ticket) =>
          ticket.id === ticketId ? updatedTicket : ticket,
        ),
      );

      toast.success("Ticket status updated");
    } catch (error) {
      console.error("Error updating ticket:", error);
      setTickets(initialTickets);
      toast.error("Failed to update ticket status");
    }
  };

  const handleUpdateTicket = async (
    ticketId: string,
    updates: Partial<Ticket>,
  ) => {
    try {
      const response = await fetch(`/api/tickets/${ticketId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(updates),
      });

      if (!response.ok) {
        throw new Error("Failed to update ticket");
      }

      const updatedTicket = await response.json();

      setTickets((prevTickets) =>
        prevTickets.map((ticket) =>
          ticket.id === ticketId ? updatedTicket : ticket,
        ),
      );

      toast.success("Ticket updated");
      return updatedTicket;
    } catch (error) {
      console.error("Error updating ticket:", error);
      toast.error("Failed to update ticket");
      throw error;
    }
  };

  const handleAddComment = async (ticketId: string, comment: string) => {
    try {
      const response = await fetch(`/api/tickets/${ticketId}/comments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ comment }),
      });

      if (!response.ok) {
        throw new Error("Failed to add comment");
      }

      const newComment = await response.json();

      setTickets((prevTickets) =>
        prevTickets.map((ticket) =>
          ticket.id === ticketId
            ? { ...ticket, comments: [...ticket.comments, newComment] }
            : ticket,
        ),
      );

      toast.success("Comment added");
      return newComment;
    } catch (error) {
      console.error("Error adding comment:", error);
      toast.error("Failed to add comment");
      throw error;
    }
  };

  const getTicketsByStatus = (status: string) => {
    return tickets.filter((ticket) => ticket.status === status);
  };

  return (
    <>
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {STATUSES.map((status) => (
            <TicketColumn
              key={status.id}
              id={status.id}
              label={status.label}
              color={status.color}
              tickets={getTicketsByStatus(status.id)}
              onTicketClick={(ticket) => setSelectedTicket(ticket)}
            />
          ))}
        </div>

        <DragOverlay>
          {activeTicket ? (
            <div className="opacity-80">
              <TicketCard ticket={activeTicket} onClick={() => {}} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {selectedTicket && (
        <TicketModal
          ticket={selectedTicket}
          adminUsers={adminUsers}
          onClose={() => setSelectedTicket(null)}
          onUpdate={handleUpdateTicket}
          onAddComment={handleAddComment}
        />
      )}
    </>
  );
}
