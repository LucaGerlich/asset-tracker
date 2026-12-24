"use client";

import { TableSkeleton } from "@/components/skeletons/TableSkeleton";
import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ResponsiveTable } from "@/components/ui/responsive-table";
import { FileDropZone } from "@/components/FileDropZone";
import { toast } from "sonner";
import { ArrowLeft, Download, Upload } from "lucide-react";
import HelpTooltip from "@/components/HelpTooltip";
import { CsvError, decodeCsv, parseCsv } from "@/lib/csv";
import { csvLine } from "@/lib/export-values";
import {
  ENTITY_FIELDS,
  FIELD_LABELS,
  IMPORT_ENTITIES,
  REFERENCE_FIELDS,
  REQUIRED_FIELDS,
  extraColumns,
  matchColumns,
  type ColumnMapping,
  type ImportEntity,
  type ReferenceField,
} from "@/lib/import-fields";
import { ReferenceDefaults, type ReferenceOptions } from "./ReferenceDefaults";

const ENTITY_LABELS: Record<ImportEntity, string> = {
  asset: "Assets",
  accessory: "Accessories",
  consumable: "Consumables",
  licence: "Licences",
  user: "Users",
  location: "Locations",
};

interface ImportJob {
  id: string;
  entityType: string;
  fileName: string;
  totalRows: number;
  successCount: number;
  errorCount: number;
  status: string;
  createdAt: string;
  errors?: { row: number; error: string }[] | null;
}

interface ImportResult {
  successCount: number;
  errorCount: number;
  totalRows: number;
  errors?: { row: number; error: string }[] | null;
}

const historyColumns = [
  { key: "entityType", label: "Type" },
  { key: "fileName", label: "File" },
  { key: "totalRows", label: "Rows" },
  { key: "successCount", label: "Success" },
  { key: "errorCount", label: "Errors" },
  { key: "status", label: "Status" },
  { key: "createdAt", label: "Date" },
];

function formatDate(value: string) {
  const date = new Date(value);
  if (isNaN(date.getTime())) return "-";
  return (
    date.toLocaleDateString() +
    " " +
    date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );
}

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case "completed":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-green">
          Completed
        </Badge>
      );
    case "failed":
      return <Badge variant="destructive">Failed</Badge>;
    case "processing":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-amber">
          Processing
        </Badge>
      );
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

