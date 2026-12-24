import { LocalDate } from "@/components/LocalDate";
import { requirePageAccess } from "@/lib/page-guards";
import Link from "next/link";
import { notFound } from "next/navigation";
import Breadcrumb from "@/components/Breadcrumb";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import prisma from "@/lib/prisma";
import {
  getConsumableById,
  getConsumableCategories,
  getManufacturers,
  getSuppliers,
  getEntityHistory,
  getUserOptions,
} from "@/lib/data";
import HistoryTimeline from "@/components/HistoryTimeline";
import { CustomFieldsCard } from "@/components/CustomFieldsCard";
import EntityAttachments from "@/components/EntityAttachments";
import ConsumableDetailClient from "./ui/ConsumableDetailClient";
import { assignableUsers } from "@/lib/user-status";

export const metadata = {
  title: "Asset Tracker - Consumable Details",
};

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ctx = await requirePageAccess({ permission: "consumable:view" });
  const canEdit = ctx.permissions.has("consumable:edit");
  let consumableRaw;
  try {
    consumableRaw = await getConsumableById(params.id);
  } catch {
    notFound();
  }

  const consumable = {
    ...consumableRaw,
    purchaseprice:
      consumableRaw.purchaseprice != null
        ? Number(consumableRaw.purchaseprice)
        : null,
    purchasedate: consumableRaw.purchasedate
      ? typeof consumableRaw.purchasedate === "string"
        ? consumableRaw.purchasedate
        : consumableRaw.purchasedate.toISOString()
      : null,
    creation_date: consumableRaw.creation_date
      ? typeof consumableRaw.creation_date === "string"
        ? consumableRaw.creation_date
        : consumableRaw.creation_date.toISOString()
      : null,
    change_date: consumableRaw.change_date
      ? typeof consumableRaw.change_date === "string"
        ? consumableRaw.change_date
        : consumableRaw.change_date.toISOString()
      : null,
  };

  const [categories, manufacturers, suppliers, historyEntries] =
    await Promise.all([
      getConsumableCategories(),
      getManufacturers(),
      getSuppliers(),
      getEntityHistory("consumable", params.id),
    ]);

  const categoryName =
    categories.find(
      (c) => c.consumablecategorytypeid === consumable.consumablecategorytypeid,
    )?.consumablecategorytypename ?? "-";
  const manufacturerName =
    manufacturers.find((m) => m.manufacturerid === consumable.manufacturerid)
      ?.manufacturername ?? "-";
  const supplierName =
    suppliers.find((s) => s.supplierid === consumable.supplierid)
      ?.suppliername ?? "-";

  const stockAlert = await prisma.stockAlert.findUnique({
    where: { consumableId: params.id },
  });

  const checkouts = await prisma.consumable_checkouts.findMany({
    where: { consumableId: params.id },
    orderBy: { checkedOutAt: "desc" },
    take: 50,
    include: {
      user: {
        select: { userid: true, firstname: true, lastname: true },
      },
    },
  });

  const users = canEdit ? assignableUsers(await getUserOptions()) : [];

  const stockStatus = (() => {
    const qty = consumable.quantity ?? 0;
    const min = consumable.minQuantity ?? 0;
    if (min > 0 && qty <= 0) return "out_of_stock";
    if (min > 0 && qty <= min) return "low_stock";
    if (min > 0) return "in_stock";
    return "no_tracking";
  })();

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Consumables", href: "/consumables" },
    {
      label: consumable.consumablename,
      href: `/consumables/${consumable.consumableid}`,
    },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />

      <div className="flex h-full w-full flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-title">{consumable.consumablename}</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              {categoryName} &bull; {manufacturerName}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {stockStatus === "out_of_stock" && (
              <span className="bg-secondary text-secondary-foreground dot-red inline-flex items-center rounded-full px-2 py-1 text-xs font-medium">
                Out of Stock
              </span>
            )}
            {stockStatus === "low_stock" && (
              <span className="bg-secondary text-secondary-foreground dot-amber inline-flex items-center rounded-full px-2 py-1 text-xs font-medium">
                Low Stock
              </span>
            )}
            {stockStatus === "in_stock" && (
              <span className="bg-secondary text-secondary-foreground dot-green inline-flex items-center rounded-full px-2 py-1 text-xs font-medium">
                In Stock
              </span>
            )}
            {canEdit && (
              <Link
                href={`/consumables/${consumable.consumableid}/edit`}
                className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm font-medium hover:opacity-90"
              >
                Edit
              </Link>
            )}
          </div>
        </div>
        <Separator className="my-4" />

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <section className="bg-card shadow-raised col-span-1 rounded-xl p-4">
            <h2 className="text-muted-foreground mb-3 text-sm font-semibold">
              Details
            </h2>
            <dl className="grid grid-cols-1 gap-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Category</dt>
                <dd className="font-medium">{categoryName}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Manufacturer</dt>
                <dd className="font-medium">{manufacturerName}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Supplier</dt>
                <dd className="font-medium">{supplierName}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Purchase Price</dt>
                <dd className="font-medium">
                  {consumable.purchaseprice != null
                    ? `$${consumable.purchaseprice.toFixed(2)}`
                    : "-"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Purchase Date</dt>
                <dd className="font-medium">
                  {consumable.purchasedate ? (
                    <LocalDate value={consumable.purchasedate} format="day" />
                  ) : (
                    "-"
                  )}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Created</dt>
                <dd className="font-medium">
                  {consumable.creation_date ? (
                    <LocalDate
                      value={consumable.creation_date}
                      format="datetime"
                    />
                  ) : (
                    "-"
                  )}
                </dd>
              </div>
            </dl>
          </section>

          <section className="bg-card shadow-raised col-span-1 rounded-xl p-4">
            <h2 className="text-muted-foreground mb-3 text-sm font-semibold">
              Stock
            </h2>
            <dl className="grid grid-cols-1 gap-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Current Quantity</dt>
                <dd className="text-lg font-medium">
                  {consumable.quantity ?? 0}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Minimum Threshold</dt>
                <dd className="font-medium">{consumable.minQuantity ?? 0}</dd>
              </div>
              {stockAlert && (
                <>
                  <Separator className="my-1" />
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">
                      Alert Min Threshold
                    </dt>
                    <dd className="font-medium">{stockAlert.minThreshold}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">
                      Alert Critical Threshold
                    </dt>
                    <dd className="font-medium">
                      {stockAlert.criticalThreshold}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Last Alert</dt>
                    <dd className="font-medium">
                      {stockAlert.lastAlertSentAt ? (
                        <LocalDate
                          value={stockAlert.lastAlertSentAt}
                          format="datetime"
                        />
                      ) : (
                        "Never"
                      )}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </section>

          <section className="col-span-1">
            <ConsumableDetailClient
              consumableId={consumable.consumableid}
              currentQuantity={consumable.quantity ?? 0}
              users={users}
              checkouts={checkouts.map((c) => ({
                id: c.id,
                quantity: c.quantity,
                notes: c.notes,
                checkedOutAt: c.checkedOutAt.toISOString(),
                user: c.user,
              }))}
              hasStockAlert={!!stockAlert}
              canEdit={canEdit}
              // Stock alerts are an administrator's setting.
              canSetAlert={ctx.isAdmin}
            />
          </section>
        </div>

        <CustomFieldsCard
          organizationId={ctx.organization?.id}
          entityType="consumable"
          entityId={consumable.consumableid}
          className="mt-6"
        />

        <Separator className="my-6" />

        <section className="bg-card shadow-raised rounded-xl p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-muted-foreground text-sm font-semibold">
              Checkout History
            </h2>
            <span className="text-muted-foreground text-xs">
              {checkouts.length} records
            </span>
          </div>
          {checkouts.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No checkouts recorded.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="font-normal">User</TableHead>
                    <TableHead className="font-normal">Qty</TableHead>
                    <TableHead className="font-normal">Date</TableHead>
                    <TableHead className="font-normal">Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {checkouts.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <Link
                          href={`/user/${c.user.userid}`}
                          className="text-primary font-medium hover:underline"
                        >
                          {c.user.firstname} {c.user.lastname}
                        </Link>
                      </TableCell>
                      <TableCell>{c.quantity}</TableCell>
                      <TableCell>
                        <LocalDate value={c.checkedOutAt} format="datetime" />
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {c.notes || "-"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>

        <Separator className="my-6" />

        <div className="mb-6">
          <EntityAttachments
            entityType="consumable"
            entityId={consumable.consumableid}
            readOnly={!ctx.permissions.has("consumable:edit")}
          />
        </div>

        <div>
          <h2 className="text-lg font-semibold">Consumable History</h2>
          <Separator className="my-3" />
          <HistoryTimeline entries={historyEntries} entityType="consumable" />
        </div>
      </div>
    </>
  );
}
