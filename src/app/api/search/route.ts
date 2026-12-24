import { NextResponse } from "next/server";
import { hasEffectivePermission, requireApiAuth } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger } from "@/lib/logger";
import { applyDepartmentScopeToUsers } from "@/lib/department-access";

interface SearchResult {
  type: "asset" | "user" | "consumable";
  id: string;
  label: string;
  sublabel?: string;
  href: string;
}

export async function GET(req: Request) {
  try {
    const user = await requireApiAuth();
    // Each type only for whoever may view it; the others are not queried.
    const [mayViewAssets, mayViewUsers, mayViewConsumables] = await Promise.all(
      (["asset:view", "user:view", "consumable:view"] as const).map((right) =>
        hasEffectivePermission(user, right),
      ),
    );
    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q") || "";

    if (!query || query.length < 2) {
      return NextResponse.json({ results: [] });
    }

    const results: SearchResult[] = [];

    // Search assets (max 3)
    const assets = mayViewAssets
      ? await prisma.asset.findMany({
          where: scopeToOrganization(
            {
              OR: [
                { assetname: { contains: query, mode: "insensitive" } },
                { assettag: { contains: query, mode: "insensitive" } },
              ],
            },
            orgId,
          ),
          select: { assetid: true, assetname: true, assettag: true },
          take: 3,
        })
      : [];

    assets.forEach((asset) => {
      results.push({
        type: "asset",
        id: asset.assetid,
        label: asset.assetname,
        sublabel: asset.assettag,
        href: `/assets/${asset.assetid}`,
      });
    });

    // Search users (max 3), in the same department scope as the user list
    const users = mayViewUsers
      ? await prisma.user.findMany({
          where: await applyDepartmentScopeToUsers(
            scopeToOrganization(
              {
                OR: [
                  { firstname: { contains: query, mode: "insensitive" } },
                  { lastname: { contains: query, mode: "insensitive" } },
                  { email: { contains: query, mode: "insensitive" } },
                ],
              },
              orgId,
            ),
            user,
          ),
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
          take: 3,
        })
      : [];

    users.forEach((person) => {
      results.push({
        type: "user",
        id: person.userid,
        label: `${person.firstname} ${person.lastname}`,
        sublabel: person.email || undefined,
        href: `/user/${person.userid}`,
      });
    });

    // Search consumables (max 2)
    const consumables = mayViewConsumables
      ? await prisma.consumable.findMany({
          where: scopeToOrganization(
            {
              consumablename: { contains: query, mode: "insensitive" },
            },
            orgId,
          ),
          select: { consumableid: true, consumablename: true, quantity: true },
          take: 2,
        })
      : [];

    consumables.forEach((con) => {
      results.push({
        type: "consumable",
        id: con.consumableid,
        label: con.consumablename,
        sublabel: `Qty: ${con.quantity}`,
        href: `/consumables/${con.consumableid}`,
      });
    });

    // Ensure max 8 results total
    return NextResponse.json({ results: results.slice(0, 8) });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/search error", { error });
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
