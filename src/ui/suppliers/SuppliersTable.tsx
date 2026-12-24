"use client";

import { LocalDate } from "@/components/LocalDate";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ResponsiveTable } from "@/components/ui/responsive-table";
import {
  PlusIcon,
  SearchIcon,
  EditIcon,
  DeleteIcon,
  MoreVertical,
} from "../Icons";
import { toast } from "sonner";

const ROWS_PER_PAGE_OPTIONS = ["10", "20", "50", "100"];
const contactOptions = [
  { key: "all", label: "All" },
  { key: "with", label: "Has Contact" },
  { key: "without", label: "No Contact" },
];

function formatDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return <LocalDate value={date} />;
}

function getYear(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.getFullYear();
}

export default function SuppliersTable({ items, canManage }) {
  const [searchValue, setSearchValue] = useState("");
  const [contactFilter, setContactFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [rowsPerPage, setRowsPerPage] = useState(
    Number(ROWS_PER_PAGE_OPTIONS[0]),
  );
  const [page, setPage] = useState(1);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [selectedSupplier, setSelectedSupplier] = useState(null);
  const [suppliersData, setSuppliersData] = useState(items);

  const years = useMemo(() => {
    const unique = new Set<number>(
      suppliersData
        .map((item) => getYear(item.creation_date))
        .filter((year): year is number => typeof year === "number"),
    );
    return Array.from(unique).sort((a, b) => b - a);
  }, [suppliersData]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = searchValue.trim().toLowerCase();

    return suppliersData.filter((item) => {
      const fullName = `${item.firstname ?? ""} ${item.lastname ?? ""}`.trim();
      const matchesSearch =
        !normalizedQuery ||
        [item.suppliername, fullName, item.email, item.phonenumber]
          .filter(Boolean)
          .some((value) => value.toLowerCase().includes(normalizedQuery));

      const hasContact = Boolean(fullName || item.email || item.phonenumber);
      const matchesContact =
        contactFilter === "all" ||
        (contactFilter === "with" && hasContact) ||
        (contactFilter === "without" && !hasContact);

      const matchesYear =
        yearFilter === "all" ||
        String(getYear(item.creation_date) ?? "") === yearFilter;

      return matchesSearch && matchesContact && matchesYear;
    });
  }, [suppliersData, searchValue, contactFilter, yearFilter]);

  const pages = Math.max(1, Math.ceil(filteredItems.length / rowsPerPage));
  const paginatedItems = useMemo(() => {
    const start = (page - 1) * rowsPerPage;
    return filteredItems.slice(start, start + rowsPerPage);
  }, [filteredItems, page, rowsPerPage]);

  const columns = [
    { key: "suppliername", label: "Name" },
    { key: "contact", label: "Contact" },
    { key: "email", label: "Email" },
    { key: "phonenumber", label: "Phone" },
    { key: "website", label: "Website" },
    { key: "creation_date", label: "Created" },
    ...(canManage ? [{ key: "actions", label: "Actions" }] : []),
  ];

  const handleDelete = async (supplierId: string) => {
    try {
      const response = await fetch("/api/supplier", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplierid: supplierId }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete supplier");
      }

      const result = await response.json();

      toast.success(result.message, {
        description: `${supplierId} deleted successfully`,
      });

      setSuppliersData((prevItems) =>
        prevItems.filter((item) => item.supplierid !== supplierId),
      );
      setIsDeleteModalOpen(false);
    } catch (error) {
      console.error("Error deleting supplier:", error);
      toast.error("Failed to delete supplier", {
        description: error.message,
      });
    }
  };

  const renderCell = (item, columnKey) => {
    switch (columnKey) {
      case "suppliername":
        return canManage ? (
          <Link
            href={`/suppliers/${item.supplierid}/edit`}
            className="text-primary font-medium hover:underline"
          >
            {item.suppliername}
          </Link>
        ) : (
          <span className="font-medium">{item.suppliername}</span>
        );
      case "contact":
        const fullName =
          `${item.firstname ?? ""} ${item.lastname ?? ""}`.trim();
        return fullName || "-";
      case "email":
        return item.email ?? "-";
      case "phonenumber":
        return item.phonenumber ?? "-";
      case "website":
        return item.website ? (
          <a
            href={item.website}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline"
          >
            {item.website}
          </a>
        ) : (
          "-"
        );
      case "creation_date":
        return formatDate(item.creation_date);
      case "actions":
        return (
          <div className="flex items-center gap-2">
            <Button
              className="text-muted-foreground h-6 w-6 cursor-pointer text-lg hover:opacity-80"
              size="icon"
              variant="ghost"
              asChild
              aria-label="Edit supplier"
            >
              <Link href={`/suppliers/${item.supplierid}/edit`}>
                <EditIcon />
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  className="text-muted-foreground h-6 w-6 cursor-pointer text-lg hover:opacity-80"
                  size="icon"
                  variant="ghost"
                  aria-label="More actions"
                >
                  <MoreVertical />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => {
                    setSelectedSupplier(item);
                    setIsDeleteModalOpen(true);
                  }}
                >
                  <DeleteIcon className="mr-2 h-4 w-4" />
                  Delete Item
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h1 className="text-title">Suppliers</h1>
        </div>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="relative w-full lg:max-w-md">
            <SearchIcon className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder="Search suppliers and contacts"
              value={searchValue}
              onChange={(e) => {
                setSearchValue(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Select
              value={contactFilter}
              onValueChange={(v) => {
                setContactFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Contact" />
              </SelectTrigger>
              <SelectContent>
                {contactOptions.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={yearFilter}
              onValueChange={(v) => {
                setYearFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Created" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All years</SelectItem>
                {years.map((year) => (
                  <SelectItem key={String(year)} value={String(year)}>
                    {year}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canManage && (
              <Button asChild>
                <Link href="/suppliers/create">
                  <PlusIcon className="mr-2 h-4 w-4" />
                  Create
                </Link>
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-muted-foreground text-sm">
            Showing {paginatedItems.length} of {filteredItems.length} suppliers
          </span>
          <Select
            value={String(rowsPerPage)}
            onValueChange={(value) => {
              setRowsPerPage(Number(value));
              setPage(1);
            }}
          >
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROWS_PER_PAGE_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <ResponsiveTable
        columns={columns}
        data={paginatedItems}
        renderCell={renderCell}
        keyExtractor={(item) => item.supplierid}
        emptyMessage="No suppliers found"
        mobileCardView={true}
      />
      <div className="flex items-center justify-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setPage(Math.max(1, page - 1))}
          disabled={page === 1 || filteredItems.length === 0}
        >
          Previous
        </Button>
        <span className="text-sm">
          Page {page} of {pages}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setPage(Math.min(pages, page + 1))}
          disabled={page === pages || filteredItems.length === 0}
        >
          Next
        </Button>
      </div>

      <Dialog open={isDeleteModalOpen} onOpenChange={setIsDeleteModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Supplier</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete supplier &quot;
              {selectedSupplier?.suppliername}&quot;? This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => handleDelete(selectedSupplier?.supplierid)}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
