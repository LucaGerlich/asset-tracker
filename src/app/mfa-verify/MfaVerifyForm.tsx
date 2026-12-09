"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";

export default function MfaVerifyForm() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [useBackupCode, setUseBackupCode] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);

    try {
      // Use BetterAuth's two-factor verification
      const verifyFn = useBackupCode
        ? authClient.twoFactor.verifyBackupCode
        : authClient.twoFactor.verifyTotp;
      const result = await verifyFn({ code: code.trim() });

      if (result?.error) {
        setError(
          useBackupCode
            ? "Invalid backup code. Please try again."
            : "Invalid verification code. Please try again.",
        );
        setIsLoading(false);
      } else {
        // A full load gives the new session fresh layout props (no state of
        // an earlier session survives a soft navigation).
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/dashboard");
      }
    } catch (err) {
      console.error("MFA verification error:", err);
      setError("An error occurred during verification");
      setIsLoading(false);
    }
  };

  return (
    <div className="bg-background flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-semibold">
            Two-Factor Authentication
          </CardTitle>
          <CardDescription>
            {useBackupCode
              ? "Enter one of your backup codes to continue"
              : "Enter the 6-digit code from your authenticator app"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="code">
                {useBackupCode ? "Backup Code" : "Verification Code"}
              </Label>
              <Input
                id="code"
                type="text"
                placeholder={useBackupCode ? "Enter backup code" : "000000"}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={isLoading}
                autoComplete="one-time-code"
                inputMode={useBackupCode ? "text" : "numeric"}
                maxLength={useBackupCode ? 20 : 6}
                required

                autoFocus
              />
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription className="text-foreground">
                  {error}
                </AlertDescription>
              </Alert>
            )}

            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? "Verifying..." : "Verify"}
            </Button>

            <div className="text-center">
              <Button
                type="button"
                variant="link"
                className="text-muted-foreground hover:text-foreground text-sm underline"
                onClick={() => {
                  setUseBackupCode(!useBackupCode);
                  setCode("");
                  setError("");
                }}
              >
                {useBackupCode
                  ? "Use authenticator app instead"
                  : "Use a backup code instead"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
