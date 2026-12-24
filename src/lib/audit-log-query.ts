import { z } from "zod";
import { auditScope } from "@/lib/audit-scope";
import { capSearch } from "@/lib/pagination";
import prisma from "@/lib/prisma";

/**
 * The audit log filters of the page's query string, for the list and the
 * export. Always scoped to one organization. Older entries without an author
 * that name no organization count through the account they are about.
 */
export async function buildAuditLogWhere(
  searchParams: URLSearchParams,
  organizationId: string,
): Promise<{ where: Record<string, unknown> } | { error: string }> {
  const members = organizationId
    ? await prisma.user.findMany({
        where: { organizationId },
        select: { userid: true },
      })
    : [];
  const scope = auditScope(organizationId);
  const where: Record<string, unknown> = {
    AND: [
      members.length === 0
        ? scope
        : {
            OR: [
              scope,
              {
                userId: null,
                organizationId: null,
                entity: "user",
                entityId: { in: members.map((member) => member.userid) },
              },
            ],
          },
    ],
  };

  const userId = searchParams.get("userId");
  if (userId) {
    if (!z.guid().safeParse(userId).success) return { error: "Invalid userId" };
    where.userId = userId;
  }

  const entity = searchParams.get("entity");
  if (entity) where.entity = entity;

  const action = searchParams.get("action");
  if (action) where.action = action;

  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  if (dateFrom || dateTo) {
    const createdAt: Record<string, Date> = {};
    if (dateFrom) {
      const startDate = new Date(dateFrom);
      if (Number.isNaN(startDate.getTime())) {
        return { error: "Invalid dateFrom" };
      }
      createdAt.gte = startDate;
    }
    if (dateTo) {
      // Include the entire end day
      const endDate = new Date(dateTo);
      if (Number.isNaN(endDate.getTime())) return { error: "Invalid dateTo" };
      endDate.setHours(23, 59, 59, 999);
      createdAt.lte = endDate;
    }
    where.createdAt = createdAt;
  }

  // Search across entity, details, action and user names. entityId is a
  // uuid column: a text match on it fails in the database, so it is only
  // matched exactly, and only when the term is a uuid.
  const search = capSearch(searchParams.get("search"));
  if (search) {
    const idMatch = z.guid().safeParse(search.trim());
    where.OR = [
      ...(idMatch.success ? [{ entityId: idMatch.data.toLowerCase() }] : []),
      { entity: { contains: search, mode: "insensitive" } },
      { details: { contains: search, mode: "insensitive" } },
      { action: { contains: search, mode: "insensitive" } },
      {
        user: {
          OR: [
            { firstname: { contains: search, mode: "insensitive" } },
            { lastname: { contains: search, mode: "insensitive" } },
          ],
        },
      },
    ];
  }

  return { where };
}
