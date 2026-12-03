"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/auth-client";
import { clearIdleActivity } from "@/lib/idle-logout";
import { clearQueueOnSignOut } from "@/lib/offline-queue";

export default function SignOutButton() {
  const [isSigningOut, setIsSigningOut] = useState(false);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await clearQueueOnSignOut();
      await signOut();
      clearIdleActivity();
      // A full load drops all client state of the previous user.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login");
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      disabled={isSigningOut}
      onClick={handleSignOut}
    >
      Sign out
    </Button>
  );
}
