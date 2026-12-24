import { redirect } from "next/navigation";
import Breadcrumb from "@/components/Breadcrumb";
import TeamInvitationsClient from "./ui/TeamInvitationsClient";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Admin - Team Management",
  description: "Manage team invitations and members",
};

export default async function TeamPage() {
  const session = await requireAuth();

  if (!session.user.isAdmin) {
    redirect("/dashboard");
  }

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "Team" },
        ]}
      />
      <div className="mt-6">
        <TeamInvitationsClient />
      </div>
    </div>
  );
}
