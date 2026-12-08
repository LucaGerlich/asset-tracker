// src/app/api/internal/orgs/[id]/route.ts
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { isGuid } from "@/lib/validation";
import { logger } from "@/lib/logger";
import { requireControlPlane } from "@/lib/control-plane/auth";
import {
  internalOrgSelect,
  toInternalOrgs,
} from "@/lib/control-plane/internal-org";
import {
  internalFailure,
  invalidOrgId,
  orgNotFound,
} from "@/lib/control-plane/responses";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: RouteParams) {
  const denied = requireControlPlane(req);
  if (denied) return denied;

  try {
    const { id } = await params;
    if (!isGuid(id)) return invalidOrgId();

    const row = await prisma.organization.findUnique({
      where: { id },
      select: internalOrgSelect,
    });
    if (!row) return orgNotFound();

    const [org] = await toInternalOrgs([row]);
    return NextResponse.json({ org });
  } catch (error) {
    logger.error("Internal organization read failed", { error });
    return internalFailure();
  }
}
