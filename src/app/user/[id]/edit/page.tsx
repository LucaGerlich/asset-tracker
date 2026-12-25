import { notFound } from "next/navigation";
import { getUserById, isUserDirectoryLinked } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";
import { requirePageAccess } from "@/lib/page-guards";
import { getUserEditOptions } from "./data";
import UserEditForm from "./ui/UserEditForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Edit User",
};

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const viewer = await requirePageAccess({ selfId: params.id });
  // Fetched in its own try/catch so a scoped miss maps to notFound() without
  // risking swallowing requireAuth()'s redirect.
  let user;
  try {
    user = await getUserById(params.id, {
      id: viewer.userId,
      isAdmin: viewer.isAdmin,
      departmentId: viewer.departmentId,
      organizationId: viewer.organization?.id,
    });
  } catch {
    notFound();
  }
  const session = await requireAuth();
  const { allRoles, userRoles, departments } = await getUserEditOptions(
    session.user.organizationId ?? null,
    params.id,
  );
  const directoryLinked = session.user.isAdmin
    ? await isUserDirectoryLinked(params.id)
    : false;
  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Users", href: "/user" },
          { label: "Edit" },
        ]}
      />
      <UserEditForm
        initial={user}
        isAdmin={!!session.user.isAdmin}
        isSelf={session.user.id === params.id}
        directoryLinked={directoryLinked}
        initialRoles={allRoles}
        initialUserRoles={userRoles}
        initialDepartments={departments}
      />
    </>
  );
}
