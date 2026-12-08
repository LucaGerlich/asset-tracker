/**
 * Whether self-registration is open for a stored `allow_self_registration`
 * value. Outside cloud mode a missing value keeps sign-up open and only
 * "false" closes it; in cloud mode (invite-only pilot) only "true" opens it.
 * Shared by the register route and the settings form, so the form never shows
 * a state the server does not enforce.
 */
export function isSelfRegistrationOpen(
  storedValue: string | null | undefined,
  cloudMode: boolean,
): boolean {
  return cloudMode ? storedValue === "true" : storedValue !== "false";
}
