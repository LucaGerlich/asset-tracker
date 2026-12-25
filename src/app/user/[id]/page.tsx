import { LocalDate } from "@/components/LocalDate";
import { personHistoryWhere } from "@/lib/person-history";
import Link from "next/link";
import { notFound } from "next/navigation";
import UserResources from "./ui/UserResources";
import Breadcrumb from "@/components/Breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import HistoryTimeline from "@/components/HistoryTimeline";
import prisma from "@/lib/prisma";
import { requirePageAccess } from "@/lib/page-guards";
import { seatLicenceIds } from "@/lib/licence-seats";
import { getOrganizationContext } from "@/lib/organization-context";
import {
  licenceRights,
  NO_LICENCE_RIGHTS,
  presentLicenceRow,
} from "@/lib/licence-key";
import {
  getUserById,
  getUserAssets,
  getAssets,
  getStatus,
  getAccessories,
  getUserAccessoires,
  getLicences,
  getHistory,
} from "@/lib/data";

export const metadata = {
  title: "Asset Tracker - User Details",
  description: "Asset management tool",
};

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const viewer = await requirePageAccess({
    permission: "user:view",
    selfId: params.id,
  });
  // Another person's profile and settings open for admins only
  const canManageProfile = viewer.isAdmin || viewer.userId === params.id;
  const canAssignAccessories = viewer.isAdmin;
  const canAssignLicences = viewer.permissions.has("license:assign");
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
  const [
    allAssets,
    links,
    statuses,
    allAccessoriesRaw,
    userAccLinks,
    licencesRaw,
    userRoles,
    userDepartment,
    checkoutHistory,
  ] = await Promise.all([
    getAssets(),
    getUserAssets(),
    getStatus(),
    getAccessories(),
    getUserAccessoires(),
    getLicences(),
    prisma.userRole.findMany({
      where: { userId: params.id },
      include: { role: { select: { name: true } } },
    }),
    user.departmentId
      ? prisma.department.findUnique({
          where: { id: user.departmentId },
          select: { name: true },
        })
      : null,
    prisma.assetCheckout.findMany({
      where: {
        OR: [{ checkedOutTo: params.id }, { checkedOutBy: params.id }],
      },
      include: {
        asset: { select: { assetid: true, assetname: true, assettag: true } },
        checkedOutByUser: {
          select: { userid: true, firstname: true, lastname: true },
        },
      },
      orderBy: { checkoutDate: "desc" },
      take: 20,
    }),
  ]);
  const allAccessories = allAccessoriesRaw.map((a) => ({
    ...a,
    purchaseprice: a.purchaseprice != null ? Number(a.purchaseprice) : null,
  }));
  // The cache holds rows as stored (key encrypted); present them per caller.
  const orgCtx = await getOrganizationContext();
  const rights = orgCtx ? licenceRights(orgCtx) : NO_LICENCE_RIGHTS;
  const licences = licencesRaw.map((row) => {
    const l = presentLicenceRow(row, rights);
    return {
      ...l,
      purchaseprice: l.purchaseprice != null ? Number(l.purchaseprice) : null,
    };
  });
  const myAssetLinks = links.filter((l) => l.userid === user.userid);
  const myAssets = myAssetLinks
    .map((l) => allAssets.find((a) => a.assetid === l.assetid))
    .filter(Boolean);
  const myAccessories = userAccLinks
    .filter((l) => l.userid === user.userid)
    .map((l) => allAccessories.find((a) => a.accessorieid === l.accessorieid))
    .filter(Boolean);
  // Assigned directly, or held through a seat (an approved request).
  const seatIds = await seatLicenceIds(prisma, user.userid);
  const myLicences = licences.filter(
    (lic) =>
      lic.licenceduserid === user.userid || seatIds.includes(lic.licenceid),
  );

  const historyEntries = await getHistory(personHistoryWhere(params.id));

  const statusById = new Map<string, string>(
    statuses.map((s) => [s.statustypeid, s.statustypename]),
  );
  const statusColor = (name: string | undefined) => {
    const n = (name || "").toLowerCase();
    if (n === "active")
      return "bg-secondary text-secondary-foreground dot-blue";
    if (n === "available")
      return "bg-secondary text-secondary-foreground dot-green";
    if (n === "pending")
      return "bg-secondary text-secondary-foreground dot-amber";
    if (n.includes("lost") || n.includes("stolen"))
      return "bg-secondary text-secondary-foreground dot-red";
    return "bg-secondary text-secondary-foreground dot-gray";
  };

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Users", href: "/user" },
    {
      label: `${user.firstname} ${user.lastname}`,
      href: `/user/${user.userid}`,
    },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />

      <div className="flex h-full w-full flex-col overflow-hidden">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h1 className="text-title">
              {user.firstname} {user.lastname}
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
              {user.email || "No email"}
              {user.username ? ` • @${user.username}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user.isActive === false ? (
              <Badge variant="secondary">Inactive</Badge>
            ) : null}
            {user.isadmin ? (
              <span className="bg-muted text-foreground inline-flex items-center rounded-full px-2 py-1 text-xs font-medium">
                Admin
              </span>
            ) : null}
            {user.canrequest ? (
              <span className="bg-primary/10 text-primary inline-flex items-center rounded-full px-2 py-1 text-xs font-medium">
                Can Request
              </span>
            ) : null}
            {user.accessExpiresAt &&
              (() => {
                const now = new Date();
                const expires = new Date(user.accessExpiresAt);
                const daysLeft = Math.ceil(
                  (expires.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
                );
                const color =
                  daysLeft <= 0
                    ? "bg-secondary text-secondary-foreground dot-gray"
                    : daysLeft <= 7
                      ? "bg-secondary text-secondary-foreground dot-red"
                      : daysLeft <= 30
                        ? "bg-secondary text-secondary-foreground dot-amber"
                        : "bg-secondary text-secondary-foreground dot-green";
                const label =
                  daysLeft <= 0
                    ? "Access Expired"
                    : `Access expires in ${daysLeft}d`;
                return (
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${color}`}
                  >
                    {label}
                  </span>
                );
              })()}
            {userRoles.map((ur) => (
              <Badge key={ur.roleId} variant="secondary">
                {ur.role.name}
              </Badge>
            ))}
            {userDepartment && (
              <Badge variant="outline">{userDepartment.name}</Badge>
            )}
            {canManageProfile && (
              <>
                {/* Settings are personal; there is nothing on another's page. */}
                {viewer.userId === params.id && (
                  <Link
                    href={`/user/${user.userid}/settings`}
                    className="hover:bg-muted shadow-border rounded-md px-3 py-1.5 text-sm font-medium"
                  >
                    Settings
                  </Link>
                )}
                <Link
                  href={`/user/${user.userid}/edit`}
                  className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm font-medium hover:opacity-90"
                >
                  Edit
                </Link>
              </>
            )}
          </div>
        </div>
        <Separator className="my-4" />

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <section className="bg-card shadow-raised col-span-1 rounded-xl p-4">
            <h2 className="text-muted-foreground mb-3 text-sm font-semibold">
              Profile
            </h2>
            <dl className="grid grid-cols-1 gap-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">User ID</dt>
                <dd className="font-medium">{user.userid}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">First Name</dt>
                <dd className="font-medium">{user.firstname}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Last Name</dt>
                <dd className="font-medium">{user.lastname}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Username</dt>
                <dd className="font-medium">{user.username || "-"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Department</dt>
                <dd className="font-medium">{userDepartment?.name || "-"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Roles</dt>
                <dd className="font-medium">
                  {userRoles.length > 0
                    ? userRoles.map((ur) => ur.role.name).join(", ")
                    : "Default"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Language</dt>
                <dd className="font-medium">{user.lan || "-"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Created</dt>
                <dd className="font-medium">
                  {user.creation_date ? (
                    <LocalDate value={user.creation_date} format="datetime" />
                  ) : (
                    "-"
                  )}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Updated</dt>
                <dd className="font-medium">
                  {user.change_date ? (
                    <LocalDate value={user.change_date} format="datetime" />
                  ) : (
                    "-"
                  )}
                </dd>
              </div>
            </dl>
          </section>

          <section className="bg-card shadow-raised col-span-2 rounded-xl p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-muted-foreground text-sm font-semibold">
                Assigned Assets
              </h2>
              <span className="text-muted-foreground text-xs">
                {myAssets.length} total
              </span>
            </div>
            {myAssets.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No assets assigned.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="text-muted-foreground">
                    <TableHead className="font-normal">Name</TableHead>
                    <TableHead className="font-normal">Tag</TableHead>
                    <TableHead className="font-normal">Serial</TableHead>
                    <TableHead className="font-normal">Status</TableHead>
                    <TableHead className="font-normal">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {myAssets.map((a) => (
                    <TableRow key={a.assetid}>
                      <TableCell>
                        <Link
                          href={`/assets/${a.assetid}`}
                          className="text-primary font-medium hover:underline"
                        >
                          {a.assetname}
                        </Link>
                      </TableCell>
                      <TableCell>{a.assettag}</TableCell>
                      <TableCell>{a.serialnumber}</TableCell>
                      <TableCell>
                        {a.statustypeid ? (
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${statusColor(statusById.get(a.statustypeid))}`}
                          >
                            {statusById.get(a.statustypeid)}
                          </span>
                        ) : (
                          "-"
                        )}
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/assets/${a.assetid}`}
                          className="text-muted-foreground hover:underline"
                        >
                          View
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
        </div>

        <section className="bg-card shadow-raised mt-6 rounded-xl p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-muted-foreground text-sm font-semibold">
              Checkout History
            </h2>
            <span className="text-muted-foreground text-xs">
              {checkoutHistory.length} entries
            </span>
          </div>
          {checkoutHistory.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No checkout history.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="text-muted-foreground">
                  <TableHead className="font-normal">Asset</TableHead>
                  <TableHead className="font-normal">Status</TableHead>
                  <TableHead className="font-normal">Checkout Date</TableHead>
                  <TableHead className="font-normal">Return Date</TableHead>
                  <TableHead className="font-normal">Checked Out By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {checkoutHistory.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Link
                        href={`/assets/${c.asset.assetid}`}
                        className="text-primary font-medium hover:underline"
                      >
                        {c.asset.assetname}
                      </Link>
                      {c.asset.assettag ? (
                        <span className="text-muted-foreground ml-1 text-xs">
                          ({c.asset.assettag})
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {c.status === "returned" ? (
                        <Badge className="bg-secondary text-secondary-foreground dot-green">
                          Returned
                        </Badge>
                      ) : c.status === "overdue" ||
                        (c.status === "checked_out" &&
                          c.expectedReturn &&
                          new Date(c.expectedReturn) < new Date()) ? (
                        <Badge className="bg-secondary text-secondary-foreground dot-red">
                          Overdue
                        </Badge>
                      ) : c.status === "checked_out" ? (
                        <Badge className="bg-secondary text-secondary-foreground dot-blue">
                          Checked Out
                        </Badge>
                      ) : (
                        <Badge variant="outline">{c.status}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <LocalDate value={c.checkoutDate} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {c.returnDate ? (
                        <LocalDate value={c.returnDate} />
                      ) : (
                        "\u2014"
                      )}
                    </TableCell>
                    <TableCell>
                      {c.checkedOutByUser.firstname}{" "}
                      {c.checkedOutByUser.lastname}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>

        <UserResources
          user={user}
          accessories={myAccessories}
          licences={myLicences}
          seatLicenceIds={seatIds}
          allAccessories={canAssignAccessories ? allAccessories : []}
          allLicences={canAssignLicences ? licences : []}
          canAssignAccessories={canAssignAccessories}
          canAssignLicences={canAssignLicences}
        />

        <Separator className="my-6" />

        <section className="bg-card shadow-raised rounded-xl p-4">
          <h2 className="text-muted-foreground mb-4 text-sm font-semibold">
            User History
          </h2>
          <HistoryTimeline entries={historyEntries} entityType="user" />
        </section>
      </div>
    </>
  );
}
