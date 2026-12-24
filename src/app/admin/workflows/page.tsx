import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import { allowsFeature } from "@/lib/entitlements-shared";
import WorkflowsPageClient from "./ui/WorkflowsPageClient";
import prisma from "@/lib/prisma";
import { getUserOptions } from "@/lib/data";
import { assignableUsers } from "@/lib/user-status";

export const metadata = {
  title: "Admin - Automation Rules",
  description: "Manage automation rules and workflows",
};

export default async function WorkflowsPage() {
  const ctx = await requirePageAccess({});
  // Without the feature the rules stay listed, deactivatable and deletable.
  const canEdit = allowsFeature(ctx.entitlements, "workflow_automation");

  const organizationId = ctx.organization?.id;
  const [users, statuses, webhooks] = organizationId
    ? await Promise.all([
        getUserOptions(),
        prisma.statusType.findMany({
          where: { organizationId },
          select: { statustypeid: true, statustypename: true },
          orderBy: { statustypename: "asc" },
        }),
        prisma.webhook.findMany({
          where: { organizationId },
          select: { id: true, name: true, isActive: true },
          orderBy: { name: "asc" },
        }),
      ])
    : [[], [], []];
  const options = {
    currentUserId: ctx.userId,
    people: assignableUsers(users).map((u) => ({
      value: u.userid,
      label: `${u.firstname} ${u.lastname}`,
    })),
    statuses: statuses.map((s) => ({
      value: s.statustypeid,
      label: s.statustypename,
    })),
    webhooks: webhooks.map((w) => ({
      value: w.id,
      label: w.isActive ? w.name : `${w.name} (switched off)`,
    })),
  };

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "Automation Rules" },
        ]}
      />
      <div className="mt-6">
        <WorkflowsPageClient canEdit={canEdit} options={options} />
      </div>
    </div>
  );
}
