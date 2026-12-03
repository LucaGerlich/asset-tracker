import { requireAuth } from "@/lib/auth-guards";
import ApiDocsClient from "./ui/ApiDocsClient";

export default async function Page() {
  await requireAuth();

  return <ApiDocsClient />;
}
