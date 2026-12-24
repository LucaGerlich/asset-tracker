import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth, requireEffectivePermission } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { getOrganizationContext } from "@/lib/organization-context";
import { getOrgStorage } from "@/lib/storage";
import { thumbKey, type ThumbVariant } from "@/lib/storage/thumbnails";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ filename: string }> },
) {
  try {
    const user = await requireApiAuth();
    await requireEffectivePermission(user, "asset:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Fail closed: a concrete org is required before any tenant-scoped query.
    if (!orgId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { filename } = await params;

    // Find attachment and verify org access
    const attachment = await prisma.asset_attachments.findFirst({
      where: {
        filename,
        asset: { organizationId: orgId },
      },
    });

    if (!attachment) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    const storage = await getOrgStorage(orgId);

    const { searchParams } = new URL(req.url);
    const thumb = searchParams.get("thumb") as ThumbVariant | null;

    let key = attachment.filename;
    const isThumb =
      thumb &&
      (thumb === "gallery" || thumb === "list") &&
      attachment.thumbnailPath;
    if (isThumb) {
      const uuid = attachment.filename.replace(/\.[^.]+$/, "");
      key = thumbKey(uuid, thumb);
    }

    // Cloud storage: redirect to pre-signed URL
    const url = await storage.getUrl(key);
    if (url) {
      return NextResponse.redirect(url);
    }

    // Local storage: stream the file
    const { buffer } = await storage.download(key);

    // Derive the served Content-Type from trusted DB metadata, never the bytes
    // or headers the uploader controlled. Thumbnails are always WebP. Only a
    // strict image allowlist is served inline; everything else downloads.
    const safeImages = new Set([
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
    ]);
    const storedMime = isThumb ? "image/webp" : attachment.mimeType;
    const isSafeImage = safeImages.has(storedMime);
    const contentType = isSafeImage ? storedMime : "application/octet-stream";
    const disposition = isSafeImage ? "inline" : "attachment";

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `${disposition}; filename="${encodeURIComponent(attachment.originalName || key)}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, max-age=86400",
        "Content-Length": buffer.length.toString(),
      },
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    return NextResponse.json(
      { error: "Failed to serve file" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
