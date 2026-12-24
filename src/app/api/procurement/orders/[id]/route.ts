import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePermission, hasEffectivePermission } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger } from "@/lib/logger";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/procurement/orders/[id] - Get a single purchase order
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const user = await requirePermission("procurement:view");
    // Addresses belong to the user list; everyone else gets names.
    const showEmail = await hasEffectivePermission(user, "user:view");

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const purchaseOrder = await prisma.purchaseOrder.findFirst({
      where: scopeToOrganization({ id }, orgId),
      include: {
        supplier: {
          select: {
            supplierid: true,
            suppliername: true,
            email: true,
            phonenumber: true,
            website: true,
          },
        },
        purchaseRequest: {
          include: {
            items: {
              where: { purchaseOrderId: id },
              include: {
                supplier: {
                  select: { supplierid: true, suppliername: true },
                },
              },
            },
            requester: {
              select: {
                userid: true,
                firstname: true,
                lastname: true,
                email: showEmail,
              },
            },
          },
        },
        goodsReceipts: {
          include: {
            receiver: {
              select: {
                userid: true,
                firstname: true,
                lastname: true,
                email: showEmail,
              },
            },
          },
          orderBy: { receivedAt: "desc" },
        },
      },
    });

    if (!purchaseOrder) {
      return NextResponse.json(
        { error: "Purchase order not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(purchaseOrder);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/procurement/orders/[id] error", { error });
    return NextResponse.json(
      { error: "Failed to fetch purchase order" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
