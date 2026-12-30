/**
 * One part of the uploaded files as a ZIP, written while it is downloaded.
 * Its manifest.json comes last and says what is in it and what is missing.
 */
import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { ZipFile } from "yazl";
import { logger } from "@/lib/logger";
import { openUploadReader, type MissingReason } from "./storage";
import { inChunks, toResponseBody } from "./streams";
import type { Upload } from "./uploads";

export interface PackedCounts {
  files: number;
  missing: number;
}

export interface FilePart {
  organizationId: string;
  /** The uploads of the range, oldest first. */
  uploads: Upload[];
  range: { after: string; until: string };
  /** Runs after the last file, before the archive ends. */
  onPacked: (counts: PackedCounts) => Promise<void> | void;
}

type PackedFile = Pick<Upload, "path" | "kind" | "attachmentId" | "size">;

type MissingFile = Pick<
  Upload,
  "path" | "kind" | "attachmentId" | "originalName"
> & { reason: MissingReason };

interface Writer {
  zip: ZipFile;
  /** The file that is being written. */
  current?: Readable;
  stopped: boolean;
}

/** Add one file and wait until it has mostly left, so only one is held. */
async function addFile(writer: Writer, buffer: Buffer, upload: Upload) {
  writer.current = inChunks(buffer);
  writer.zip.addReadStream(writer.current, upload.path, {
    mtime: upload.uploadedAt,
    compress: !upload.mimeType.startsWith("image/"),
  });
  await finished(writer.current);
}

async function pack(writer: Writer, part: FilePart): Promise<void> {
  const read = await openUploadReader(part.organizationId);
  const files: PackedFile[] = [];
  const missing: MissingFile[] = [];
  for (const upload of part.uploads) {
    if (writer.stopped) return;
    const content = await read(upload.filename);
    if (writer.stopped) return;
    const { path, kind, attachmentId, originalName } = upload;
    if ("missing" in content) {
      const reason = content.missing;
      missing.push({ path, kind, attachmentId, originalName, reason });
      continue;
    }
    await addFile(writer, content.buffer, upload);
    files.push({ path, kind, attachmentId, size: content.buffer.length });
  }

  await part.onPacked({ files: files.length, missing: missing.length });
  const manifest = {
    formatVersion: 1,
    organizationId: part.organizationId,
    exportedAt: new Date().toISOString(),
    range: part.range,
    files,
    missing,
  };
  writer.zip.addBuffer(
    Buffer.from(JSON.stringify(manifest, null, 2)),
    "manifest.json",
  );
  writer.zip.end();
}

export function streamFilePart(part: FilePart): ReadableStream<Uint8Array> {
  const writer: Writer = { zip: new ZipFile(), stopped: false };
  const output = writer.zip.outputStream as Readable;
  const stop = () => {
    writer.stopped = true;
    writer.current?.destroy();
  };
  const body = toResponseBody(output, stop);
  const breakOff = (error: Error) => {
    if (writer.stopped) return;
    stop();
    logger.error("Export: file part broke off", {
      organizationId: part.organizationId,
      error,
    });
    output.destroy(error);
  };
  writer.zip.on("error", breakOff);
  pack(writer, part).catch(breakOff);
  return body;
}
