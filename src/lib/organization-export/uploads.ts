/**
 * The uploaded files of an organization, and how they are cut into parts.
 *
 * A part is a fixed range of upload time and attachment id, not a number, so
 * files added or deleted between two downloads never move a boundary.
 */
import type { Prisma } from "@prisma/client";
import {
  loadOrganizationScope,
  type OrganizationScope,
} from "@/lib/organization-data";
import prisma from "@/lib/prisma";
import { delegateOf, tableOfModel } from "./tables";

export const MAX_PART_BYTES = 100 * 1024 * 1024;
export const MAX_PART_FILES = 500;
const MAX_NAME_LENGTH = 200;

const ATTACHMENT_MODELS = {
  asset: "asset_attachments",
  accessory: "accessory_attachments",
  consumable: "consumable_attachments",
  component: "component_attachments",
} as const;

export type UploadKind = keyof typeof ATTACHMENT_MODELS;

export interface Upload {
  kind: UploadKind;
  attachmentId: string;
  /** Key of the object in storage. */
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedAt: Date;
  /** Position among all uploads: upload time, then id. */
  key: string;
  /** Path in the archive. */
  path: string;
}

export interface UploadPart {
  /** Key of the last upload before this part; empty for the first. */
  after: string;
  /** Key of the last upload of this part. */
  until: string;
  bytes: number;
  uploads: Upload[];
}

/** Both halves have a fixed width, so keys compare as strings. */
export function uploadKey(uploadedAt: Date, attachmentId: string): string {
  return `${uploadedAt.toISOString()}_${attachmentId}`;
}

/** A file name that stays inside its folder on every common file system. */
function safeName(originalName: string): string {
  const name = originalName.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_");
  if (name === "" || name === "." || name === "..") return "file";
  if (name.length <= MAX_NAME_LENGTH) return name;
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && name.length - dot <= 20 ? name.slice(dot) : "";
  return name.slice(0, MAX_NAME_LENGTH - extension.length) + extension;
}

export function uploadPath(
  kind: UploadKind,
  attachmentId: string,
  originalName: string,
): string {
  return `files/${kind}/${attachmentId}/${safeName(originalName)}`;
}

/** All uploads of the organization, oldest first. */
export async function listUploads(
  db: Prisma.TransactionClient,
  scope: OrganizationScope,
): Promise<Upload[]> {
  const uploads: Upload[] = [];
  for (const [kind, model] of Object.entries(ATTACHMENT_MODELS)) {
    const rows = await delegateOf(db, model).findMany({
      where: tableOfModel(model).rows(scope),
      select: {
        id: true,
        filename: true,
        originalName: true,
        mimeType: true,
        size: true,
        createdAt: true,
      },
    });
    for (const row of rows) {
      const attachmentId = row.id as string;
      const originalName = row.originalName as string;
      const uploadedAt = row.createdAt as Date;
      uploads.push({
        kind: kind as UploadKind,
        attachmentId,
        filename: row.filename as string,
        originalName,
        mimeType: row.mimeType as string,
        size: row.size as number,
        uploadedAt,
        key: uploadKey(uploadedAt, attachmentId),
        path: uploadPath(kind as UploadKind, attachmentId, originalName),
      });
    }
  }
  return uploads.sort((a, b) => (a.key < b.key ? -1 : 1));
}

export async function listOrganizationUploads(
  organizationId: string,
): Promise<Upload[]> {
  const scope = await loadOrganizationScope(prisma, organizationId);
  return listUploads(prisma, scope);
}

/** Cut uploads, oldest first, into parts. */
export function cutIntoParts(uploads: Upload[]): UploadPart[] {
  const parts: UploadPart[] = [];
  let part: UploadPart;
  for (const upload of uploads) {
    const isFull =
      part &&
      (part.uploads.length >= MAX_PART_FILES ||
        part.bytes + upload.size > MAX_PART_BYTES);
    if (!part || isFull) {
      part = { after: part?.until ?? "", until: "", bytes: 0, uploads: [] };
      parts.push(part);
    }
    part.uploads.push(upload);
    part.bytes += upload.size;
    part.until = upload.key;
  }
  return parts;
}

export function uploadsInRange(
  uploads: Upload[],
  after: string,
  until: string,
): Upload[] {
  return uploads.filter((upload) => upload.key > after && upload.key <= until);
}
