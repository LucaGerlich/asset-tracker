import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireApiAuth,
  requireNotDemoMode,
  requireWritableOrg,
  requireEffectivePermission,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { scopeToOrganization } from "@/lib/organization-context";
import { stockAlertSchema } from "@/lib/validation-organization";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { z } from "zod";
import { logger, logCatchError } from "@/lib/logger";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiAuth();
    await requireEffectivePermission(user, "consumable:view");

    const lowStockOnly =
      req.nextUrl.searchParams.get("lowStockOnly") === "true";
    const critical = req.nextUrl.searchParams.get("critical") === "true";

    const alerts = await prisma.stockAlert.findMany({
      where: {
        consumable: scopeToOrganization({}, user.organizationId),
      },
      include: {
        consumable: {
          select: {
            consumableid: true,
            consumablename: true,
            quantity: true,
            minQuantity: true,
            organizationId: true,
          },
        },
      },
    });

    // Filter for low stock if requested
    let filteredAlerts = alerts;

    if (lowStockOnly || critical) {
      filteredAlerts = alerts.filter((alert) => {
        const qty = alert.consumable.quantity;
        if (critical) {
          return qty <= alert.criticalThreshold;
        }
        return qty <= alert.minThreshold;
      });
    }

    return NextResponse.json(filteredAlerts);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error fetching stock alerts", { error });
    return NextResponse.json(
      { error: "Failed to fetch stock alerts" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    const body = await req.json();
    const validated = stockAlertSchema.parse(body);

    // The consumable must belong to the caller's org (404 otherwise, so the
    // existence of another org's consumables is not revealed).
    const consumable = await prisma.consumable.findFirst({
      where: scopeToOrganization(
        { consumableid: validated.consumableId },
        user.organizationId,
      ),
    });

    if (!consumable) {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    const existing = await prisma.stockAlert.findUnique({
      where: { consumableId: validated.consumableId },
    });

    if (existing) {
      return NextResponse.json(
        { error: "Stock alert already exists for this consumable" },
        { status: 400 },
      );
    }

    if (validated.criticalThreshold > validated.minThreshold) {
      return NextResponse.json(
        {
          error:
            "Critical threshold must be less than or equal to minimum threshold",
        },
        { status: 400 },
      );
    }

    const alert = await prisma.stockAlert.create({
      data: {
        consumableId: validated.consumableId,
        minThreshold: validated.minThreshold,
        criticalThreshold: validated.criticalThreshold,
        emailNotify: validated.emailNotify,
        webhookNotify: validated.webhookNotify,
      },
      include: {
        consumable: {
          select: { consumablename: true, quantity: true },
        },
      },
    });

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.CREATE,
      entity: "StockAlert",
      entityId: alert.id,
      details: {
        consumableId: validated.consumableId,
        minThreshold: validated.minThreshold,
      },
    });

    return NextResponse.json(alert, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    logger.error("Error creating stock alert", { error });
    return NextResponse.json(
      { error: "Failed to create stock alert" },
      { status: 500 },
    );
  }
}

export async function PUT() {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    // Only the caller's org: this check updates lastAlertSentAt and fires
    // webhooks / integrations for every alert it covers.
    const alerts = await prisma.stockAlert.findMany({
      where: { consumable: scopeToOrganization({}, user.organizationId) },
      include: {
        consumable: {
          select: {
            consumableid: true,
            consumablename: true,
            quantity: true,
            organizationId: true,
          },
        },
      },
    });

    const triggered: {
      consumableName: string;
      quantity: number;
      threshold: number;
      level: string;
    }[] = [];

    for (const alert of alerts) {
      const qty = alert.consumable.quantity;

      if (qty <= alert.criticalThreshold) {
        if (alert.webhookNotify) {
          await triggerWebhook(
            "consumable.critical_stock",
            {
              consumableId: alert.consumable.consumableid,
              consumableName: alert.consumable.consumablename,
              currentQuantity: qty,
              criticalThreshold: alert.criticalThreshold,
            },
            alert.consumable.organizationId,
          );
        }
        notifyIntegrations("consumable.critical_stock", {
          consumableName: alert.consumable.consumablename,
          quantity: qty,
          minQuantity: alert.criticalThreshold,
        }).catch(logCatchError("Integration notification failed"));
        triggered.push({
          consumableName: alert.consumable.consumablename,
          quantity: qty,
          threshold: alert.criticalThreshold,
          level: "critical",
        });

        await prisma.stockAlert.update({
          where: { id: alert.id },
          data: { lastAlertSentAt: new Date() },
        });
      } else if (qty <= alert.minThreshold) {
        if (alert.webhookNotify) {
          await triggerWebhook(
            "consumable.low_stock",
            {
              consumableId: alert.consumable.consumableid,
              consumableName: alert.consumable.consumablename,
              currentQuantity: qty,
              minThreshold: alert.minThreshold,
            },
            alert.consumable.organizationId,
          );
        }
        notifyIntegrations("consumable.low_stock", {
          consumableName: alert.consumable.consumablename,
          quantity: qty,
          minQuantity: alert.minThreshold,
        }).catch(logCatchError("Integration notification failed"));
        triggered.push({
          consumableName: alert.consumable.consumablename,
          quantity: qty,
          threshold: alert.minThreshold,
          level: "low",
        });

        await prisma.stockAlert.update({
          where: { id: alert.id },
          data: { lastAlertSentAt: new Date() },
        });
      }
    }

    return NextResponse.json({
      checked: alerts.length,
      triggered: triggered.length,
      alerts: triggered,
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error checking stock alerts", { error });
    return NextResponse.json(
      { error: "Failed to check stock alerts" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
