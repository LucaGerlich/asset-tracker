import { redirect } from "next/navigation";
import { getLegalLinks } from "@/lib/legal-links";
import { getOrganizationContext } from "@/lib/organization-context";
import LoginForm from "./LoginForm";

export default async function LoginPage() {
  // Checked here and not in the proxy, which only sees that a cookie exists:
  // an account that may no longer be used must get the form, not a loop.
  if ((await getOrganizationContext().catch(() => null))?.userId) {
    redirect("/dashboard");
  }

  const isDemo = process.env.DEMO_MODE === "true";
  const microsoftEnabled = !!(
    process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET
  );
  const googleEnabled = !!(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
  );

  return (
    <LoginForm
      isDemo={isDemo}
      microsoftEnabled={microsoftEnabled}
      googleEnabled={googleEnabled}
      legalLinks={getLegalLinks()}
    />
  );
}
