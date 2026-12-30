/**
 * Deletes an organization with its files. Every step can be repeated: a call
 * that fails or runs out of time is followed by another one.
 */
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getStorage } from "@/lib/storage";
import { deleteRows } from "@/lib/organization-purge/delete-rows";
import {
  PurgeError,
  type ForeignReference,
} from "@/lib/organization-purge/errors";
import {
  deleteFiles,
  findFiles,
  isThumbnail,
  listPrefixed,
} from "@/lib/organization-purge/files";
import {
  addDeletedFiles,
  findFinishedPurge,
  type FinishedPurge,
} from "@/lib/organization-purge/record";
import {
  assertConfirmed,
  findOrganization,
  refusals,
} from "@/lib/organization-purge/refusals";
import { startPurge } from "@/lib/organization-purge/start";
import { deleteStragglers } from "@/lib/organization-purge/stragglers";

/** How long after the start of a call files are still deleted. */
const FILE_BUDGET_MS = 150_000;

const ROWS_GONE =
  "The rows are gone, but a file could not be listed or deleted. Run it again to finish.";

export interface UnfinishedPurge {
  done: false;
  dryRun: false;
  purge: { startedAt: string; finishedAt: null };
  filesLeft: number;
}

function refuseReferences(blockers: ForeignReference[]): void {
  if (blockers.length > 0) {
    throw new PurgeError("foreign_references", blockers);
  }
}

function storageFailed(cause: unknown, message?: string): PurgeError {
  return new PurgeError("storage_failed", undefined, message, { cause });
}

async function checkedFiles(organizationId: string) {
  const storage = await getStorage();
  return { storage, ...(await findFiles(storage, organizationId)) };
}

/** Returns how many files are left. */
async function removeFiles(
  organizationId: string,
  deadline: number,
): Promise<number> {
  const { storage, stored, blockers } = await checkedFiles(organizationId);
  refuseReferences(blockers);
  const { deleted, left, failure } = await deleteFiles(
    storage,
    stored,
    deadline,
  );
  await addDeletedFiles(organizationId, deleted);
  if (failure) throw storageFailed(failure);
  return left;
}

/** Catches what was still under way while the rows went. */
async function sweep(organizationId: string): Promise<void> {
  await deleteStragglers(organizationId);
  try {
    const storage = await getStorage();
    const files = await listPrefixed(storage, organizationId);
    const { deleted, failure } = await deleteFiles(storage, files, Infinity);
    await addDeletedFiles(organizationId, deleted);
    if (failure) throw failure;
  } catch (error) {
    throw storageFailed(error, ROWS_GONE);
  }
}

/** The organization is gone: sweep once more and say what was done. */
async function repeat(organizationId: string): Promise<FinishedPurge> {
  if (!(await findFinishedPurge(organizationId))) {
    throw new PurgeError("org_not_found");
  }
  await sweep(organizationId);
  return (await findFinishedPurge(organizationId))!;
}

/** Everything that would stop it, asked before anything irreversible. */
async function check(organizationId: string, confirm: string) {
  const organization = await findOrganization(organizationId);
  if (!organization) throw new PurgeError("org_not_found");
  assertConfirmed(organization, confirm);
  const [refusal] = await refusals(organization);
  if (refusal) throw new PurgeError(refusal);
  const planned = await deleteRows(organizationId, { dryRun: true });
  const files = await checkedFiles(organizationId);
  refuseReferences([...planned.blockers, ...files.blockers]);
  logger.info("Organization purge started", {
    organizationId,
    rows: Object.values(planned.rows).reduce((sum, rows) => sum + rows, 0),
    files: files.stored.filter((file) => !isThumbnail(file.key)).length,
  });
}

/** Out of time: nothing in the database is gone yet, and another call goes on. */
async function unfinished(
  organizationId: string,
  filesLeft: number,
): Promise<UnfinishedPurge> {
  const { startedAt } = await prisma.organizationPurge.findUniqueOrThrow({
    where: { organizationId },
  });
  return {
    done: false,
    dryRun: false,
    purge: { startedAt: startedAt.toISOString(), finishedAt: null },
    filesLeft,
  };
}

export async function purgeOrganization(
  id: string,
  confirm: string,
): Promise<FinishedPurge | UnfinishedPurge> {
  // File names and keys quote the id in the database's spelling.
  const organizationId = id.toLowerCase();
  const deadline = Date.now() + FILE_BUDGET_MS;
  try {
    return await run(organizationId, confirm, deadline);
  } catch (error) {
    // Gone before this call began, or finished by another one in between.
    if (error instanceof PurgeError && error.code === "org_not_found") {
      return repeat(organizationId);
    }
    throw error;
  }
}

async function run(
  organizationId: string,
  confirm: string,
  deadline: number,
): Promise<FinishedPurge | UnfinishedPurge> {
  await check(organizationId, confirm);
  await startPurge(organizationId, confirm);
  const filesLeft = await removeFiles(organizationId, deadline);
  if (filesLeft > 0) return unfinished(organizationId, filesLeft);
  await deleteRows(organizationId, { dryRun: false });
  await sweep(organizationId);

  const result = (await findFinishedPurge(organizationId))!;
  logger.info("Organization purge finished", {
    organizationId,
    rows: Object.values(result.purge.rows).reduce((sum, rows) => sum + rows, 0),
    files: result.purge.files,
  });
  return result;
}
