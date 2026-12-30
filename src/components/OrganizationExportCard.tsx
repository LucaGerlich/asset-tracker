"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ExportSummary } from "@/lib/organization-export/summary";
import { formatFileSize } from "@/lib/utils";

const LIST_URL = "/api/organization-export";

const counted = (count: number, what: string) =>
  `${count.toLocaleString("en-US")} ${what}${count === 1 ? "" : "s"}`;

/** A plain link, so the browser writes to disk and holds nothing in memory. */
function DownloadLink({
  query,
  label,
  detail,
}: {
  query: string;
  label: string;
  detail: string;
}) {
  return (
    <Button
      asChild
      variant="outline"
      className="h-auto w-full justify-start py-2 text-left whitespace-normal"
    >
      <a href={`${LIST_URL}/download?${query}`} download>
        <Download className="size-4 shrink-0" aria-hidden="true" />
        <span className="flex flex-1 flex-wrap justify-between gap-x-3">
          <span>{label}</span>
          <span className="text-muted-foreground font-normal">{detail}</span>
        </span>
      </a>
    </Button>
  );
}

function Downloads({ data, parts }: ExportSummary) {
  return (
    <>
      <ul className="space-y-2">
        <li>
          <DownloadLink
            query="part=data"
            label="Data (JSON)"
            detail={counted(data.rows, "record")}
          />
        </li>
        {parts.map((part) => (
          <li key={part.until}>
            <DownloadLink
              query={`part=files&number=${part.number}&after=${part.after}&until=${part.until}`}
              label={`Files, part ${part.number} of ${parts.length}`}
              detail={`${counted(part.files, "file")}, ${formatFileSize(part.bytes)}`}
            />
          </li>
        ))}
      </ul>
      {parts.length === 0 && (
        <p className="text-muted-foreground text-sm">
          There are no uploaded files.
        </p>
      )}
    </>
  );
}

/** Everything the organization stored, for admins to take with them. */
export function OrganizationExportCard({
  showRetention = false,
}: {
  /** The hosted service says how long the data stays after a contract. */
  showRetention?: boolean;
}) {
  const [summary, setSummary] = useState<ExportSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(LIST_URL);
      if (!res.ok) throw new Error(`The server answered ${res.status}`);
      setSummary(await res.json());
    } catch (error) {
      console.error("Failed to load the export list", error);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="text-left">
      <CardHeader>
        <CardTitle>Export everything</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-sm">
          Download all records of your organization as JSON files, and the files
          you uploaded. Licence keys are included; passwords and access keys are
          not.
          {showRetention &&
            " After the contract ends, your data stays available for at least 30 days."}
        </p>
        {summary && <Downloads {...summary} />}
        {summary && (
          <p className="text-muted-foreground text-sm">
            Preparing the data can take a minute, so select it only once. If a
            download fails, reload this page and try again.
            {summary.parts.length > 0 &&
              " Take all file parts from the same list: after reloading it, start again with part 1. The manifest.json in each part names files that could not be read."}
          </p>
        )}
        <p role="status" className="sr-only">
          {loading && "Loading the list of downloads"}
          {!loading &&
            summary &&
            `${counted(summary.parts.length + 1, "download")} listed`}
        </p>
        {failed && (
          <p role="alert" className="text-signal-red text-sm">
            The list of downloads could not be loaded. Please try again.
          </p>
        )}
        <Button
          type="button"
          variant={summary ? "ghost" : "outline"}
          onClick={load}
          disabled={loading}
        >
          {loading ? "Loading..." : summary ? "Reload list" : "Show downloads"}
        </Button>
      </CardContent>
    </Card>
  );
}
