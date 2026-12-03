import { requirePageAccess } from "@/lib/page-guards";
import UserCreateForm from "./ui/UserCreateForm";

export default async function Page() {
  await requirePageAccess({ permission: "user:create" });

  return <UserCreateForm />;
}
