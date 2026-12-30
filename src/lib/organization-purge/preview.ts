/** What a purge would do. Works in every state and changes nothing. */
import prisma from "@/lib/prisma";
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { getOrgStatus, type OrgStatus } from "@/lib/org-suspension";
import { getStorage } from "@/lib/storage";
import {
  deleteRows,
  type RowCounts,
} from "@/lib/organization-purge/delete-rows";
import {
  PurgeError,
  purgeMessage,
  type ForeignReference,
  type PurgeCode,
} from "@/lib/organization-purge/errors";
import {
  findFiles,
  isThumbnail,
  type OrganizationFiles,
} from "@/lib/organization-purge/files";
import {
  findFinishedPurge,
  type FinishedPurge,
} from "@/lib/organization-purge/record";
import {
  assertConfirmed,
  findOrganization,
  refusals,
} from "@/lib/organization-purge/refusals";

export interface Blocker {
  code: PurgeCode;
  message: string;
  details?: ForeignReference[];
}

export interface PurgePreview {
  done: false;
  dryRun: true;
  organization: {
    id: string;
    name: string;
    slug: string;
    createdAt: string;
    status: OrgStatus;
    admins: { email: string | null; lastSignInAt: string | null }[];
    users: number;
  };
  rows: RowCounts;
  files: { count: number; bytes: number };
  ownStorage: { endpoint: string; bucket: string; files: number } | null;
  lastExport: { dataAt: string | null; filesAt: string | null };
  blockers: Blocker[];
}

/** The newer of the last sign-in in the activity log and the last session. */
async function lastSignIns(userIds: string[]): Promise<Map<string, Date>> {
  const newest = {
    by: ["userId" as const],
    _max: { createdAt: true as const },
  };
  const found = [
    ...(await prisma.audit_logs.groupBy({
      ...newest,
      where: { userId: { in: userIds }, action: AUDIT_ACTIONS.LOGIN },
    })),
    ...(await prisma.sessions.groupBy({
      ...newest,
      where: { userId: { in: userIds } },
    })),
  ];
  const last = new Map<string, Date>();
  for (const { userId, _max } of found) {
    const known = last.get(userId);
    if (!known || known < _max.createdAt) last.set(userId, _max.createdAt);
  }
  return last;
}

async function people(organizationId: string) {
  const admins = await prisma.user.findMany({
    where: { organizationId, isadmin: true },
    select: { userid: true, email: true },
    orderBy: { creation_date: "asc" },
  });
  const last = await lastSignIns(admins.map((admin) => admin.userid));
  return {
    admins: admins.map(({ userid, email }) => ({
      email,
      lastSignInAt: last.get(userid)?.toISOString() ?? null,
    })),
    users: await prisma.user.count({ where: { organizationId } }),
  };
}

async function lastExport(organizationId: string, part: "data" | "files") {
  const entry = await prisma.audit_logs.findFirst({
    where: {
      entity: AUDIT_ENTITIES.ORGANIZATION,
      entityId: organizationId,
      action: AUDIT_ACTIONS.EXPORT,
      details: { contains: `"part":"${part}"` },
    },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return entry?.createdAt.toISOString() ?? null;
}

/** A storage of the organization's own, which a purge leaves alone. */
async function ownStorage(organizationId: string, files: OrganizationFiles) {
  const config = await prisma.organizationStorageConfig.findUnique({
    where: { organizationId },
    select: { endpoint: true, bucket: true },
  });
  if (!config) return null;
  const ours = new Set(files.stored.map((file) => file.key));
  return {
    ...config,
    files: files.named.filter((name) => !ours.has(name)).length,
  };
}

export async function previewPurge(
  id: string,
  confirm: string,
): Promise<PurgePreview | FinishedPurge> {
  const organizationId = id.toLowerCase();
  const organization = await findOrganization(organizationId);
  if (!organization) {
    const finished = await findFinishedPurge(organizationId);
    if (finished) return finished;
    throw new PurgeError("org_not_found");
  }
  assertConfirmed(organization, confirm);

  const planned = await deleteRows(organizationId, { dryRun: true });
  const files = await findFiles(await getStorage(), organizationId);
  const originals = files.stored.filter((file) => !isThumbnail(file.key));
  const blockers: Blocker[] = (await refusals(organization)).map((code) => ({
    code,
    message: purgeMessage(code),
  }));
  const references = [...planned.blockers, ...files.blockers];
  if (references.length > 0) {
    blockers.push({
      code: "foreign_references",
      message: purgeMessage("foreign_references"),
      details: references,
    });
  }

  const { name, slug, createdAt } = organization;
  return {
    done: false,
    dryRun: true,
    organization: {
      id: organizationId,
      name,
      slug,
      createdAt: createdAt.toISOString(),
      status: getOrgStatus(organization),
      ...(await people(organizationId)),
    },
    rows: planned.rows,
    files: {
      count: originals.length,
      bytes: originals.reduce((sum, file) => sum + file.size, 0),
    },
    ownStorage: await ownStorage(organizationId, files),
    lastExport: {
      dataAt: await lastExport(organizationId, "data"),
      filesAt: await lastExport(organizationId, "files"),
    },
    blockers,
  };
}
