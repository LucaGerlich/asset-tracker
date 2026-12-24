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
import { TICKET_STATUSES, ticketStatus } from "@/lib/ticket-options";
import { useTicketList } from "@/hooks/useTicketList";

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

export default function KanbanBoard({
  tickets: initialTickets,
  adminUsers,
}: KanbanBoardProps) {
  const { tickets, setTickets, reload, selectedTicket, selectTicket } =
    useTicketList(initialTickets);
  const [activeTicket, setActiveTicket] = useState<Ticket | null>(null);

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
      void reload();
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

      void reload();
      toast.success("Comment added");
      return newComment;
    } catch (error) {
      console.error("Error adding comment:", error);
      toast.error("Failed to add comment");
      throw error;
    }
  };

  const getTicketsByStatus = (status: string) => {
    return tickets.filter((ticket) => ticketStatus(ticket.status) === status);
  };

  return (
    <>
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
          {TICKET_STATUSES.map((status) => (
            <TicketColumn
              key={status.value}
              id={status.value}
              label={status.label}
              color={status.column}
              tickets={getTicketsByStatus(status.value)}
              onTicketClick={selectTicket}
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
          onClose={() => selectTicket(null)}
          onUpdate={handleUpdateTicket}
          onAddComment={handleAddComment}
        />
      )}
    </>
  );
}
