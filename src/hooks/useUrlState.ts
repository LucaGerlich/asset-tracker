"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

function readState<T extends Record<string, string>>(
  defaults: T,
  params: URLSearchParams,
): T {
  const state: Record<string, string> = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const value = params.get(key);
    if (value !== null) state[key] = value;
  }
  return state as T;
}

/**
 * Keeps a record of string values in the URL search parameters.
 *
 * - The initial value comes from the URL, falling back to `defaults`.
 * - Local state is the source of truth while the page is open, so typing is
 *   never overwritten by a URL value that has not caught up yet.
 * - Each update is written with `window.history.replaceState`, which Next.js
 *   integrates with the router without a server round-trip. Values equal to
 *   their default are left out; unrelated parameters are kept.
 * - Back and forward navigation re-reads the URL.
 */
export function useUrlState<T extends Record<string, string>>(
  defaults: T,
): [T, (updates: Partial<T>) => void] {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const [state, setState] = useState<T>(() =>
    readState(defaults, new URLSearchParams(searchParams.toString())),
  );

  const stateRef = useRef(state);
  const defaultsRef = useRef(defaults);
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    defaultsRef.current = defaults;
    pathnameRef.current = pathname;
  });

  useEffect(() => {
    const onPopState = () => {
      const next = readState(
        defaultsRef.current,
        new URLSearchParams(window.location.search),
      );
      stateRef.current = next;
      setState(next);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const setUrlState = useCallback((updates: Partial<T>) => {
    const next = { ...stateRef.current, ...updates } as T;
    stateRef.current = next;
    setState(next);

    const params = new URLSearchParams(window.location.search);
    const defs = defaultsRef.current;
    for (const key of Object.keys(defs)) {
      if (next[key] === defs[key]) params.delete(key);
      else params.set(key, next[key]);
    }
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      qs ? `${pathnameRef.current}?${qs}` : pathnameRef.current,
    );
  }, []);

  return [state, setUrlState];
}
