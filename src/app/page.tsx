import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

// The app has no landing page: signed-in users go to the dashboard, everyone
// else to the sign-in page.
export default async function Home() {
  let session = null;
  try {
    session = await auth.api.getSession({ headers: await headers() });
  } catch {
    // Ignore auth errors (e.g. stale JWT) and treat the visitor as signed out.
  }

  redirect(session?.user ? "/dashboard" : "/login");
}
