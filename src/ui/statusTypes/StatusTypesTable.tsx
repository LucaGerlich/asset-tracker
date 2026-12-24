"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResponsiveTable } from "@/components/ui/responsive-table";
import { PlusIcon, SearchIcon } from "../Icons";

const ROWS_PER_PAGE_OPTIONS = ["10", "20", "50", "100"];

export default function StatusTypesTable({ items, canManage }) {
  const [searchValue, setSearchValue] = useState("");
  const [rowsPerPage, _setRowsPerPage] = useState(
    Number(ROWS_PER_PAGE_OPTIONS[0]),
  );
  const [page, setPage] = useState(1);

  const filteredItems = useMemo(() => {
    const normalizedQuery = searchValue.trim().toLowerCase();

    return items.filter((item) => {
      const matchesSearch =
        !normalizedQuery ||
        (item.statustypename ?? "").toLowerCase().includes(normalizedQuery);

      return matchesSearch;
    });
  }, [items, searchValue]);

  const pages = Math.max(1, Math.ceil(filteredItems.length / rowsPerPage));
  const paginatedItems = useMemo(() => {
    const start = (page - 1) * rowsPerPage;
    return filteredItems.slice(start, start + rowsPerPage);
  }, [filteredItems, page, rowsPerPage]);

  const columns = [
    { key: "statustypename", label: "Status Type Name" },
    { key: "color", label: "Color" },
    { key: "isDefault", label: "Default" },
  ];

  const renderCell = (item, columnKey) => {
    switch (columnKey) {
      case "statustypename":
        return (
          <span className="flex items-center gap-2">
            {item.color && (
              <span
                className="inline-block h-3 w-3 rounded-full border"
                style={{ backgroundColor: item.color }}
              />
            )}
            {item.statustypename}
          </span>
        );
      case "color":
        return item.color ? (
          <span className="text-muted-foreground font-mono text-xs">
            {item.color}
          </span>
        ) : (
          <span className="text-muted-foreground">-</span>
        );
      case "isDefault":
        return item.isDefault ? (
          <span className="bg-primary/10 text-primary inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium">
            Default
          </span>
        ) : null;
      default:
        return null;
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h1 className="text-title">Status Types</h1>
        </div>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="relative w-full lg:max-w-md">
            <SearchIcon className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder="Search status types"
              value={searchValue}
              onChange={(e) => {
                setSearchValue(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            {canManage && (
              <Button asChild>
                <Link href="/statusTypes/create">
                  <PlusIcon className="mr-2 h-4 w-4" />
                  Create
                </Link>
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-muted-foreground text-sm">
            Showing {paginatedItems.length} of {filteredItems.length} status
            types
          </span>
        </div>
      </div>
      <ResponsiveTable
        columns={columns}
        data={paginatedItems}
        renderCell={renderCell}
        keyExtractor={(item) => item.statustypeid}
        emptyMessage="No status types found"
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
    </div>
  );
}
