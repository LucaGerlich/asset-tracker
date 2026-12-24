"use client";

import { useCallback, useEffect, useState } from "react";
import { Ticket } from "@/types/ticket";

/**
 * The tickets of a ticket view. An open ticket window derives its ticket from
 * this list, so it follows every change, also the ones of a reload.
 */
export function useTicketList(initialTickets: Ticket[]) {
  const [tickets, setTickets] = useState<Ticket[]>(initialTickets);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    setTickets(initialTickets);
  }, [initialTickets]);

  /** Refreshes the tickets already shown, with what others wrote since. */
  const reload = useCallback(async () => {
    try {
      const response = await fetch("/api/tickets");
      if (!response.ok) return;
      const fresh: Ticket[] = await response.json();
      const byId = new Map(fresh.map((ticket) => [ticket.id, ticket]));
      setTickets((current) =>
        current.map((ticket) => byId.get(ticket.id) ?? ticket),
      );
    } catch {
      // The list stays as it is; the next reload tries again.
    }
  }, []);

  // Coming back to an open ticket shows the replies written meanwhile.
  useEffect(() => {
    if (!selectedId) return;
    void reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [selectedId, reload]);

  return {
    tickets,
    setTickets,
    reload,
    selectedTicket: tickets.find((ticket) => ticket.id === selectedId) ?? null,
    selectTicket: (ticket: Ticket | null) => setSelectedId(ticket?.id ?? null),
  };
}
