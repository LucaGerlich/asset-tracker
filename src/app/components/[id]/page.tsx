import { LocalDate } from "@/components/LocalDate";
import { requirePageAccess } from "@/lib/page-guards";
import Link from "next/link";
import { ImageOff } from "lucide-react";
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
  getAssetOptions,
  getComponentById,
  getEntityHistory,
} from "@/lib/data";
import HistoryTimeline from "@/components/HistoryTimeline";
import { CustomFieldsCard } from "@/components/CustomFieldsCard";
import EntityAttachments from "@/components/EntityAttachments";
import ComponentDetailClient from "./ui/ComponentDetailClient";
import { LazyImage } from "@/components/LazyImage";
import { StatTile, DetailCard, KV } from "@/components/DetailPrimitives";

function asCurrency(value: unknown) {
  if (value == null) return "-";
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
  }).format(Number(value));
}

const STOCK_BADGE: Record<string, { label: string; className: string }> = {
  out_of_stock: {
    label: "Out of Stock",
    className: "bg-secondary text-secondary-foreground dot-red",
  },
  low_stock: {
    label: "Low Stock",
    className: "bg-secondary text-secondary-foreground dot-amber",
  },
  in_stock: {
    label: "In Stock",
    className: "bg-secondary text-secondary-foreground dot-green",
  },
  no_tracking: {
    label: "Not Tracked",
    className: "bg-muted text-foreground",
  },
};

