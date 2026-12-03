"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { toast } from "sonner";
import {
  IDLE_ACTIVITY_KEY,
  afterFailedSignOut,
  IDLE_WARNING_SECONDS,
  clearIdleActivity,
  effectiveLastActivity,
  idleState,
} from "@/lib/idle-logout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const WRITE_INTERVAL_MS = 5_000;
const CHECK_INTERVAL_MS = 15_000;
const ACTIVITY_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "scroll",
  "touchstart",
] as const;

function readLastActivity(): number | null {
  try {
    const raw = window.localStorage.getItem(IDLE_ACTIVITY_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function writeLastActivity(timestamp: number): void {
  try {
    window.localStorage.setItem(IDLE_ACTIVITY_KEY, String(timestamp));
  } catch {
    // Storage can be blocked; the tab then falls back to its own clock.
  }
}

function leaveToLogin(): void {
  clearIdleActivity();
  // A full load drops all client state and the stale layout props.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/login?reason=idle");
}

/** Signs out and leaves; resolves false when the user is still signed in. */
async function signOutAndLeave(): Promise<boolean> {
  try {
    const result = await authClient.signOut();
    if (!result?.error) {
      leaveToLogin();
      return true;
    }
  } catch {
    // Treated like a failed call below.
  }
  // The call failed. If the session is already gone (another tab signed out
  // first) the user is out; if we cannot tell, assume it still exists.
  let hasSession = true;
  try {
    const session = await authClient.getSession();
    hasSession = !session.error && session.data !== null;
  } catch {
    hasSession = true;
  }
  if (afterFailedSignOut(hasSession) === "leave") {
    leaveToLogin();
    return true;
  }
  return false;
}

/**
 * Signs the user out after the organization's idle time.
 *
 * Browser-side only: the clock lives in the browser, so it does not end a
 * session whose cookie is used elsewhere or whose tab was never open. The
 * upgrade path is a server-side last-activity check on the session.
 * All tabs share one timestamp in localStorage, so activity in any tab counts.
 */
interface IdleLogoutProps {
  minutes: number;
  /** Start of the current session in ms; the clock never looks further back. */
  sessionStartedAt: number | null;
}

export function IdleLogout({ minutes, sessionStartedAt }: IdleLogoutProps) {
  const [warning, setWarning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(IDLE_WARNING_SECONDS);
  const signingOut = useRef(false);
  const lastWrite = useRef(0);
  // Fallback clock when localStorage is unavailable.
  const memoryActivity = useRef(0);

  const lastActivity = useCallback(
    () =>
      effectiveLastActivity(
        readLastActivity() ?? (memoryActivity.current || null),
        sessionStartedAt,
        Date.now(),
      ),
    [sessionStartedAt],
  );

  const recordActivity = useCallback((force = false) => {
    const now = Date.now();
    if (!force && now - lastWrite.current < WRITE_INTERVAL_MS) return;
    lastWrite.current = now;
    memoryActivity.current = now;
    writeLastActivity(now);
  }, []);

  const evaluate = useCallback(() => {
    if (signingOut.current) return;
    const now = Date.now();
    const last = lastActivity();
    const state = idleState(now, last, minutes);
    if (state === "expired") {
      signingOut.current = true;
      setWarning(false);
      void signOutAndLeave().then((left) => {
        if (left) return;
        // Stay on the page; the next evaluation is still "expired" and retries.
        signingOut.current = false;
        toast.error("Signing out failed, retrying", { id: "idle-signout" });
      });
      return;
    }
    setWarning(state === "warning");
    if (state === "warning") {
      setSecondsLeft(
        Math.max(0, Math.ceil((last + minutes * 60_000 - now) / 1000)),
      );
    }
  }, [lastActivity, minutes]);

  useEffect(() => {
    // The stored time never predates the session: a time left over from an
    // earlier session (or none at all) is replaced by the session start, or by
    // now, so every tab agrees.
    const stored = readLastActivity();
    const start = effectiveLastActivity(stored, sessionStartedAt, Date.now());
    memoryActivity.current = start;
    if (stored !== start) writeLastActivity(start);
    // Deferred so a reload after the limit expires immediately.
    const first = window.setTimeout(evaluate, 0);

    const onActivity = () => recordActivity();
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true });
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") evaluate();
    };
    document.addEventListener("visibilitychange", onVisible);
    const interval = window.setInterval(evaluate, CHECK_INTERVAL_MS);

    return () => {
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, onActivity);
      }
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(interval);
      window.clearTimeout(first);
    };
  }, [evaluate, recordActivity, sessionStartedAt]);

  // While the warning is open, tick every second so the countdown is true and
  // the sign-out is not up to 15 seconds late.
  useEffect(() => {
    if (!warning) return;
    const tick = window.setInterval(evaluate, 1_000);
    return () => window.clearInterval(tick);
  }, [warning, evaluate]);

  const stay = () => {
    recordActivity(true);
    setWarning(false);
  };

  return (
    <Dialog open={warning} onOpenChange={(open) => !open && stay()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Are you still there?</DialogTitle>
          <DialogDescription>
            You will be signed out in {secondsLeft} seconds because there has
            been no activity.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={stay}>Stay signed in</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