export default function ImportPageClient({
  referenceOptions,
}: {
  referenceOptions: ReferenceOptions;
}) {
  const [entityType, setEntityType] = useState<ImportEntity | "">("");
  const [defaults, setDefaults] = useState<
    Partial<Record<ReferenceField, string>>
  >({});
  const [importError, setImportError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [history, setHistory] = useState<ImportJob[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  // Column mapping state
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvPreview, setCsvPreview] = useState<string[][]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({});
  const [showMapping, setShowMapping] = useState(false);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/import");
      if (res.ok) {
        const data = await res.json();
        setHistory(data);
      }
    } catch {
      /* import history fetch failure is non-critical */
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const handleDownloadTemplate = () => {
    if (!entityType) return;
    const csv = csvLine(ENTITY_FIELDS[entityType]) + "\n";
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${entityType}_template.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFileSelected = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file || !entityType) return;
      setResult(null);
      setImportError(null);

      try {
        const { headers, rows } = parseCsv(
          decodeCsv(new Uint8Array(await file.arrayBuffer())),
        );
        if (headers.length === 0) {
          toast.error("The file is empty");
          return;
        }
        setSelectedFile(file);
        setCsvHeaders(headers);
        // First 3 data rows as preview
        setCsvPreview(rows.slice(0, 3).map((row) => row.cells));
        setColumnMapping(matchColumns(entityType, headers));
        setDefaults({});
        setShowMapping(true);
      } catch (err) {
        toast.error(
          err instanceof CsvError ? err.message : "The file cannot be read",
        );
      }
    },
    [entityType],
  );

  const handleMappingChange = (field: string, csvIndex: number) => {
    setColumnMapping((prev) => ({ ...prev, [field]: csvIndex }));
  };

  const requiredFields = entityType ? REQUIRED_FIELDS[entityType] : [];
  const allRequiredMapped = requiredFields.every(
    (f) => columnMapping[f] !== undefined && columnMapping[f] !== -1,
  );

  // References the file has no column for; the user has to choose them.
  const fileColumns = entityType ? extraColumns(entityType, csvHeaders) : {};
  const neededReferences = (
    entityType ? (REFERENCE_FIELDS[entityType] ?? []) : []
  ).filter(({ field }) => fileColumns[field] === undefined);
  const allDefaultsChosen = neededReferences.every(
    ({ field }) => defaults[field],
  );

  const handleBackToUpload = () => {
    setShowMapping(false);
    setSelectedFile(null);
    setCsvHeaders([]);
    setCsvPreview([]);
    setColumnMapping({});
    setImportError(null);
  };

  const handleImport = async () => {
    if (!selectedFile || !entityType) return;

    setUploading(true);
    setResult(null);
    setImportError(null);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("entityType", entityType);
      formData.append("columnMapping", JSON.stringify(columnMapping));
      formData.append("defaults", JSON.stringify(defaults));

      const res = await fetch("/api/import", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Import failed");
      }

      setResult({
        successCount: data.successCount,
        errorCount: data.errorCount,
        totalRows: data.totalRows,
        errors: data.errors,
      });

      if (data.errorCount === 0) {
        toast.success(
          `Imported ${data.successCount} ${entityType}(s) successfully`,
        );
      } else {
        toast.warning(`Import completed with ${data.errorCount} error(s)`);
      }

      setSelectedFile(null);
      setShowMapping(false);
      setCsvHeaders([]);
      setCsvPreview([]);
      setColumnMapping({});
      fetchHistory();
    } catch (err) {
      setImportError((err as Error).message);
      toast.error("Import failed");
    } finally {
      setUploading(false);
    }
  };

  const renderHistoryCell = (item: ImportJob, key: string) => {
    switch (key) {
      case "entityType":
        return <span className="capitalize">{item.entityType}</span>;
      case "fileName":
        return (
          <span className="block max-w-[200px] truncate">{item.fileName}</span>
        );
      case "totalRows":
        return item.totalRows;
      case "successCount":
        return <span className="font-medium">{item.successCount}</span>;
      case "errorCount":
        return item.errorCount > 0 ? (
          <span className="text-destructive font-medium">
            {item.errorCount}
          </span>
        ) : (
          <span className="text-muted-foreground">0</span>
        );
      case "status":
        return <StatusBadge status={item.status} />;
      case "createdAt":
        return formatDate(item.createdAt);
      default:
        return null;
    }
  };

  return (
    <div className="w-full space-y-6">
      <h1 className="text-title">Bulk Import</h1>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Upload CSV</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="max-w-xs flex-1">
              <label
                htmlFor="entity-type-select"
                className="mb-1.5 flex items-center text-sm font-medium"
              >
                Entity Type
                <HelpTooltip text="Select the type of data you want to import. Each type has specific required columns — download a template to see the expected format." />
              </label>
              <Select
                value={entityType}
                onValueChange={(value) => {
                  handleBackToUpload();
                  setEntityType(value as ImportEntity);
                }}
              >
                <SelectTrigger id="entity-type-select">
                  <SelectValue placeholder="Select type..." />
                </SelectTrigger>
                <SelectContent>
                  {IMPORT_ENTITIES.map((entity) => (
                    <SelectItem key={entity} value={entity}>
                      {ENTITY_LABELS[entity]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {entityType && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadTemplate}
              >
                <Download className="mr-2 h-4 w-4" />
                Download Template
              </Button>
            )}
          </div>

          {entityType && !showMapping && (
            <FileDropZone
              onFilesSelected={handleFileSelected}
              accept=".csv"
              uploading={uploading}
              label="Drag & drop a CSV file here, or click to browse"
            />
          )}

          {showMapping && selectedFile && entityType && (
            <Card className="border-dashed">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">
                    Map Columns — {selectedFile.name}
                  </CardTitle>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleBackToUpload}
                  >
                    <ArrowLeft className="mr-1 h-4 w-4" />
                    Back
                  </Button>
                </div>
                <p className="text-muted-foreground text-sm">
                  Match your CSV columns to the expected fields. Required fields
                  are marked with *.
                </p>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-2">
                  {ENTITY_FIELDS[entityType].map((field) => {
                    const isRequired = requiredFields.includes(field);
                    const mappedIdx = columnMapping[field] ?? -1;
                    const previewValue =
                      mappedIdx >= 0 && csvPreview[0]
                        ? csvPreview[0][mappedIdx]
                        : null;

                    return (
                      <div
                        key={field}
                        className="grid grid-cols-[1fr_1fr_1fr] items-center gap-3 sm:grid-cols-[200px_1fr_1fr]"
                      >
                        <span className="text-sm font-medium">
                          {FIELD_LABELS[field] || field}
                          {isRequired && (
                            <span className="text-destructive ml-0.5">*</span>
                          )}
                        </span>
                        <Select
                          value={String(mappedIdx)}
                          onValueChange={(v) =>
                            handleMappingChange(field, parseInt(v, 10))
                          }
                        >
                          <SelectTrigger className="h-9">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="-1">— Skip —</SelectItem>
                            {csvHeaders.map((header, idx) => (
                              <SelectItem key={idx} value={String(idx)}>
                                {header}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <span className="text-muted-foreground truncate text-xs">
                          {previewValue !== null && previewValue !== undefined
                            ? `e.g. "${previewValue}"`
                            : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <ReferenceDefaults
                  references={neededReferences}
                  options={referenceOptions}
                  values={defaults}
                  onChange={(field, id) =>
                    setDefaults((prev) => ({ ...prev, [field]: id }))
                  }
                />

                {importError && (
                  <p role="alert" className="text-destructive text-sm">
                    {importError}
                  </p>
                )}

                {!allRequiredMapped && (
                  <p className="text-muted-foreground text-sm">
                    All required fields (*) must be mapped before importing.
                  </p>
                )}

                <div className="flex items-center gap-3 pt-2">
                  <Button
                    onClick={handleImport}
                    disabled={
                      uploading || !allRequiredMapped || !allDefaultsChosen
                    }
                  >
                    <Upload className="mr-2 h-4 w-4" />
                    {uploading ? "Importing..." : "Import"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {result && (
            <Card className="bg-muted/50">
              <CardContent className="space-y-3 pt-4">
                <div className="flex flex-wrap gap-3">
                  <Badge className="bg-secondary text-secondary-foreground dot-green">
                    {result.successCount} succeeded
                  </Badge>
                  {result.errorCount > 0 && (
                    <Badge variant="destructive">
                      {result.errorCount} failed
                    </Badge>
                  )}
                  <Badge variant="secondary">
                    {result.totalRows} total rows
                  </Badge>
                </div>
                {result.errors && result.errors.length > 0 && (
                  <div className="bg-background max-h-48 overflow-y-auto rounded border p-3">
                    <p className="mb-2 text-sm font-medium">Errors:</p>
                    <ul className="space-y-1">
                      {result.errors.map((err, i) => (
                        <li key={i} className="text-destructive text-sm">
                          Row {err.row}: {err.error}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Import History</CardTitle>
        </CardHeader>
        <CardContent>
          {loadingHistory ? (
            <TableSkeleton
              columns={historyColumns.length}
              rows={3}
              toolbar={false}
            />
          ) : (
            <ResponsiveTable
              columns={historyColumns}
              data={history}
              renderCell={renderHistoryCell}
              keyExtractor={(item) => item.id}
              emptyMessage="No import history"
              mobileCardView={true}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