export const metadata = {
  title: "Asset Tracker - Component Details",
};

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ctx = await requirePageAccess({ permission: "component:view" });
  const canEdit = ctx.permissions.has("component:edit");
  const [component, historyEntries, primaryPhoto] = await Promise.all([
    getComponentById(params.id),
    getEntityHistory("component", params.id),
    prisma.component_attachments.findFirst({
      where: { componentId: params.id, mimeType: { startsWith: "image/" } },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "desc" }],
      select: { filename: true, originalName: true },
    }),
  ]);

  const assets = await getAssetOptions();

  const stockStatus = (() => {
    const qty = component.remainingQuantity ?? 0;
    const min = component.minQuantity ?? 0;
    if (min > 0 && qty <= 0) return "out_of_stock";
    if (min > 0 && qty <= min) return "low_stock";
    if (min > 0) return "in_stock";
    return "no_tracking";
  })();

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Components", href: "/components" },
    { label: component.name, href: `/components/${component.id}` },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />

      <div className="flex h-full w-full flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-title">{component.name}</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              {component.category?.name ?? "No Category"}{" "}
              {component.manufacturer && (
                <>&#8226; {component.manufacturer.manufacturername}</>
              )}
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
                href={`/components/${component.id}/edit`}
                className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm font-medium hover:opacity-90"
              >
                Edit
              </Link>
            )}
          </div>
        </div>
        <Separator className="my-4" />

        {/* Hero: photo + meta + key metrics */}
        <div className="shadow-border flex flex-col gap-5 rounded-xl p-5 lg:flex-row">
          <div className="bg-muted relative h-44 w-full shrink-0 overflow-hidden rounded-lg lg:w-60">
            {primaryPhoto ? (
              <LazyImage
                src={`/api/attachments/file/${primaryPhoto.filename}?thumb=gallery`}
                alt={primaryPhoto.originalName || component.name}
                sizes="(min-width: 1024px) 240px, 100vw"
              />
            ) : (
              <div className="text-muted-foreground flex h-full w-full items-center justify-center">
                <ImageOff className="h-8 w-8" />
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="text-foreground font-medium">
                {component.category?.name ?? "Uncategorized"}
              </span>
              {component.manufacturer ? (
                <>
                  <span className="text-muted-foreground">·</span>
                  <span className="text-muted-foreground">
                    {component.manufacturer.manufacturername}
                  </span>
                </>
              ) : null}
              {component.location ? (
                <>
                  <span className="text-muted-foreground">·</span>
                  <span className="text-muted-foreground">
                    {component.location.locationname}
                  </span>
                </>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label="Stock">
                <span
                  className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${STOCK_BADGE[stockStatus].className}`}
                >
                  {STOCK_BADGE[stockStatus].label}
                </span>
              </StatTile>
              <StatTile label="Remaining">
                {component.remainingQuantity} / {component.totalQuantity}
              </StatTile>
              <StatTile label="Min Threshold">{component.minQuantity}</StatTile>
              <StatTile label="Value">
                {asCurrency(component.purchasePrice)}
              </StatTile>
            </div>
          </div>
        </div>

        {/* Details + stock + checkout actions */}
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <DetailCard title="Details">
            <dl className="grid grid-cols-1 gap-2 text-sm">
              <KV label="Category">{component.category?.name ?? "-"}</KV>
              {component.serialNumber && (
                <KV label="Serial Number">{component.serialNumber}</KV>
              )}
              <KV label="Manufacturer">
                {component.manufacturer?.manufacturername ?? "-"}
              </KV>
              <KV label="Supplier">
                {component.supplier?.suppliername ?? "-"}
              </KV>
              <KV label="Location">
                {component.location?.locationname ?? "-"}
              </KV>
              <KV label="Purchase Price">
                {asCurrency(component.purchasePrice)}
              </KV>
              <KV label="Purchase Date">
                {component.purchaseDate ? (
                  <LocalDate value={component.purchaseDate} format="day" />
                ) : (
                  "-"
                )}
              </KV>
            </dl>
          </DetailCard>

          <DetailCard title="Stock">
            <dl className="grid grid-cols-1 gap-2 text-sm">
              <KV label="Remaining">{component.remainingQuantity}</KV>
              <KV label="Total">{component.totalQuantity}</KV>
              <KV label="Minimum Threshold">{component.minQuantity}</KV>
              <KV label="Checked Out">
                {component.totalQuantity - component.remainingQuantity}
              </KV>
            </dl>
          </DetailCard>

          <section className="col-span-1">
            <ComponentDetailClient
              componentId={component.id}
              remainingQuantity={component.remainingQuantity}
              assets={assets}
              canEdit={canEdit}
              checkouts={component.checkouts
                .filter((c) => !c.returnedAt)
                .map((c) => ({
                  id: c.id,
                  quantity: c.quantity,
                  notes: c.notes,
                  checkedOutAt: c.checkedOutAt.toISOString(),
                  asset: c.asset,
                  checkedOutByUser: c.checkedOutByUser,
                }))}
            />
          </section>
        </div>

        <CustomFieldsCard
          organizationId={ctx.organization?.id}
          entityType="component"
          entityId={component.id}
          className="mt-4"
        />

        <Separator className="my-6" />

        <section className="bg-card shadow-raised rounded-xl p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-muted-foreground text-sm font-semibold">
              Checkout History
            </h2>
            <span className="text-muted-foreground text-xs">
              {component.checkouts.length} records
            </span>
          </div>
          {component.checkouts.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No checkouts recorded.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="font-normal">Asset</TableHead>
                    <TableHead className="font-normal">Qty</TableHead>
                    <TableHead className="font-normal">Checked Out</TableHead>
                    <TableHead className="font-normal">Returned</TableHead>
                    <TableHead className="font-normal">By</TableHead>
                    <TableHead className="font-normal">Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {component.checkouts.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <Link
                          href={`/assets/${c.asset.assetid}`}
                          className="text-primary font-medium hover:underline"
                        >
                          {c.asset.assetname} ({c.asset.assettag})
                        </Link>
                      </TableCell>
                      <TableCell>{c.quantity}</TableCell>
                      <TableCell>
                        <LocalDate value={c.checkedOutAt} format="datetime" />
                      </TableCell>
                      <TableCell>
                        {c.returnedAt ? (
                          <LocalDate value={c.returnedAt} format="datetime" />
                        ) : (
                          "-"
                        )}
                      </TableCell>
                      <TableCell>
                        {c.checkedOutByUser.firstname}{" "}
                        {c.checkedOutByUser.lastname}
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
            entityType="component"
            entityId={component.id}
            readOnly={!canEdit}
          />
        </div>

        <div>
          <h2 className="text-lg font-semibold">Component History</h2>
          <Separator className="my-3" />
          <HistoryTimeline entries={historyEntries} entityType="component" />
        </div>
      </div>
    </>
  );
}
