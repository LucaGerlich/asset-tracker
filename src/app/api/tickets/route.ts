import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
  hasEffectivePermission,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { createFreshdeskClient, SUPPORTED_TICKET_TYPES } from "@/lib/freshdesk";
import { decrypt } from "@/lib/encryption";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";
import { createTicketSchema, validateBody } from "@/lib/validation";
import { notifyTicketCreated } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";

const TICKET_SORT_FIELDS = [
  "title",
  "status",
  "priority",
  "createdAt",
  "updatedAt",
];

// Supports two sources:
// - Default (local): Returns tickets from the local database based on user role
// - Freshdesk (?source=freshdesk): Returns tickets from Freshdesk API
export async function GET(req: Request) {
  const url = new URL(req.url);
  const source = url.searchParams.get("source");

  if (source === "freshdesk") {
    return getFreshdeskTickets(req, url);
  }

  return getLocalTickets(url);
}

async function getLocalTickets(url: URL) {
  try {
    const user = await requireApiAuth();
    // Addresses belong to the user list; everyone else gets names.
    const showEmail = await hasEffectivePermission(user, "user:view");
    const searchParams = url.searchParams;

    // An admin without an org owns no tickets: never widen the filter to
    // every org.
    if (user.isAdmin && !user.organizationId) {
      return NextResponse.json(
        searchParams.has("page")
          ? buildPaginatedResponse([], 0, parsePaginationParams(searchParams))
          : [],
        { status: 200 },
      );
    }

    // Scope tickets to user's organization (through creator's org)
    const where: Record<string, unknown> = user.isAdmin
      ? {
          user_tickets_createdByTouser: { organizationId: user.organizationId },
        }
      : { createdBy: user.id };

    const include = {
      user_tickets_createdByTouser: {
        select: {
          userid: true,
          username: true,
          firstname: true,
          lastname: true,
          email: showEmail,
        },
      },
      user_tickets_assignedToTouser: {
        select: {
          userid: true,
          username: true,
          firstname: true,
          lastname: true,
          email: showEmail,
        },
      },
      ticket_comments: {
        include: {
          user: {
            select: {
              userid: true,
              username: true,
              firstname: true,
              lastname: true,
            },
          },
        },
        orderBy: {
          createdAt: "asc" as const,
        },
      },
    };

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const rawTickets = await prisma.tickets.findMany({
        where,
        include,
        orderBy: { createdAt: "desc" },
      });

      const tickets = rawTickets.map((ticket) => ({
        ...ticket,
        creator: ticket.user_tickets_createdByTouser,
        assignee: ticket.user_tickets_assignedToTouser,
        comments: ticket.ticket_comments,
      }));

      return NextResponse.json(tickets, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, TICKET_SORT_FIELDS, "id", {
      createdAt: "desc",
    });

    // Search filter
    if (params.search) {
      where.OR = [
        { title: { contains: params.search, mode: "insensitive" } },
        { description: { contains: params.search, mode: "insensitive" } },
      ];
    }

    const [rawTickets, total] = await Promise.all([
      prisma.tickets.findMany({ where, include, ...prismaArgs }),
      prisma.tickets.count({ where }),
    ]);

    // Map Prisma relation names to expected interface names
    const tickets = rawTickets.map((ticket) => ({
      ...ticket,
      creator: ticket.user_tickets_createdByTouser,
      assignee: ticket.user_tickets_assignedToTouser,
      comments: ticket.ticket_comments,
    }));

    return NextResponse.json(buildPaginatedResponse(tickets, total, params), {
      status: 200,
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/tickets error", { error });
    return NextResponse.json(
      { error: "Failed to fetch tickets" },
      { status: 500 },
    );
  }
}

// Fetch tickets from Freshdesk API. The Freshdesk account is one shared,
// platform-level integration, so only super-admins may read through it.
async function getFreshdeskTickets(req: Request, url: URL) {
  try {
    await requireSuperAdmin();

    const [domainSetting, apiKeySetting] = await Promise.all([
      prisma.system_settings.findUnique({
        where: { settingKey: "freshdesk_domain" },
      }),
      prisma.system_settings.findUnique({
        where: { settingKey: "freshdesk_api_key" },
      }),
    ]);

    if (!domainSetting?.settingValue || !apiKeySetting?.settingValue) {
      return NextResponse.json(
        {
          error:
            "Freshdesk is not configured. Please configure it in Admin Settings.",
        },
        { status: 400 },
      );
    }

    const page = parseInt(url.searchParams.get("page") || "1", 10);
    const typeFilter = url.searchParams.get("type");

    // Decrypt the API key (may be encrypted at rest)
    const client = createFreshdeskClient({
      domain: domainSetting.settingValue,
      apiKey: decrypt(apiKeySetting.settingValue),
    });

    // Determine which types to filter
    const types = typeFilter ? [typeFilter] : [...SUPPORTED_TICKET_TYPES];

    const result = await client.getTicketsByTypes(types, page);

    if (!result.success) {
      // The client relays Freshdesk's or fetch's raw text (hosts, API
      // descriptions); it stays in the log.
      logger.error("GET /api/tickets (freshdesk) upstream error", {
        error: result.error,
      });
      return NextResponse.json(
        { error: "Failed to fetch tickets" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      tickets: result.data || [],
      page,
      types: SUPPORTED_TICKET_TYPES,
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/tickets (freshdesk) error", { error });
    return NextResponse.json(
      { error: "Failed to fetch tickets" },
      { status: 500 },
    );
  }
}

// POST /api/tickets
// Create a new ticket (any authenticated user can create)
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAuth();
    await requireWritableOrg(user);
    const data = validateBody(createTicketSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { title, description, priority } = data;

    const rawTicket = await prisma.tickets.create({
      data: {
        title,
        description: description || null,
        priority: priority || "medium",
        user_tickets_createdByTouser: {
          connect: { userid: user.id! },
        },
        status: "new",
        updatedAt: new Date(),
      },
      include: {
        user_tickets_createdByTouser: {
          select: {
            userid: true,
            username: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
      },
    });

    // Map Prisma relation names to expected interface names
    const ticket = {
      ...rawTicket,
      creator: rawTicket.user_tickets_createdByTouser,
      assignee: null,
      comments: [],
    };

    await notifyEvent("new ticket", () =>
      notifyTicketCreated({
        title: rawTicket.title,
        description: rawTicket.description,
        priority: rawTicket.priority,
        creatorId: user.id!,
        creatorName:
          `${rawTicket.user_tickets_createdByTouser.firstname} ${rawTicket.user_tickets_createdByTouser.lastname}`.trim(),
        organizationId: user.organizationId ?? null,
      }),
    );

    return NextResponse.json(ticket, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/tickets error", { error });
    return NextResponse.json(
      { error: "Failed to create ticket" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
