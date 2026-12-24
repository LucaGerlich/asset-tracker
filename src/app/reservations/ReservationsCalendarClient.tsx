"use client";

import dynamic from "next/dynamic";
import type { BookingCalendarProps } from "@/components/BookingCalendar";
import { Skeleton } from "@/components/ui/skeleton";

// The month, today and the day of each booking depend on the reader's locale
// and time zone, which the server does not know.
const BookingCalendar = dynamic(() => import("@/components/BookingCalendar"), {
  ssr: false,
  loading: () => <Skeleton className="h-[34rem] w-full" />,
});

export default function ReservationsCalendarClient({
  reservations,
}: {
  reservations: BookingCalendarProps["reservations"];
}) {
  return <BookingCalendar reservations={reservations} />;
}
