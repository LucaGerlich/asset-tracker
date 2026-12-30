import { NextResponse } from "next/server";
import { z } from "zod";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, createAuditLog } from "@/lib/audit-log";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  requireExportAdmin,
  type ExportActor,
} from "@/lib/organization-export/access";
import { buildDataExport } from "@/lib/organization-export/data";
import { exportFileName } from "@/lib/organization-export/file-names";
import { streamFilePart } from "@/lib/organization-export/files";
import { inChunks, toResponseBody } from "@/lib/organization-export/streams";
import {
  listOrganizationUploads,
  uploadsInRange,
} from "@/lib/organization-export/uploads";
import prisma from "@/lib/prisma";
import { checkRateLimit, createRateLimitResponse } from "@/lib/rate-limit";
import { validateBody } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const uploadKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z_[0-9a-f-]{36}$/);

const querySchema = z.discriminatedUnion("part", [
  z.object({ part: z.literal("data") }),
  z.object({
    part: z.literal("files"),
    // Only names the file.
    number: z.coerce.number().int().min(1).max(100_000),
    after: z.union([z.literal(""), uploadKey]).default(""),
    until: uploadKey,
  }),
]);

type Query = z.infer<typeof querySchema>;
type FilesQuery = Extract<Query, { part: "files" }>;

const HOUR_MS = 60 * 60 * 1000;
const DOWNLOADS_PER_HOUR = { data: 10, files: 200 };

function zipResponse(
  body: ReadableStream<Uint8Array>,
  fileName: string,
): NextResponse {
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function recordExport(actor: ExportActor, details: Record<string, unknown>) {
  return createAuditLog({
    userId: actor.userId,
    action: AUDIT_ACTIONS.EXPORT,
    entity: AUDIT_ENTITIES.ORGANIZATION,
    entityId: actor.organizationId,
    details,
  });
}

async function downloadData(actor: ExportActor) {
  const { zip, rows, slug } = await buildDataExport(actor.organizationId);
  await recordExport(actor, { part: "data", rows });
  return zipResponse(
    toResponseBody(inChunks(zip)),
    exportFileName(slug, "data"),
  );
}

async function downloadFiles(actor: ExportActor, query: FilesQuery) {
  const { number, after, until } = query;
  const { slug } = await prisma.organization.findUnique({
    where: { id: actor.organizationId },
    select: { slug: true },
  });
  const uploads = uploadsInRange(
    await listOrganizationUploads(actor.organizationId),
    after,
    until,
  );
  const range = { after, until };
  // Before the first byte: whoever stops shortly before the end has the files.
  await recordExport(actor, {
    part: "files",
    ...range,
    requested: uploads.length,
  });
  const body = streamFilePart({
    organizationId: actor.organizationId,
    uploads,
    range,
    onPacked: (counts) =>
      recordExport(actor, {
        part: "files",
        ...range,
        completed: true,
        ...counts,
      }),
  });
  return zipResponse(body, exportFileName(slug, `files-${number}`));
}

/** One ZIP of the export: the data, or one part of the uploaded files. */
export async function GET(req: Request) {
  try {
    const actor = await requireExportAdmin(req);
    if (actor instanceof NextResponse) return actor;
    const query = validateBody(
      querySchema,
      Object.fromEntries(new URL(req.url).searchParams),
    );
    if (query instanceof NextResponse) return query;

    const limit = await checkRateLimit(
      `organization-export:${query.part}:${actor.organizationId}`,
      { maxRequests: DOWNLOADS_PER_HOUR[query.part], windowMs: HOUR_MS },
    );
    if (!limit.success) {
      return createRateLimitResponse(
        limit,
        "Too many downloads. Please try again later.",
      );
    }

    return query.part === "data"
      ? await downloadData(actor)
      : await downloadFiles(actor, query as FilesQuery);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Organization export download failed", { error });
    return NextResponse.json(
      { error: "Failed to build the export", code: "internal_error" },
      { status: 500 },
    );
  }
}
