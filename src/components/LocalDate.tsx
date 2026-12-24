"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * A date in the reader's format. The server knows neither their time zone nor
 * their locale, so it renders the plain UTC day and the browser replaces it
 * once the page is interactive.
 */
export function LocalDate({
  value,
  format = "date",
}: {
  value: Date | string;
  /** "day" is a stored calendar day, which no time zone may shift. */
  format?: "date" | "datetime" | "day";
}) {
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const date = new Date(value);
  const local = () => {
    if (format === "datetime") return date.toLocaleString();
    if (format === "day") {
      return date.toLocaleDateString(undefined, { timeZone: "UTC" });
    }
    return date.toLocaleDateString();
  };
  return (
    <time dateTime={date.toISOString()}>
      {inBrowser ? local() : date.toISOString().slice(0, 10)}
    </time>
  );
}
